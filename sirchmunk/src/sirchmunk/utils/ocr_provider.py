"""Configurable OCR transport with per-image caching and bounded image tiles."""
from __future__ import annotations

import base64
import hashlib
import io
import json
import os
from pathlib import Path
import time
import asyncio
import uuid
import threading

import httpx

from .source_extractor import SourceError


class OCRProvider:
    def __init__(self, config, key, cache_dir=None, transport=None):
        self.config, self.key = dict(config), key
        self.cache_dir = Path(cache_dir) if cache_dir else None
        self.transport = transport
        self.calls = 0
        self.validate = lambda: None
        self.started = time.monotonic()
        self.last_diagnostic = None
        self.observer = lambda code, details: None
        self.locator = {}
        self.cancelled=threading.Event()
        if not key and config.get('require_auth', True):
            raise SourceError('OCR_NOT_CONFIGURED', 'OCR 鉴权尚未配置', 503)

    def cancel(self):
        """Stop the HTTP request owned by the synchronous parser's worker thread."""
        self.cancelled.set()

    def _validate(self):
        if self.cancelled.is_set():
            raise SourceError('OCR_CANCELLED','文件识别已停止，原件仍保留',409)
        self.validate()

    def __call__(self, data, locator=None):
        self.locator=dict(locator or {})
        from PIL import Image
        try:
            picture = Image.open(io.BytesIO(data))
            if picture.width * picture.height > int(self.config.get('max_pixels',40000000)):
                raise SourceError('OCR_IMAGE_TOO_LARGE','图片像素超过 OCR 预算')
            picture = picture.convert('RGB')
        except (OSError, ValueError) as exc:
            raise SourceError('OCR_IMAGE_INVALID', '图片无法解码') from exc
        if picture.width * picture.height > int(self.config.get('max_pixels', 40000000)):
            raise SourceError('OCR_IMAGE_TOO_LARGE', '图片像素超过 OCR 预算')
        # Keep ordinary scanned pages and rows intact. Tiny tiles multiply paid
        # requests and can split a label from its value before the OCR sees it.
        edge = max(128, int(self.config.get('tile_edge', 2048)))
        overlap = min(32, edge // 8)
        texts = []
        def starts(length):
            positions = [0]
            while positions[-1] + edge < length:
                positions.append(positions[-1] + edge - overlap)
            return positions
        for y in starts(picture.height):
            for x in starts(picture.width):
                tile = picture.crop((x, y, min(x + edge, picture.width), min(y + edge, picture.height)))
                buffer = io.BytesIO()
                tile.save(buffer, format='PNG')
                try:
                    text = self._recognize(buffer.getvalue())
                except SourceError as exc:
                    if exc.code!='OCR_RESPONSE_TRUNCATED' or max(tile.size)<=256:
                        raise
                    parts=[]
                    for top,bottom in ((0,tile.height//2),(tile.height//2,tile.height)):
                        for left,right in ((0,tile.width//2),(tile.width//2,tile.width)):
                            part=io.BytesIO();tile.crop((left,top,right,bottom)).save(part,format='PNG')
                            parts.append(self._recognize(part.getvalue()))
                    text='\n\n'.join(parts)
                if text.strip():
                    texts.append(text.strip())
        return '\n\n'.join(texts)

    def _recognize(self, data):
        self._validate()
        identity = hashlib.sha256(data + json.dumps({k:v for k,v in self.config.items()
            if k not in ('key_cipher','activation')}, sort_keys=True).encode()).hexdigest()
        cache = self.cache_dir / (identity + '.json') if self.cache_dir else None
        if cache and cache.is_file():
            try:
                value = json.loads(cache.read_text('utf8'))
                if isinstance(value.get('text'), str):
                    self.observer('OCR_CACHE_HIT', {'model':self.config.get('model'),'stage':'cache'})
                    return value['text']
            except (ValueError,OSError):
                pass
        maximum = int(self.config.get('max_calls', 64))
        total = float(self.config.get('total_timeout', 180))
        timeout = float(self.config.get('request_timeout', 90))
        provider = self.config.get('provider', 'openai-compatible')
        base = self.config['base_url'].rstrip('/')
        encoded = base64.b64encode(data).decode('ascii')
        if provider == 'openai-compatible':
            url = base + '/chat/completions'
            payload = {'model': self.config['model'], 'stream': False, 'temperature': 0.1, 'max_tokens': int(self.config.get('max_tokens', 8192)),
                'messages': [{'role': 'user', 'content': [
                    {'type': 'image_url', 'image_url': {'url': 'data:image/png;base64,' + encoded}},
                    {'type': 'text', 'text': self.config.get('prompt','OCR:')}]}]}
            # Vendor extensions are opt-in per OCR configuration, so other
            # OpenAI-compatible providers keep their existing request contract.
            if self.config.get('thinking') in ('enabled', 'disabled'):
                payload['thinking'] = {'type': self.config['thinking']}
        elif provider == 'paddle':
            url = base + self.config.get('endpoint', '/layout-parsing')
            payload = {'file': encoded, 'fileType': 1, 'useDocOrientationClassify': False, 'useDocUnwarping': False}
        else:
            raise SourceError('OCR_PROTOCOL_UNSUPPORTED', '当前 OCR 协议尚未配置适配器', 503)
        headers = {'Authorization': 'Bearer ' + self.key} if self.key else {}
        last = None
        for attempt in range(max(0, int(self.config.get('retries', 1))) + 1):
            self._validate()
            remaining = total - (time.monotonic() - self.started)
            if self.calls >= maximum or remaining <= 0:
                raise SourceError('OCR_BUDGET_EXCEEDED', '文件达到 OCR 请求或时间预算，可保留已识别部分并重试')
            self.calls += 1
            request_started = time.monotonic()
            phase = 'connect'
            success = False
            call_id='ocr_'+uuid.uuid4().hex
            usage,receipt_id,finish_reason=None,None,None
            header_ms=None
            common={'attempt':attempt+1,'model':self.config.get('model'),'call_id':call_id,'locator':self.locator}
            self.observer('OCR_STARTED',{**common,'stage':phase})
            async def trace(event, info):
                nonlocal phase,header_ms
                if event.endswith('send_request_body.complete'):
                    phase = 'wait_response_headers'
                elif event.endswith('receive_response_headers.complete'):
                    phase = 'read_response_body'
                    header_ms=round((time.monotonic()-request_started)*1000)
            try:
                async def request():
                    async with httpx.AsyncClient(timeout=httpx.Timeout(min(timeout,remaining),connect=min(10,remaining)),
                        transport=self.transport,follow_redirects=False,trust_env=self.config.get('trust_env',False) is True) as client:
                        pending=asyncio.create_task(client.post(url,headers=headers,json=payload,extensions={'trace':trace}))
                        async def poll():
                            while not pending.done():
                                self._validate()
                                await asyncio.wait({pending},timeout=.1)
                            return await pending
                        try:
                            return await asyncio.wait_for(poll(),timeout=min(timeout,remaining))
                        finally:
                            if not pending.done():
                                pending.cancel()
                            await asyncio.gather(pending,return_exceptions=True)
                # extract_sections is synchronous. The product explicitly runs
                # the parser in a worker (see ContentService.process_one), then
                # joins that worker on cancellation before closing the store.
                response=asyncio.run(request())
                self._validate()
                try:
                    value=response.json()
                    usage=value.get('usage')
                    receipt_id=value.get('id')
                except (ValueError,AttributeError):
                    value={}
                if response.status_code >= 400:
                    if response.status_code in (401, 403):
                        raise SourceError('OCR_AUTH_FAILED', 'OCR 服务鉴权失败，请检查配置', 502)
                    if response.status_code in (400,404,413,422):
                        raise SourceError('OCR_REQUEST_REJECTED',f'OCR 接口或图片请求不兼容（HTTP {response.status_code}）',502)
                    raise SourceError('OCR_SERVICE_UNAVAILABLE', f'OCR 服务暂不可用（HTTP {response.status_code}）', 502)
                if provider == 'openai-compatible':
                    choice = value['choices'][0]
                    finish_reason=choice.get('finish_reason')
                    if choice.get('finish_reason') == 'length':
                        raise SourceError('OCR_RESPONSE_TRUNCATED', 'OCR 输出被截断，需缩小图像区域后重试')
                    text = choice['message']['content']
                else:
                    pieces = []
                    def collect(obj):
                        if isinstance(obj, dict):
                            for key, content in obj.items():
                                if key == 'block_content' and isinstance(content, str):
                                    pieces.append(content)
                                else:
                                    collect(content)
                        elif isinstance(obj, list):
                            for content in obj:
                                collect(content)
                    collect(value.get('result', {}))
                    text = '\n'.join(pieces)
                    if not pieces:
                        raise SourceError('OCR_RESPONSE_INVALID', 'Paddle 服务响应中没有可识别文本字段', 502)
                if not isinstance(text, str):
                    raise SourceError('OCR_RESPONSE_INVALID', 'OCR 返回格式不符合文本契约', 502)
                if len(text) > 100000:
                    raise SourceError('OCR_RESPONSE_INVALID', 'OCR 返回文本超过单块预算', 502)
                if cache:
                    cache.parent.mkdir(parents=True, exist_ok=True)
                    temporary = cache.with_suffix('.' + os.urandom(4).hex() + '.tmp')
                    temporary.write_text(json.dumps({'text': text}, ensure_ascii=False), encoding='utf8')
                    temporary.replace(cache)
                success = True
                self.last_diagnostic = {'phase':'completed','seconds':round(time.monotonic()-request_started,3),'attempt':attempt+1}
                self.observer('OCR_COMPLETED',{**common,'usage':usage,'receipt_id':receipt_id,'finish_reason':finish_reason,
                    'stage':'completed','duration_ms':round((time.monotonic()-request_started)*1000),'response_headers_ms':header_ms})
                return text
            except (httpx.TimeoutException,asyncio.TimeoutError) as exc:
                self.last_diagnostic = {'error':type(exc).__name__,'phase':phase,
                    'seconds':round(time.monotonic()-request_started,3),'attempt':attempt+1}
                message = ('OCR 请求已发出，等待识别服务响应超时，请检查提供方或网关'
                    if phase == 'wait_response_headers' else 'OCR 读取识别结果超时，可重试'
                    if phase == 'read_response_body' else 'OCR 连接或发送请求超时，可重试')
                last = SourceError('OCR_TIMEOUT', message, 504)
            except httpx.HTTPError as exc:
                self.last_diagnostic = {'error':type(exc).__name__,'phase':phase,
                    'seconds':round(time.monotonic()-request_started,3),'attempt':attempt+1}
                last = SourceError('OCR_CONNECTION_FAILED', 'OCR 网络连接失败，请检查服务地址和网络', 502)
            except (KeyError, ValueError, IndexError) as exc:
                last = SourceError('OCR_RESPONSE_INVALID', 'OCR 返回的数据无法解析', 502)
            except SourceError as exc:
                last = exc
                if exc.code != 'OCR_SERVICE_UNAVAILABLE':
                    raise
            finally:
                if not success:
                    self.observer(getattr(last,'code','OCR_RESPONSE_INVALID'),{**common,'stage':phase,
                        'usage':usage,'receipt_id':receipt_id,'finish_reason':finish_reason,'response_headers_ms':header_ms,
                        'duration_ms':round((time.monotonic()-request_started)*1000)})
        raise last
