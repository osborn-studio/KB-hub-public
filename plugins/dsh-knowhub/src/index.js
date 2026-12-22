import { resolveConfig } from './config.js'
import { readFile } from 'node:fs/promises'

export const name = 'knowhub'
export const inject = ['webServer', 'connection', 'workspaceController']

export async function connect(config, hostOrigin, cookie = '') {
  if (new URL(hostOrigin).hostname !== new URL(config.appUrl).hostname ||
      new URL(hostOrigin).protocol !== new URL(config.appUrl).protocol) {
    throw new Error('DSH and KnowHub must use the same hostname and protocol for local session sharing')
  }
  const signal = AbortSignal.timeout(config.timeoutMs)
  const session = cookie.split(';').map(s => s.trim()).find(s => /^kh_session=[A-Za-z0-9_-]+$/.test(s))
  if (session) {
    const current = await fetch(`${config.probeUrl}/api/kh/me`, { headers: { cookie: session }, signal, redirect: 'manual' })
    await current.body?.cancel()
    if (current.ok) return null
  }
  if (!config.accountFile) throw new Error('KnowHub project account is not configured on the DSH host')
  const account = JSON.parse(await readFile(config.accountFile, 'utf8'))
  if (typeof account.username !== 'string' || typeof account.password !== 'string') throw new Error('Invalid project account')
  const response = await fetch(`${config.probeUrl}/api/kh/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: account.username, password: account.password }),
    redirect: 'manual', signal,
  })
  await response.body?.cancel()
  const sessionCookie = response.headers.getSetCookie().find(value => /^kh_session=/.test(value))
  if (!response.ok || !sessionCookie || !/;\s*HttpOnly/i.test(sessionCookie) || /;\s*Domain=/i.test(sessionCookie)) {
    throw new Error('KnowHub project session could not be established')
  }
  return sessionCookie
}

export async function probe(config, hostOrigin) {
  try {
    const response = await fetch(`${config.probeUrl}/health`, {
      redirect: 'manual', signal: AbortSignal.timeout(config.timeoutMs),
      headers: { accept: 'application/json' },
    })
    if (!response.ok) { await response.body?.cancel(); throw new Error('Health unavailable') }
    const body = await response.json()
    if (body.status !== 'healthy' || body.product !== 'Knowhub') throw new Error('Unexpected service')
    const policy = response.headers.get('content-security-policy') ?? ''
    const ancestors = policy.split(';').map(s => s.trim()).find(s => s.startsWith('frame-ancestors '))?.split(/\s+/).slice(1) ?? []
    const allowed = ancestors.includes(hostOrigin) || (ancestors.includes("'self'") && hostOrigin === config.appUrl)
    const frame = response.headers.get('x-frame-options')?.toUpperCase()
    const ready = allowed && frame !== 'DENY' && (frame !== 'SAMEORIGIN' || hostOrigin === config.appUrl)
    return { state: ready ? 'ready' : 'embedding_disabled', appUrl: config.appUrl }
  } catch {
    // Network, deadline and invalid upstream data all mean readiness is unknown.
    return { state: 'unavailable', appUrl: config.appUrl }
  }
}

export function apply(ctx, input) {
  const config = resolveConfig(input)
  if (!config.enabled) return
  // publicUrl is validated by DSH's startup service, never taken from incoming
  // forwarded headers. The listener's private bind IP is not the frame origin.
  const browserOrigin = () => {
    const publicUrl = ctx.get?.('webStartup')?.publicUrl
    return publicUrl ? new URL(publicUrl).origin : ctx.webServer.getOrigin()
  }
  let desktopCookie = '', desktopConnecting
  const ensureProject = async () => {
    if (!config.workspacePath) return undefined
    const project = await ctx.workspaceController.create({ path: config.workspacePath })
    const workspaceId = project.workspace.workspaceId
    if (project.created) await ctx.workspaceController.rename({ workspaceId, title: config.projectName })
    return workspaceId
  }
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: '/api/knowhub-plugin/connect-desktop',
    async handler(request, response) {
      const rejected = ctx.connection.requestRejection(request)
      if (rejected) { response.writeHead(rejected); response.end(); return }
      if (request.method !== 'POST') { response.writeHead(405, { allow: 'POST' }); response.end(); return }
      if (!config.desktopEnabled) { response.writeHead(404); response.end(); return }
      try {
        const ready = await probe(config, config.appUrl)
        if (ready.state !== 'ready') throw new Error('Embedding unavailable')
        // The native shell owns its DSH cookie. Retain the KnowHub credential
        // only on this host and give the guest a short-lived single-use ticket.
        desktopConnecting ??= connect(config, config.appUrl, desktopCookie)
          .then(cookie => { if (cookie) desktopCookie = cookie.split(';', 1)[0] })
          .finally(() => { desktopConnecting = undefined })
        await desktopConnecting
        const upstream = await fetch(`${config.probeUrl}/api/kh/dsh-desktop/tickets`, {
          method: 'POST', headers: { cookie: desktopCookie }, redirect: 'manual', signal: AbortSignal.timeout(config.timeoutMs),
        })
        if (!upstream.ok) { await upstream.body?.cancel(); throw new Error('Handoff unavailable') }
        const { data } = await upstream.json()
        if (!/^[A-Za-z0-9_-]{32,128}$/.test(data?.ticket ?? '')) throw new Error('Invalid handoff')
        const workspaceId = await ensureProject()
        response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
        response.end(JSON.stringify({ appUrl: config.appUrl, workspaceId, launchUrl: `${config.appUrl}/dsh-desktop#${data.ticket}` }))
      } catch {
        response.writeHead(503, { 'content-type': 'application/json', 'cache-control': 'no-store' })
        response.end(JSON.stringify({ error: 'DESKTOP_CONNECTION_FAILED' }))
      }
    },
  }), 'knowhub: native desktop handoff')
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: '/api/knowhub-plugin/project',
    handler(request, response) {
      const rejected = ctx.connection.requestRejection(request)
      if (rejected) { response.writeHead(rejected); response.end(); return }
      if (request.method !== 'GET') { response.writeHead(405, { allow: 'GET' }); response.end(); return }
      response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      response.end(JSON.stringify({ workspacePath: config.workspacePath, version: '0.2.3' }))
    },
  }), 'knowhub: project identity')
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: '/api/knowhub-plugin/status',
    async handler(request, response) {
      if (request.method !== 'GET') {
        response.writeHead(405, { allow: 'GET' }); response.end(); return
      }
      const result = await probe(config, browserOrigin())
      response.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      response.end(JSON.stringify(result))
    },
  }), 'knowhub: service status')
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: '/api/knowhub-plugin/connect',
    async handler(request, response) {
      const rejected = ctx.connection.requestRejection(request)
      if (rejected) { response.writeHead(rejected); response.end(); return }
      if (request.method !== 'POST') { response.writeHead(405, { allow: 'POST' }); response.end(); return }
      try {
        const cookie = await connect(config, browserOrigin(), request.headers.cookie)
        const workspaceId = await ensureProject()
        response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store', ...(cookie ? { 'set-cookie': cookie } : {}) })
        response.end(JSON.stringify({ appUrl: config.appUrl, workspaceId }))
      } catch {
        response.writeHead(503, { 'content-type': 'application/json', 'cache-control': 'no-store' })
        response.end(JSON.stringify({ error: 'PROJECT_CONNECTION_FAILED' }))
      }
    },
  }), 'knowhub: authenticated project entry')
}
