function rootUrl(value, field) {
  const parsed = new URL(value)
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password
    || parsed.search || parsed.hash || parsed.pathname !== '/') {
    throw new Error(`${field} must be an HTTP(S) root URL without credentials`)
  }
  return parsed.origin
}

export function resolveConfig(input = {}) {
  const appUrl = rootUrl(input.appUrl ?? 'http://127.0.0.1:18640', 'appUrl')
  const probeUrl = rootUrl(input.probeUrl ?? appUrl, 'probeUrl')
  const timeoutMs = input.timeoutMs ?? 4000
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 30000) {
    throw new Error('timeoutMs must be an integer between 100 and 30000')
  }
  const order = input.order ?? 36
  if (!Number.isFinite(order)) throw new Error('order must be a finite number')
  return { enabled: input.enabled !== false, label: String(input.label ?? 'KnowHub'), order, appUrl, probeUrl, timeoutMs,
    accountFile: input.accountFile ?? '', workspacePath: input.workspacePath ?? '', projectName: input.projectName ?? 'KnowHub',
    desktopEnabled: input.desktopEnabled === true }
}
