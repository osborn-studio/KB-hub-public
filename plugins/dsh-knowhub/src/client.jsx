import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { resolveConfig } from './config.js'
import { bindProjectEntry } from './project-entry.js'
import { DesktopView } from './desktop-view.jsx'

export const name = 'knowhub-client'
export const inject = ['slots', 'workspaces']

const styles = `
.dsh-kh-entry{display:flex;align-items:center;gap:10px;width:100%;padding:10px 12px;border:0;border-radius:8px;background:transparent;color:inherit;cursor:pointer;font:inherit;text-align:left}
.dsh-kh-entry:hover{background:rgba(128,128,128,.12)}
[data-knowhub-project]{cursor:pointer}[data-knowhub-project]:focus-visible{outline:2px solid #4c83be;outline-offset:2px;border-radius:3px}
.dsh-kh-workspace{box-sizing:border-box;position:fixed;inset:12px;margin:0;width:calc(100vw - 24px);height:calc(100dvh - 24px);max-width:none;max-height:none;border:1px solid #d9e0e7;border-radius:12px;padding:0;background:#fff;color:#243044;box-shadow:0 16px 64px #0003;overflow:hidden}
.dsh-kh-workspace::backdrop{background:#17233466}
.dsh-kh-shell{height:100%;display:flex;flex-direction:column;font:14px system-ui,sans-serif}
.dsh-kh-header{display:flex;align-items:center;gap:14px;padding:10px 16px;border-bottom:1px solid #e5e9ee;flex-wrap:wrap}
.dsh-kh-title{font-weight:650;margin-right:auto}.dsh-kh-status{font-size:12px;color:#69788b}
.dsh-kh-header button,.dsh-kh-warning button{border:1px solid #d5dde6;border-radius:6px;padding:6px 12px;background:#fff;color:#243044;cursor:pointer;font:inherit}
.dsh-kh-header a{color:#365c86;text-decoration:none}.dsh-kh-frame{width:100%;border:0;flex:1;min-height:0;background:white}
.dsh-kh-warning{padding:16px 20px;background:#fff8e9;color:#745323;display:flex;align-items:center;gap:16px;flex-wrap:wrap}
.dsh-kh-empty{padding:40px;color:#69788b}.dsh-kh-entry:focus-visible,.dsh-kh-header button:focus-visible{outline:2px solid #4c83be;outline-offset:2px}
@media(max-width:640px){.dsh-kh-workspace{inset:0;border-radius:0;width:100vw;height:100dvh}.dsh-kh-header{padding:10px;gap:10px}.dsh-kh-status{display:none}}
`

