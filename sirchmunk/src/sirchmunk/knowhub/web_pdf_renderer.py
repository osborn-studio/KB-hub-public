"""Render a captured document with controlled, binary-safe passive resources."""
from __future__ import annotations
import asyncio
import base64
import hashlib
import json
import os
import re
import socketserver
import threading
from contextlib import asynccontextmanager
from urllib.parse import urldefrag


def setting(name, default, maximum):
    return max(1, min(maximum, int(os.getenv(name, str(default)))))


def allowed_mime(kind, mime):
    mime=mime.split(';',1)[0].strip().lower()
    return ((kind=='stylesheet' and mime=='text/css') or
            (kind=='image' and mime.startswith('image/')) or
            (kind=='font' and (mime.startswith('font/') or mime in
             ('application/font-woff','application/x-font-woff','application/x-font-ttf',
              'application/x-font-opentype','application/vnd.ms-fontobject'))))


@asynccontextmanager
async def denied_network():
    """A real rejecting proxy: Chromium cannot bypass the Python transport."""
    # Threaded sockets avoid Windows Proactor pipe shutdown races when Chromium
    # is killed during cancellation; each handler has a bounded socket timeout.
    class Reject(socketserver.BaseRequestHandler):
        def handle(self):
            try:
                self.request.settimeout(2)
                self.request.recv(4096)
                self.request.sendall(b'HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')
            except OSError:
                pass
    server=socketserver.ThreadingTCPServer(('127.0.0.1',0),Reject)
    server.daemon_threads=True
    thread=threading.Thread(target=lambda:server.serve_forever(poll_interval=.05),daemon=True)
    thread.start()
    try:
        yield {
            'headless':True,
            'proxy':{'server':f'http://127.0.0.1:{server.server_address[1]}','bypass':'<-loopback>'},
            'args':['--disable-quic','--disable-background-networking',
                    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
        }
    finally:
        await asyncio.to_thread(server.shutdown)
        server.server_close()


async def render_pdf(html, url, fetch_resource):
    from playwright.async_api import async_playwright
    from lxml import html as html_dom
    # Keep publisher scripts disabled, including automation evaluation. Make
    # passive lazy images eager before loading so offscreen content is captured.
    document=html_dom.document_fromstring(html)
    for node in document.xpath('//img'):
        node.set('loading','eager')
    head=document.find('head')
    if head is None:
        head=html_dom.Element('head')
        document.insert(0,head)
    style=html_dom.Element('style')
    style.text='html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }'
    head.append(style)
    doctype=re.match(r'\s*(<!doctype[^>]*>)',html,re.IGNORECASE)
    render_html=html_dom.tostring(document,encoding='unicode',doctype=doctype.group(1) if doctype else None)
    width=setting('KNOWHUB_WEB_PDF_WIDTH',1280,1920)
    height=setting('KNOWHUB_WEB_PDF_HEIGHT',1810,3000)
    timeout=setting('KNOWHUB_WEB_PDF_TIMEOUT',45,90)
    max_pdf=setting('KNOWHUB_WEB_PDF_MAX_BYTES',10485760,20971520)
    max_resources=setting('KNOWHUB_WEB_PDF_RESOURCES',64,128)
    max_total=setting('KNOWHUB_WEB_PDF_RESOURCE_BYTES',16777216,33554432)
    resources={}
    warnings=[]
    count=total=0
    main_seen=False
    semaphore=asyncio.Semaphore(4)
    # Cache redirected responses so relative references resolve against the final URL.
    cache={}
    pending=set()
    commands=[]
    async with async_playwright() as playwright, denied_network() as options:
        browser=await playwright.chromium.launch(**options)
        try:
            if browser.version!=os.getenv('KNOWHUB_WEB_PDF_BROWSER_VERSION','140.0.7339.16'):
                raise RuntimeError('Chromium version does not match the pinned renderer deployment')
            async with asyncio.timeout(timeout):
                context=await browser.new_context(viewport={'width':width,'height':900},
                    java_script_enabled=False,service_workers='block',accept_downloads=False)
                async def handle_route(route):
                    nonlocal count,total,main_seen
                    request=route.request
                    if request.resource_type=='document' and request.url==urldefrag(url)[0] and not main_seen:
                        main_seen=True
                        await route.fulfill(status=200,content_type='text/html; charset=utf-8',body=render_html)
                        return
                    kind=request.resource_type
                    if kind not in ('stylesheet','image','font') or not request.url.startswith(('https://','http://')):
                        await route.abort()
                        return
                    count+=1
                    try:
                        if count>max_resources:
                            raise ValueError('resource_count_limit')
                        async with semaphore:
                            if total>=max_total:
                                raise ValueError('resource_bytes_limit')
                            response=cache.pop(request.url,None)
                            if response is None:
                                response=await fetch_resource(request.url)
                            code,body,mime,final_url=response
                            if code!=200 or not isinstance(body,bytes) or not allowed_mime(kind,mime):
                                raise ValueError('resource_unavailable')
                            if total+len(body)>max_total:
                                raise ValueError('resource_bytes_limit')
                            # All redirects already pass the pinned-IP transport; replay the
                            # final URL to Chromium without permitting a direct connection.
                            if final_url!=request.url:
                                cache[final_url]=response
                                resources[request.url]='redirect:'+final_url
                                await route.fulfill(status=302,headers={'location':final_url})
                                return
                            total+=len(body)
                            resources[request.url]=hashlib.sha256(body).hexdigest()
                            await route.fulfill(status=200,headers={'content-type':mime},body=body)
                    except asyncio.CancelledError:
                        raise
                    except Exception:
                        resources[request.url]='unavailable'
                        warnings.append({'kind':kind,'url':request.url[:4096]})
                        await route.abort()
                async def route_request(route):
                    task=asyncio.current_task()
                    pending.add(task)
                    try:
                        await handle_route(route)
                    finally:
                        pending.discard(task)
                await context.route('**/*',route_request)
                page=await context.new_page()
                await page.emulate_media(media='screen')
                navigation=asyncio.create_task(page.goto(url,wait_until='load',timeout=timeout*1000))
                commands.append(navigation)
                await asyncio.shield(navigation)
                # The load event does not wait for web fonts. Poll synchronously:
                # promise/RAF-based page helpers stall with publisher JS disabled.
                for _ in range(100):
                    font_check=asyncio.create_task(page.evaluate('({height: document.body.offsetHeight, fonts: document.fonts.status})'))
                    commands.append(font_check)
                    state=await asyncio.shield(font_check)
                    if state['fonts']=='loaded':
                        break
                    await asyncio.sleep(.1)
                else:
                    raise ValueError('Web fonts did not finish loading before PDF capture')
                printing=asyncio.create_task(page.pdf(width=f'{width}px',height=f'{height}px',print_background=True,
                    display_header_footer=False,margin={'top':'0','bottom':'0','left':'0','right':'0'}))
                commands.append(printing)
                pdf=await asyncio.shield(printing)
                if not pdf.startswith(b'%PDF-') or len(pdf)>max_pdf:
                    raise ValueError('PDF output exceeds size limit or is invalid')
                parameters={'renderer':'knowhub-pdf-2','browser':browser.version,'width':width,'height':height,
                            'viewport_height':900,'media':'screen','javascript':False,'print_background':True,
                            'margin':0,'resources_limit':max_resources,'resource_bytes_limit':max_total}
                fingerprint={'html':hashlib.sha256(html.encode()).hexdigest(),'url':url,
                             'resources':resources,'parameters':parameters}
                return {'pdf_base64':base64.b64encode(pdf).decode('ascii'),
                        'snapshot_hash':hashlib.sha256(json.dumps(fingerprint,sort_keys=True).encode()).hexdigest(),
                        'pdf_render':{**parameters,'status':'partial' if warnings else 'complete',
                                      'resource_count':count,'resource_bytes':total,'missing_resources':warnings}}
        finally:
            active=list(pending)
            for task in active:
                task.cancel()
            await asyncio.gather(*active,return_exceptions=True)
            try:
                await browser.close()
            finally:
                await asyncio.gather(*commands,return_exceptions=True)
