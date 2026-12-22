"""Opt-in, single-use handoff into DSH's isolated native browser container."""
import hashlib
import os
import secrets
import time
from time import monotonic

from fastapi import Request
from fastapi.responses import HTMLResponse, JSONResponse

from .identity import _body, get_user
from .store import ApiError, now

TICKET_TTL = 60
MAX_PENDING = 128
SESSION_TTL = 43200

# A same-origin frame reuses the existing DSH presentation/session-renewal UI.
# The handoff is carried in the fragment, removed before any network request,
# redeemed once, and never placed in an HTTP URL or a persistent browser store.
LANDING = '''<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="referrer" content="no-referrer"><title>KnowHub 桌面工作区</title>
<style>html,body{margin:0;height:100%;font:14px system-ui}iframe{width:100%;height:100%;border:0;display:block}#state{padding:24px;color:#69788b}</style></head>
<body><div id="state">正在连接 KnowHub…</div><script>
(async()=>{
  let ticket=location.hash.slice(1);
  history.replaceState(null,'',location.pathname);
  const state=document.getElementById('state');
  try {
    if(ticket){
      const response=await fetch('/api/kh/dsh-desktop/redeem',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ticket}),credentials:'same-origin'});
      ticket=''; if(!response.ok)throw new Error('expired');
    }else if(!(await fetch('/api/kh/me',{credentials:'same-origin'})).ok){throw new Error('expired');}
    const frame=document.createElement('iframe');frame.title='KnowHub 知识库';frame.allow='microphone; autoplay; clipboard-write';
    window.addEventListener('message',event=>{
      if(event.origin!==location.origin || event.source !== frame.contentWindow || event.data?.type!=='knowhub:session-required')return;
      location.replace('/dsh-desktop/expired');
    });
    frame.src='/?embed=dsh&parentOrigin='+encodeURIComponent(location.origin);
    state.remove();document.body.appendChild(frame);
  }catch{state.textContent='连接已过期，请点击上方“重新加载”重新连接。';location.replace('/dsh-desktop/expired');}
})();
</script></body></html>'''


def register(app, store):
    enabled = os.getenv('KNOWHUB_DSH_DESKTOP_ENABLED', '').lower() in ('1', 'true')
    tickets = {}

    def require_enabled():
        if not enabled:
            raise ApiError('NOT_FOUND', '桌面连接未启用', 404)

    @app.post('/api/kh/dsh-desktop/tickets')
    async def issue(request: Request):
        require_enabled()
        actor = get_user(request)
        store.require_admin(actor)
        if not actor['active']:
            raise ApiError('AUTH_REQUIRED', '账号不可用', 401)
        stamp = monotonic()
        for key, entry in list(tickets.items()):
            if entry[1] <= stamp:
                tickets.pop(key, None)
        if len(tickets) >= MAX_PENDING:
            raise ApiError('RATE_LIMIT', '连接请求过多，请稍后重试', 429)
        ticket = secrets.token_urlsafe(32)
        issuer = hashlib.sha256(request.cookies['kh_session'].encode()).hexdigest()
        tickets[hashlib.sha256(ticket.encode()).hexdigest()] = (issuer, stamp + TICKET_TTL)
        return {'data': {'ticket': ticket, 'expires_in': TICKET_TTL}}

    @app.post('/api/kh/dsh-desktop/redeem')
    async def redeem(request: Request):
        require_enabled()
        data = await _body(request)
        ticket = data.get('ticket')
        if not isinstance(ticket, str) or not 20 <= len(ticket) <= 128:
            raise ApiError('TICKET_EXPIRED', '连接已过期，请重新打开项目', 401)
        entry = tickets.pop(hashlib.sha256(ticket.encode()).hexdigest(), None)
        if entry is None or entry[1] <= monotonic():
            raise ApiError('TICKET_EXPIRED', '连接已过期，请重新打开项目', 401)
        with store.tx():
            actor = store.one('SELECT u.*,s.expires_at FROM sessions s JOIN users u ON u.id=s.user_id '
                              'WHERE s.token_hash=? AND s.expires_at>? AND u.active=1 AND u.role=?',
                              (entry[0], time.time(), 'admin'))
            if actor is None:
                raise ApiError('TICKET_EXPIRED', '连接已过期，请重新打开项目', 401)
            token = secrets.token_urlsafe(48)
            expires = min(actor['expires_at'], time.time() + SESSION_TTL)
            store.execute('INSERT INTO sessions VALUES(?,?,?,?)',
                          (hashlib.sha256(token.encode()).hexdigest(), actor['id'], expires, now()))
            store.audit(actor, 'dsh_desktop_connect', 'user', actor['id'], 'company', {'result': 'success'})
        response = JSONResponse({'data': {'ok': True}})
        response.set_cookie('kh_session', token, httponly=True, samesite='strict',
                            secure=os.getenv('KNOWHUB_COOKIE_SECURE', '').lower() in ('1', 'true'),
                            max_age=max(1, int(expires - time.time())), path='/')
        return response

    @app.get('/dsh-desktop')
    async def landing():
        require_enabled()
        return HTMLResponse(LANDING, headers={'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer'})

    @app.get('/dsh-desktop/expired')
    async def expired():
        require_enabled()
        return HTMLResponse('<html lang="zh-CN"><title>KnowHub 重新连接</title><p>正在重新连接 KnowHub，请稍候…</p></html>',
                            headers={'Cache-Control': 'no-store'})
