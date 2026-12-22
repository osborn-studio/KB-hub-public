import React, { useEffect, useRef } from 'react'

/** Use DSH's leased, sandboxed webview API; never create an unrestricted guest. */
export function DesktopView({ launchUrl, appUrl, workspaceId, onExpired, onError }) {
  const mount = useRef(null)
  const callbacks = useRef({ onExpired, onError })
  callbacks.current = { onExpired, onError }
  useEffect(() => {
    let disposed = false, guest, lease, releaseLinks
    const api = window.dshDesktop.browser
    const cleanup = () => {
      releaseLinks?.(); guest?.remove()
      if (lease) void api.release(lease.lease).catch(() => {})
    }
    void api.acquire(`knowhub:${workspaceId || appUrl}`).then(result => {
      lease = result
      if (disposed) { cleanup(); return }
      guest = document.createElement('webview')
      guest.setAttribute('partition', lease.partition)
      guest.setAttribute('src', `about:blank#${lease.lease}`)
      guest.setAttribute('title', 'KnowHub 桌面知识库')
      guest.style.cssText = 'display:flex;width:100%;height:100%;border:0'
      let started = false
      guest.addEventListener('dom-ready', () => {
        if (started) return
        started = true
        void guest.loadURL(launchUrl).catch(() => { if (!disposed) callbacks.current.onError() })
      })
      guest.addEventListener('did-fail-load', event => {
        if (event.isMainFrame && event.errorCode !== -3 && !disposed) callbacks.current.onError()
      })
      guest.addEventListener('did-navigate', event => {
        if (event.url === `${appUrl}/dsh-desktop/expired`) callbacks.current.onExpired()
      })
      guest.addEventListener('render-process-gone', () => callbacks.current.onError())
      releaseLinks = api.onOpenRequested(lease.lease, url => {
        // New-window product links stay inside this product's guest.
        if (new URL(url).origin === appUrl) void guest.loadURL(url).catch(() => callbacks.current.onError())
      })
      mount.current.appendChild(guest)
    }).catch(() => { if (!disposed) callbacks.current.onError() })
    return () => { disposed = true; cleanup() }
  }, [launchUrl, appUrl, workspaceId])
  return <div ref={mount} className="dsh-kh-frame" style={{ display: 'flex' }} />
}