function KnowHubEntry({ wide, config, workspaces }) {
  const dialog = useRef(null)
  const opener = useRef(null)
  const [open, setOpen] = useState(false)
  const [visited, setVisited] = useState(false)
  const [status, setStatus] = useState('checking')
  const [appUrl, setAppUrl] = useState(null)
  const [revision, setRevision] = useState(0)
  const [check, setCheck] = useState(0)
  const frame = useRef(null)
  const projectOpener = useRef(null)
  const desktop = window.location.protocol === 'dsh-app:' && Boolean(window.dshDesktop?.browser)
  const [desktopLaunch, setDesktopLaunch] = useState(null)
  const [workspaceId, setWorkspaceId] = useState(null)
  const desktopConnected = useRef(false)
  const renewals = useRef(0)

  useEffect(() => {
    const controller = new AbortController()
    let dispose
    fetch('/api/knowhub-plugin/project', { credentials: 'same-origin', signal: controller.signal })
      .then(async response => {
        if (!response.ok) return
        const project = await response.json()
        if (controller.signal.aborted || !project.workspacePath) return
        dispose = bindProjectEntry({ root: document, workspaces, workspacePath: project.workspacePath,
          open: label => { projectOpener.current = label; setOpen(true) } })
      }).catch(() => {})
    return () => { controller.abort(); dispose?.() }
  }, [workspaces])

  useEffect(() => {
    if (open && !dialog.current.open) dialog.current.showModal()
    if (!open && dialog.current.open) { dialog.current.close(); (projectOpener.current?.isConnected ? projectOpener.current : opener.current)?.focus() }
  }, [open])

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    setStatus('checking')
    if (desktop) {
      if (desktopConnected.current) { setStatus('ready'); return () => controller.abort() }
      fetch('/api/knowhub-plugin/connect-desktop', { method: 'POST', credentials: 'same-origin', signal: controller.signal })
        .then(async response => {
          if (!response.ok) throw new Error('Desktop connection unavailable')
          const data = await response.json()
          if (controller.signal.aborted) return
          const origin = resolveConfig({ appUrl: data.appUrl }).appUrl
          const url = new URL(data.launchUrl)
          if (url.origin !== origin || url.pathname !== '/dsh-desktop' || !url.hash) throw new Error('Invalid handoff')
          setAppUrl(origin); setWorkspaceId(data.workspaceId); setDesktopLaunch(url.href)
          desktopConnected.current = true; setVisited(true); setStatus('ready')
        }).catch(() => { if (!controller.signal.aborted) setStatus('unavailable') })
      return () => controller.abort()
    }
    fetch('/api/knowhub-plugin/status', { credentials: 'same-origin', signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error('Unavailable')
        const data = await response.json()
        if (controller.signal.aborted) return
        if (!['ready', 'embedding_disabled', 'unavailable'].includes(data.state)) throw new Error('Invalid status')
        setAppUrl(resolveConfig({ appUrl: data.appUrl }).appUrl)
        if (data.state === 'ready') {
          const session = await fetch('/api/knowhub-plugin/connect', {
            method: 'POST', credentials: 'same-origin', signal: controller.signal,
          })
          if (!session.ok) throw new Error('Project session unavailable')
          if (controller.signal.aborted) return
          setVisited(true)
        }
        setStatus(data.state)
      })
      .catch(() => { if (!controller.signal.aborted) setStatus('unavailable') })
    return () => controller.abort()
  }, [open, check, desktop])

  useEffect(() => {
    const renew = event => {
      if (!appUrl || event.origin !== appUrl || event.source !== frame.current?.contentWindow || event.data?.type !== 'knowhub:session-required') return
      void fetch('/api/knowhub-plugin/connect', { method: 'POST', credentials: 'same-origin' })
        .then(response => { if (!response.ok) throw new Error('Session unavailable'); setRevision(v => v + 1) })
        .catch(() => setStatus('unavailable'))
    }
    window.addEventListener('message', renew)
    return () => window.removeEventListener('message', renew)
  }, [appUrl])

  const message = status === 'embedding_disabled'
    ? 'KnowHub 已启动，但尚未允许当前 DSH 嵌入。请配置受信任来源并重启 KnowHub。'
    : '暂时无法打开 KnowHub 项目，请重试；若持续失败，请检查服务和 DSH 项目连接配置。'
  return <>
    <button ref={opener} className="dsh-kh-entry" aria-label="打开 KnowHub" title="KnowHub 知识库" onClick={() => { projectOpener.current = null; setOpen(true) }}>
      <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M3 4h7l2 2 2-2h7v15h-7l-2 2-2-2H3zM12 6v15"/></svg>
      {wide !== false && <span>{config.label}</span>}
    </button>
    {createPortal(<dialog ref={dialog} className="dsh-kh-workspace" aria-label="KnowHub 工作区"
      onCancel={event => { event.preventDefault(); setOpen(false) }}>
      <div className="dsh-kh-shell">
        <header className="dsh-kh-header">
          <span className="dsh-kh-title">KnowHub</span>
          <span className="dsh-kh-status">{status === 'checking' ? '正在打开项目…' : status === 'ready' ? 'KnowHub 项目 · 已连接 DSH' : '项目暂时无法连接'}</span>
          {appUrl && <a href={appUrl} target="_blank" rel="noopener noreferrer">独立打开</a>}
          <button onClick={() => { desktopConnected.current = false; renewals.current = 0; setRevision(v => v + 1); setCheck(v => v + 1) }}>重新加载</button>
          <button onClick={() => setOpen(false)}>返回 DSH</button>
        </header>
        {['embedding_disabled', 'unavailable'].includes(status) && <div className="dsh-kh-warning" role="alert">
          <span>{message}</span><button onClick={() => { desktopConnected.current = false; renewals.current = 0; setCheck(v => v + 1) }}>重试连接</button>
        </div>}
        {!visited && <div className="dsh-kh-empty">{status === 'checking' ? '正在连接知识库…' : '连接完成后可在这里使用知识库、问答、行业热点和翻译朗读。'}</div>}
        {visited && appUrl && desktop && desktopLaunch && <DesktopView launchUrl={desktopLaunch} appUrl={appUrl} workspaceId={workspaceId}
          onError={() => { desktopConnected.current = false; setStatus('unavailable') }}
          onExpired={() => {
            desktopConnected.current = false
            if (++renewals.current > 2) { setStatus('unavailable'); return }
            setCheck(v => v + 1)
          }} />}
        {visited && appUrl && !desktop && <iframe ref={frame} key={revision} title="KnowHub 知识库" className="dsh-kh-frame"
          src={`${appUrl}/?embed=dsh&parentOrigin=${encodeURIComponent(window.location.origin)}`} allow="autoplay; clipboard-write" referrerPolicy="same-origin" />}
      </div>
    </dialog>, document.body)}
  </>
}

export function apply(ctx, input) {
  const config = resolveConfig(input)
  if (!config.enabled) return
  ctx.effect(() => {
    const element = document.createElement('style'); element.textContent = styles; document.head.appendChild(element)
    return () => element.remove()
  }, 'knowhub: styles')
  ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
    name: 'sidebar.footer.action', id: 'knowhub', order: config.order,
  }, props => <KnowHubEntry {...props} config={config} workspaces={ctx.workspaces.list} />))
}
