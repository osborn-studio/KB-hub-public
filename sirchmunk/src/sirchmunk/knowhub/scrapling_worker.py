"""Isolated HTTP collection + Scrapling extraction. Run via uvicorn --app-dir.

The transport pins validated public IPs, preserves TLS SNI, checks every hop,
and is cancellable. PDF rendering disables publisher scripts and direct network.
"""
from __future__ import annotations
import asyncio
from datetime import datetime, timezone
import ipaddress
import os
import re
import hmac
import socket
import zlib
import html as html_lib
import importlib.util
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit, urljoin
from urllib.robotparser import RobotFileParser
import httpx
from fastapi import FastAPI, HTTPException, Request

MAX_BYTES=min(8*1024*1024,max(1024,int(os.getenv('KNOWHUB_WEB_MAX_BYTES','2097152'))))
TIMEOUT=min(60,max(5,int(os.getenv('KNOWHUB_WEB_FETCH_TIMEOUT','30'))))
USER_AGENT='KnowHubResearch/1.0'
app=FastAPI(docs_url=None,redoc_url=None)
tasks={}
slots=asyncio.Semaphore(max(1,min(8,int(os.getenv('KNOWHUB_WEB_CONCURRENCY','3')))))
_spec=importlib.util.spec_from_file_location('knowhub_web_pdf_renderer',Path(__file__).with_name('web_pdf_renderer.py'))
pdf_renderer=importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(pdf_renderer)


async def resolve_target(url):
    try:
        p=urlsplit(url)
        if len(url)>4096 or p.scheme not in ('http','https') or not p.hostname or p.username or p.password:
            raise ValueError()
        port=p.port or (443 if p.scheme=='https' else 80)
        if port!=(443 if p.scheme=='https' else 80) or '\\' in url or any(ord(c)<32 for c in url):
            raise ValueError()
        host=p.hostname.encode('idna').decode()
        try:
            addresses=[ipaddress.ip_address(host)]
        except ValueError:
            rows=await asyncio.get_running_loop().getaddrinfo(host,port,type=socket.SOCK_STREAM)
            addresses=list(dict.fromkeys(ipaddress.ip_address(row[4][0]) for row in rows))
        if not addresses or any(not a.is_global or a.is_multicast or (getattr(a,'ipv4_mapped',None) and not a.ipv4_mapped.is_global) for a in addresses):
            raise ValueError()
        # Prefer IPv4 when both stacks are offered; no second DNS lookup occurs.
        addresses.sort(key=lambda a:a.version)
        return p,host,str(addresses[0])
    except (ValueError,UnicodeError,OSError):
        raise HTTPException(422,'拒绝访问非公开或不支持的网页地址')


async def get_public(url, obey_robots=False, raw=False, robots_cache=None):
    for _ in range(5):
        p,host,address=await resolve_target(url)
        if obey_robots:
            robots_url=urlunsplit((p.scheme,p.netloc,'/robots.txt','',''))
            cached=robots_cache.get(robots_url) if robots_cache is not None else None
            if cached is None:
                cached=await get_public(robots_url)
                if robots_cache is not None:
                    robots_cache[robots_url]=cached
            code,body,_,_=cached
            if code==200:
                policy=RobotFileParser()
                policy.parse(body.splitlines())
                if not policy.can_fetch(USER_AGENT,url):
                    raise HTTPException(403,'网站 robots 规则不允许读取此页面')
            elif code not in (404,410):
                raise HTTPException(403,'无法确认网站 robots 规则，未读取页面')
        pinned=httpx.URL(urlunsplit((p.scheme,p.netloc,p.path or '/',p.query,''))).copy_with(host=address)
        async with httpx.AsyncClient(timeout=TIMEOUT,trust_env=False,follow_redirects=False) as client:
            async with client.stream('GET',pinned,headers={'Host':p.netloc,'User-Agent':USER_AGENT,'Accept-Encoding':'identity',
                'Accept':'*/*' if raw else 'text/html,text/plain;q=0.9'},extensions={'sni_hostname':host}) as response:
                if response.status_code in (301,302,303,307,308):
                    if not response.headers.get('location'):
                        raise HTTPException(422,'网页重定向缺少地址')
                    url=urljoin(url,response.headers['location'])
                    continue
                if response.status_code>=400:
                    return response.status_code,b'' if raw else '',response.headers.get('content-type',''),url
                encoding=response.headers.get('content-encoding','identity').lower()
                if encoding not in ('','identity','gzip','deflate'):
                    raise HTTPException(422,'网页响应格式暂不支持，未取得正文')
                decoder=zlib.decompressobj(16+zlib.MAX_WBITS if encoding=='gzip' else zlib.MAX_WBITS) if encoding in ('gzip','deflate') else None
                length=response.headers.get('content-length')
                if length and (not length.isdigit() or int(length)>MAX_BYTES):
                    raise HTTPException(413,'网页超过读取大小限制')
                data=bytearray()
                wire_size=0
                async for chunk in response.aiter_raw():
                    wire_size+=len(chunk)
                    if wire_size>MAX_BYTES:
                        raise HTTPException(413,'网页超过读取大小限制')
                    if decoder:
                        try:
                            chunk=decoder.decompress(chunk,MAX_BYTES+1-len(data))
                        except zlib.error:
                            raise HTTPException(422,'网页响应损坏，未取得完整正文')
                    if len(data)+len(chunk)>MAX_BYTES:
                        raise HTTPException(413,'网页超过读取大小限制')
                    data.extend(chunk)
                if decoder and (not decoder.eof or decoder.unused_data):
                    raise HTTPException(422,'网页响应不完整，未取得完整正文')
                content_type=response.headers.get('content-type','').lower()
                if raw:
                    return response.status_code,bytes(data),content_type,url
                charset=re.search(r'charset=([\w-]+)',content_type)
                codec=charset.group(1) if charset else 'utf-8'
                try:
                    text=bytes(data).decode(codec,errors='replace')
                except LookupError:
                    text=bytes(data).decode('utf-8',errors='replace')
                return response.status_code,text,content_type,url
    raise HTTPException(422,'网页重定向次数超过限制')


