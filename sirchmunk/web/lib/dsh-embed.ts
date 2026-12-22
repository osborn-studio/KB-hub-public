/** Embedding changes presentation; authentication still belongs to the server. */
export function dshParentOrigin(): string {
  if (typeof window === 'undefined' || window.parent === window) return ''
  try {
    const params = new URLSearchParams(window.location.search)
    const value = params.get('embed') === 'dsh' ? params.get('parentOrigin') : sessionStorage.getItem('kh:dsh-parent-origin')
    if (!value) return ''
    const origin = new URL(value)
    if (!['http:', 'https:'].includes(origin.protocol) || value !== origin.origin) return ''
    sessionStorage.setItem('kh:dsh-parent-origin', value)
    return value
  } catch { return '' }
}