async def collect(url):
    if os.getenv('KNOWHUB_WEB_PDF_ENABLED','1').lower() not in ('1','true','yes'):
        raise HTTPException(503,'网页 PDF 采集当前已关闭')
    async with slots, asyncio.timeout(min(150,max(30,int(os.getenv('KNOWHUB_WEB_CAPTURE_TIMEOUT','90'))))):
        robots_cache={}
        code,html,mime,final_url=await get_public(url,obey_robots=True,robots_cache=robots_cache)
        if code!=200:
            raise HTTPException(422,f'网页返回 HTTP {code}')
        if not any(t in mime for t in ('text/html','application/xhtml+xml','text/plain')):
            raise HTTPException(422,'首版仅支持 HTML 和纯文本网页')
        final=urlsplit(final_url)
        from scrapling import Selector
        page=Selector(html)
        title=page.css('title::text').get() or final.hostname or '网页原文'
        if 'text/plain' in mime:
            text=html.strip()
        else:
            candidates=page.css('article, main, [role="main"]')
            selected=max(candidates,key=lambda node:len(node.get_all_text())) if candidates else page
            text=selected.get_all_text(separator='\n',strip=True,ignore_tags=('script','style','noscript','nav','header','footer','aside','form','svg'))
        text=re.sub(r'\n{3,}','\n\n',text).strip()
        if len(text)<80:
            raise HTTPException(422,'网页没有足够正文，可能需要登录或浏览器渲染')
        published=page.css('meta[property="article:published_time"]::attr(content)').get()
        async def resource(resource_url):
            return await get_public(resource_url,obey_robots=True,raw=True,robots_cache=robots_cache)
        document=html if 'text/plain' not in mime else '<html><body><pre>'+html_lib.escape(html)+'</pre></body></html>'
        try:
            pdf=await pdf_renderer.render_pdf(document,final_url,resource)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            raise HTTPException(502,'网页 PDF 快照生成失败，未归档此页') from exc
        return {'url':url,'final_url':final_url,'title':title[:300],'raw_html':html,'text':text,
                'fetched_at':datetime.now(timezone.utc).isoformat(),'published_at':published,'extractor_version':'scrapling-0.4.15','truncated':False,**pdf}


def authorize(request):
    token=os.getenv('KNOWHUB_SCRAPLING_TOKEN','')
    if not token or not hmac.compare_digest(request.headers.get('authorization',''),'Bearer '+token):
        raise HTTPException(401,'需要内部服务凭据')


@app.get('/health')
async def health():
    return {'service':'knowhub-scrapling','version':'0.4.15'}


@app.post('/internal/fetch')
async def fetch(request: Request):
    authorize(request)
    data=await request.json()
    rid=data.get('request_id')
    if not isinstance(rid,str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,120}',rid) or not isinstance(data.get('url'),str):
        raise HTTPException(422,'采集请求格式不正确')
    if rid in tasks:
        raise HTTPException(409,'采集请求已在执行')
    task=asyncio.create_task(collect(data['url']))
    tasks[rid]=task
    async def disconnect():
        while not task.done():
            if await request.is_disconnected():
                task.cancel()
                return
            await asyncio.sleep(.15)
    monitor=asyncio.create_task(disconnect())
    try:
        return await task
    except asyncio.CancelledError:
        raise HTTPException(499,'网页读取已取消')
    except (httpx.HTTPError,TimeoutError):
        raise HTTPException(504,'网页连接失败或读取超时')
    finally:
        monitor.cancel()
        await asyncio.gather(monitor,return_exceptions=True)
        tasks.pop(rid,None)


@app.post('/internal/cancel')
async def cancel(request: Request):
    authorize(request)
    data=await request.json()
    task=tasks.get(data.get('request_id'))
    if task:
        task.cancel()
        await asyncio.gather(task,return_exceptions=True)
    return {'cancelled':bool(task)}
