"""行业热点:AIHOT 热榜代理与已同步报告索引。

配置(KH_HOTSPOTS,分号分隔多条,每条 `行业键|AIHOT基础URL|库名|显示名|分类键:标签,...`):
    KH_HOTSPOTS=AI|http://localhost:3000|行业情报-AI
第三段可省,默认 `行业情报-{行业名}`,须与 aihot-bridge 的 AIHOT_INDUSTRIES 对应一致。
第四、五段可省；旧版 AI 条目保留原有分类。

路由(登录用户可读;报告另做库级 read 授权检查):
    GET /api/kh/hotspot/industries                配置的行业清单
    GET /api/kh/hotspot/{key}/hot                 AIHOT 热榜(60s 内存缓存,上游故障降级旧缓存)
    GET /api/kh/hotspot/{key}/reports?kind=日报    该行业库中已同步的 AIHOT 报告文件
"""
from __future__ import annotations

import logging
import asyncio
import os
import time
import io
import json
import re
import zipfile
from html.parser import HTMLParser
from urllib.parse import urlsplit
from contextlib import asynccontextmanager

import httpx
from fastapi import Request

from .store import ApiError, now

logger = logging.getLogger(__name__)

CACHE_TTL_SECONDS = 60
HOT_TIMEOUT_SECONDS = 10
REPORT_LIMIT = 50
MAX_CACHE_ENTRIES = 64
MAX_UPSTREAM_BYTES = 4 * 1024 * 1024
ID_PATTERN = r'[a-zA-Z0-9_-]{1,80}'
AI_CATEGORIES = {'ai-models': '模型', 'ai-products': '产品', 'industry': '行业',
                 'paper': '论文', 'tip': '教程', 'opinion': '观点'}


class _ReadableText(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts, self.blocked = [], 0

    def handle_starttag(self, tag, attrs):
        if tag in ('script', 'style', 'iframe', 'object'):
            self.blocked += 1
        elif not self.blocked and tag in ('p', 'br', 'div', 'li', 'h1', 'h2', 'h3', 'tr'):
            self.parts.append('\n')

    def handle_endtag(self, tag):
        if tag in ('script', 'style', 'iframe', 'object') and self.blocked:
            self.blocked -= 1
        elif not self.blocked and tag in ('p', 'div', 'li', 'h1', 'h2', 'h3', 'tr'):
            self.parts.append('\n')

    def handle_data(self, text):
        if not self.blocked:
            self.parts.append(text)


def _plain(html):
    parser = _ReadableText()
    parser.feed(html or '')
    return '\n\n'.join(line.strip() for line in ''.join(parser.parts).splitlines() if line.strip())


def _public_item(payload):
    if not isinstance(payload, dict) or not isinstance(payload.get('id'), str) or not isinstance(payload.get('title'), str):
        raise ValueError('invalid item contract')
    item = dict(payload)
    body = item.get('body') if item.get('readingMode') == 'full' else None
    item['bodyComplete'] = body.get('complete', False) if isinstance(body, dict) else False
    item['bodyText'] = _plain((body.get('zh') or body.get('original')) if isinstance(body, dict) else '')
    item['body'] = None  # No upstream HTML crosses the integration boundary.
    url = (item.get('links') or {}).get('original', '')
    parsed = urlsplit(url)
    item['links'] = {'original': url if parsed.scheme in ('http', 'https') and parsed.netloc and not parsed.username else ''}
    return item


def _archive_docx(item):
    from docx import Document
    document, raw, output = Document(), io.BytesIO(), io.BytesIO()
    document.add_heading(item['title'], 0)
    for label, value in [('来源', (item.get('source') or {}).get('name')), ('原文链接', item['links']['original']),
                         ('发布时间', item.get('publishedAt')), ('采集时间', item.get('discoveredAt')),
                         ('分类', item.get('category')), ('标签', ' / '.join(item.get('tags') or [])),
                         ('AI 评分', item.get('score'))]:
        if value is not None:
            document.add_paragraph(f'{label}：{value}')
    for title, text in [('AI 摘要（请结合原文核实）', item.get('summary')),
                        ('AI 详读（基于采集材料整理，非原文）', item.get('researchText')),
                        ('推荐理由', item.get('reason')), ('采集正文（来源原文）', item.get('bodyText'))]:
        if text:
            document.add_heading(title, 1)
            for line in text.splitlines():
                if line.strip():
                    document.add_paragraph(line)
    if not item.get('bodyText'):
        document.add_paragraph('此来源仅提供摘要，完整内容请访问原文链接。')
    document.save(raw)
    # Stable ZIP headers make retries byte-identical and reuse native SHA256 dedup.
    with zipfile.ZipFile(raw) as source, zipfile.ZipFile(output, 'w', zipfile.ZIP_DEFLATED) as target:
        for name in sorted(source.namelist()):
            info = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            target.writestr(info, source.read(name))
    return output.getvalue()


def _view_params(resource, pairs):
    root = resource.split('/')[0]
    allowed = {'timeline': {'channel', 'category', 'tag', 'cursor', 'limit'},
               'pool': {'channel', 'category', 'tag', 'q', 'tab', 'page'},
               'topics': {'page'} if '/' in resource else set(),
               'groups': {'channel', 'category', 'tag'}}.get(root, set())
    params = {}
    for key, value in pairs:
        maximum = {'q': 200, 'cursor': 2048}.get(key, 80)
        if key not in allowed or key in params or len(value) > maximum:
            raise ApiError('INVALID_QUERY', '筛选参数无效或过长', 400)
        if key in ('page', 'limit') and (not value.isdigit() or not 1 <= int(value) <= (50 if key == 'page' else 40)):
            raise ApiError('INVALID_QUERY', '分页参数超出范围', 400)
        params[key] = value
    return params


@asynccontextmanager
async def _http(client=None):
    if client is not None:
        yield client
    else:
        async with httpx.AsyncClient(timeout=HOT_TIMEOUT_SECONDS, follow_redirects=False) as owned:
            yield owned


async def _fetch_view(entry, resource, params=None, client=None):
    pattern = rf'(hot|timeline|pool|topics|reports/(daily|weekly|monthly)(/(latest-page|[0-9]{{4}}-(W[0-9]{{2}}|[0-9]{{2}}(-[0-9]{{2}})?)))?|items/{ID_PATTERN}(/original)?|stories/{ID_PATTERN}(/followups)?|topics/{ID_PATTERN}|groups/{ID_PATTERN}/reports)'
    if not re.fullmatch(pattern, resource):
        raise ApiError('NOT_FOUND', '不支持的热点阅读路径', 404)
    try:
        async with _http(client) as client:
            path = '/api/site/' + resource
            for attempt in range(3):
                async with client.stream('GET', entry['aihot'] + path, params=params or {}) as response:
                    if response.status_code == 308 and resource.startswith('stories/'):
                        location = response.headers.get('location', '')
                        if not re.fullmatch(rf'/api/site/stories/{ID_PATTERN}', location):
                            raise ValueError('unsafe redirect')
                        path = location
                        continue
                    if response.status_code == 404:
                        raise ApiError('NOT_FOUND', '该内容已撤下或尚未公开', 404)
                    if response.status_code == 400:
                        raise ApiError('INVALID_QUERY', '筛选条件或分页已失效，请返回列表重试', 400)
                    response.raise_for_status()
                    chunks, size = [], 0
                    async for chunk in response.aiter_bytes():
                        size += len(chunk)
                        if size > MAX_UPSTREAM_BYTES:
                            raise ValueError('oversized response')
                        chunks.append(chunk)
                    payload = json.loads(b''.join(chunks))
                    break
            else:
                raise ValueError('redirect loop')
        if not isinstance(payload, dict):
            raise ValueError('invalid public response')
        if resource.startswith('items/'):
            return _public_item(payload)
        root = resource.split('/')[0]
        if root == 'reports':
            if resource.endswith('latest-page'):
                if not isinstance(payload.get('index'), list) or not (payload.get('report') is None or isinstance(payload['report'], dict)):
                    raise ValueError('invalid report page')
            elif resource.count('/') == 1:
                if not isinstance(payload.get('items'), list):
                    raise ValueError('invalid report index')
            elif not isinstance(payload.get('sections'), list):
                raise ValueError('invalid report detail')
            return payload
        field = {'hot': 'entries', 'timeline': 'cards', 'pool': 'items', 'topics': 'items' if '/' in resource else 'topics',
                 'stories': 'items' if resource.endswith('/followups') else 'timeline', 'groups': 'reports'}[root]
        if not isinstance(payload.get(field), list):
            raise ValueError('upstream contract drift')
        return payload
    except (httpx.HTTPError, ValueError, TypeError) as exc:
        logger.warning('热点阅读上游 %s %s', entry['key'], type(exc).__name__)
        raise ApiError('UPSTREAM_FAILED', '热点内容暂时无法读取，请稍后重试', 502) from exc


def _validate_payload(payload):
    """Reject an upstream contract drift instead of rendering a blank board."""
    if isinstance(payload, list):
        topics = payload
    elif isinstance(payload, dict):
        topics = next((payload[k] for k in ('topics', 'items', 'stories') if isinstance(payload.get(k), list)), None)
    else:
        topics = None
    if topics is None or any(not isinstance(item, dict) for item in topics):
        raise ValueError('hot-topics response must contain a list of topic objects')
    for item in topics:
        if not any(item.get(k) for k in ('title', 'name', 'storyId', 'publicId')):
            raise ValueError('hot-topics topic is missing title/id')
    return payload


def _entries() -> list[dict]:
    """解析 KH_HOTSPOTS;格式错误静默跳过,未配置返回空清单(前端显示引导文案)。"""
    out: list[dict] = []
    for part in os.getenv('KH_HOTSPOTS', '').split(';'):
        part = part.strip()
        if not part:
            continue
        fields = [f.strip() for f in part.split('|')]
        if not 2 <= len(fields) <= 5 or not fields[0] or not fields[1]:
            logger.warning('KH_HOTSPOTS 条目格式错误(应为 行业键|URL|库名|显示名|分类): %r', part)
            continue
        if not re.fullmatch(r'[\w-]{1,80}', fields[0]) or any(e['key'] == fields[0] for e in out):
            logger.warning('KH_HOTSPOTS 行业名无效或重复，已跳过该条配置')
            continue
        categories = AI_CATEGORIES.copy() if fields[0] == 'AI' else {}
        if len(fields) > 4:
            categories = {}
            for pair in fields[4].split(','):
                key, separator, label = pair.partition(':')
                key, label = key.strip(), label.strip()
                if (not separator or not re.fullmatch(r'[a-z][a-z0-9-]{0,39}', key)
                        or not label or len(label) > 24 or key in categories):
                    logger.warning('KH_HOTSPOTS 行业 %s 分类配置无效，已跳过该行业', fields[0])
                    categories = None
                    break
                categories[key] = label
            if categories is None:
                continue
        out.append({
            'key': fields[0],
            'name': (fields[3] if len(fields) > 3 and fields[3] else fields[0]),
            'aihot': fields[1].rstrip('/'),
            'library': (fields[2] if len(fields) > 2 and fields[2] else f'行业情报-{fields[0]}'),
            'categories': categories,
        })
    return out


def register(app, store):
    from .identity import get_user

    async def read_view(entry, resource, params=None):
        return await _fetch_view(entry, resource, params, client=getattr(app.state, "hotspot_http", None))

    store.execute('''CREATE TABLE IF NOT EXISTS kh_hotspot_personal(
        user_id TEXT NOT NULL REFERENCES users(id), industry TEXT NOT NULL,
        kind TEXT NOT NULL, target TEXT NOT NULL, enabled INTEGER NOT NULL,
        updated_at TEXT NOT NULL, PRIMARY KEY(user_id,industry,kind,target))''')

    cache: dict[str, tuple[float, dict]] = {}

    def _find(key: str) -> dict:
        for entry in _entries():
            if entry['key'] == key:
                return entry
        raise ApiError('NOT_FOUND', '未配置该行业的热点源', 404)

    async def body(request):
        length = request.headers.get('content-length', '')
        if length and (not length.isdigit() or int(length) > 8192):
            raise ApiError('INVALID_INPUT', '设置内容过长', 400)
        raw = bytearray()
        async for chunk in request.stream():
            if len(raw) + len(chunk) > 8192:
                raise ApiError('INVALID_INPUT', '设置内容过长', 400)
            raw.extend(chunk)
        try:
            value = json.loads(raw)
        except (ValueError, UnicodeError):
            raise ApiError('INVALID_INPUT', '设置格式无效', 400)
        if not isinstance(value, dict):
            raise ApiError('INVALID_INPUT', '设置格式无效', 400)
        return value

    def preferences(user):
        saved = store.one("SELECT target FROM kh_hotspot_personal WHERE user_id=? AND industry='' AND kind='subscriptions'", (user['id'],))
        keys = [e['key'] for e in _entries()]
        return {'subscriptions': [k for k in json.loads(saved['target']) if k in keys] if saved else keys}

    @app.get('/api/kh/hotspot/preferences')
    async def get_preferences(request: Request):
        return {'data': preferences(get_user(request))}

    @app.put('/api/kh/hotspot/preferences')
    async def set_preferences(request: Request):
        user, value = get_user(request), await body(request)
        selected = value.get('subscriptions')
        keys = [e['key'] for e in _entries()]
        if set(value) != {'subscriptions'} or not isinstance(selected, list) or any(not isinstance(k, str) or k not in keys for k in selected):
            raise ApiError('INVALID_INPUT', '只能订阅已接入的行业', 400)
        with store.tx() as db:
            db.execute("DELETE FROM kh_hotspot_personal WHERE user_id=? AND industry='' AND kind='subscriptions'", (user['id'],))
            db.execute('INSERT INTO kh_hotspot_personal VALUES(?,?,?,?,?,?)',
                       (user['id'], '', 'subscriptions', json.dumps(list(dict.fromkeys(selected))), 1, now()))
        return {'data': preferences(user)}

    @app.get('/api/kh/hotspot/{key}/personal')
    async def personal(key: str, request: Request):
        user = get_user(request)
        _find(key)
        rows = store.all('SELECT kind,target FROM kh_hotspot_personal WHERE user_id=? AND industry=? AND enabled=1', (user['id'], key))
        return {'data': {kind: [r['target'] for r in rows if r['kind'] == kind] for kind in ('bookmark', 'read', 'follow')}}

    @app.put('/api/kh/hotspot/{key}/personal/{kind}/{target}')
    async def set_personal(key: str, kind: str, target: str, request: Request):
        user = get_user(request)
        entry = _find(key)
        value = await body(request)
        if kind not in ('bookmark', 'read', 'follow') or not re.fullmatch(ID_PATTERN, target) or set(value) != {'enabled'} or type(value.get('enabled')) is not bool:
            raise ApiError('INVALID_INPUT', '个人状态格式无效', 400)
        if value['enabled']:
            # Verify public availability; clients cannot manufacture nonexistent follows/items.
            await read_view(entry, f'topics/{target}' if kind == 'follow' else f'items/{target}')
            store.execute('INSERT INTO kh_hotspot_personal VALUES(?,?,?,?,?,?) ON CONFLICT(user_id,industry,kind,target) DO UPDATE SET enabled=1,updated_at=excluded.updated_at',
                          (user['id'], key, kind, target, 1, now()))
        else:
            store.execute('DELETE FROM kh_hotspot_personal WHERE user_id=? AND industry=? AND kind=? AND target=?', (user['id'], key, kind, target))
        return {'data': {'kind': kind, 'target': target, 'enabled': value['enabled']}}

    @app.get('/api/kh/hotspot/{key}/bookmarks')
    async def bookmarks(key: str, request: Request, page: int = 1):
        user = get_user(request)
        entry = _find(key)
        if page < 1 or page > 10000:
            raise ApiError('INVALID_QUERY', '分页参数超出范围', 400)
        args = (user['id'], key)
        total = store.one("SELECT count(*) n FROM kh_hotspot_personal WHERE user_id=? AND industry=? AND kind='bookmark'", args)['n']
        rows = store.all("SELECT target FROM kh_hotspot_personal WHERE user_id=? AND industry=? AND kind='bookmark' ORDER BY updated_at DESC,target LIMIT 20 OFFSET ?", (*args, (page-1)*20))
        gate = asyncio.Semaphore(4)
        async def read(row):
            async with gate:
                try:
                    return await read_view(entry, 'items/' + row['target'])
                except ApiError as exc:
                    if exc.status != 404:
                        raise
                    return {'id': row['target'], 'title': '报道已撤下', 'source': {'name': '不可用'}, 'unavailable': True}
        return {'data': {'items': await asyncio.gather(*(read(row) for row in rows)), 'total': total, 'page': page, 'pageCount': (total+19)//20}}

    @app.get('/api/kh/hotspot/{key}/view/{resource:path}')
    async def view(key: str, resource: str, request: Request):
        get_user(request)
        params = _view_params(resource, request.query_params.multi_items())
        return {'data': await read_view(_find(key), resource, params)}

    async def integration(entry, resource, method='GET', payload=None):
        token = os.getenv('KNOWHUB_INTEGRATION_TOKEN', '')
        if len(token) < 32:
            raise ApiError('NOT_CONFIGURED', '采编服务尚未配置连接令牌', 503)
        try:
            async with _http(getattr(app.state, 'hotspot_http', None)) as client:
                async with client.stream(method, entry['aihot'] + '/api/integrations/knowhub/' + resource,
                                         headers={'Authorization': 'Bearer ' + token}, json=payload) as response:
                    chunks, size = [], 0
                    async for chunk in response.aiter_bytes():
                        size += len(chunk)
                        if size > MAX_UPSTREAM_BYTES:
                            raise ValueError('oversized response')
                        chunks.append(chunk)
                    data = json.loads(b''.join(chunks))
                    if response.status_code in (400, 404, 409):
                        raise ApiError('EDITORIAL_REJECTED', str(data.get('error', '操作未执行'))[:240], response.status_code)
                    response.raise_for_status()
                    if not isinstance(data, dict):
                        raise ValueError('invalid integration contract')
                    return data
        except (httpx.HTTPError, ValueError, TypeError) as exc:
            raise ApiError('UPSTREAM_FAILED', '采编服务暂时不可用，请检查引擎与 worker 状态', 502) from exc

    @app.get('/api/kh/hotspot/{key}/collection')
    async def collection(key: str, request: Request):
        """向已登录读者公开采集时效摘要，不泄漏信源错误或服务凭据。"""
        get_user(request)
        status = await integration(_find(key), 'status')
        rows = status.get('sources', {}).get('rows', [])
        if not isinstance(rows, list):
            rows = []
        enabled = [row for row in rows if isinstance(row, dict) and row.get('enabled')]

        def latest(field):
            from datetime import datetime
            candidates = []
            for row in enabled:
                value = row.get(field)
                if not isinstance(value, str):
                    continue
                try:
                    instant = datetime.fromisoformat(value.replace('Z', '+00:00')).timestamp()
                except ValueError:
                    continue
                candidates.append((instant, value))
            return max(candidates)[1] if candidates else None

        return {'data': {
            'collectionEnabled': status.get('collectionEnabled') is True,
            'modelsEnabled': status.get('modelsEnabled') is True,
            'workerAlive': status.get('worker', {}).get('alive') is True,
            'sourceCount': len(enabled),
            'failingSources': sum(row.get('health') == 'failing' for row in enabled),
            'lastSuccessAt': latest('last_ok_at'),
            'lastAttemptAt': latest('last_fetch_at'),
        }}

    @app.get('/api/kh/hotspot/{key}/editorial/status')
    async def editorial_status(key: str, request: Request):
        store.require_admin(get_user(request))
        return {'data': await integration(_find(key), 'status')}

    @app.get('/api/kh/hotspot/{key}/editorial/logs')
    async def editorial_logs(key: str, request: Request):
        store.require_admin(get_user(request))
        return {'data': await integration(_find(key), 'logs')}

    @app.post('/api/kh/hotspot/{key}/editorial/{action}')
    async def editorial_action(key: str, action: str, request: Request):
        store.require_admin(get_user(request))
        if action not in ('collect', 'compose'):
            raise ApiError('NOT_FOUND', '未知采编操作', 404)
        return {'data': await integration(_find(key), action, 'POST', await body(request))}

    @app.get('/api/kh/hotspot/{key}/reading/{item_id}')
    async def reading(key: str, item_id: str, request: Request):
        get_user(request)
        if not re.fullmatch(ID_PATTERN, item_id):
            raise ApiError('NOT_FOUND', '报道编号无效', 404)
        return {'data': await integration(_find(key), 'reading/' + item_id)}

    @app.get('/api/kh/hotspot/{key}/material/{item_id}')
    async def material(key: str, item_id: str, request: Request):
        get_user(request)
        if not re.fullmatch(ID_PATTERN, item_id):
            raise ApiError('NOT_FOUND', '报道编号无效', 404)
        from fastapi.responses import JSONResponse
        data = await integration(_find(key), 'material/' + item_id)
        if not isinstance(data.get('bodyText'), str) or data.get('id') != item_id:
            raise ApiError('UPSTREAM_FAILED', '采集正文格式无效，请重试', 502)
        return JSONResponse({'data': data}, headers={'Cache-Control': 'private, no-store'})

    @app.get('/api/kh/hotspot/{key}/briefing/{kind}/{period}')
    async def briefing(key: str, kind: str, period: str, request: Request):
        get_user(request)
        if kind not in ('daily', 'weekly', 'monthly') or not re.fullmatch(r'[0-9]{4}-(W[0-9]{2}|[0-9]{2}(-[0-9]{2})?)', period):
            raise ApiError('INVALID_INPUT', '期刊参数无效', 400)
        return {'data': await integration(_find(key), f'briefing/{kind}/{period}')}

    @app.post('/api/kh/hotspot/{key}/reading/{item_id}')
    async def create_reading(key: str, item_id: str, request: Request):
        store.require_admin(get_user(request))
        if not re.fullmatch(ID_PATTERN, item_id):
            raise ApiError('NOT_FOUND', '报道编号无效', 404)
        return {'data': await integration(_find(key), 'reading/' + item_id, 'POST', {})}

    @app.post('/api/kh/hotspot/{key}/archive/{item_id}')
    async def archive(key: str, item_id: str, request: Request):
        user = get_user(request)
        entry = _find(key)
        if not re.fullmatch(ID_PATTERN, item_id):
            raise ApiError('NOT_FOUND', '文章标识无效', 404)
        library = store.one('SELECT * FROM libraries WHERE name=?', (entry['library'],))
        if not library:
            raise ApiError('NOT_FOUND', '目标行业知识库尚未创建', 404)
        store.authorize(user, library['id'], 'upload')
        item = await read_view(entry, f'items/{item_id}')
        if os.getenv('KNOWHUB_INTEGRATION_TOKEN') and item.get('readingMode') != 'summary-only':
            collected = await integration(entry, 'material/' + item_id)
            if collected.get('status') == 'ok' and isinstance(collected.get('bodyText'), str):
                item['bodyText'] = collected['bodyText']
                paragraphs = collected.get('paragraphs')
                if isinstance(paragraphs, list) and all(isinstance(p, str) for p in paragraphs) and ' '.join(' '.join(paragraphs).split()) == ' '.join(item['bodyText'].split()):
                    item['bodyText'] = '\n\n'.join(paragraphs)
            research = (await integration(entry, 'reading/' + item_id)).get('reading')
            if research:
                item['researchText'] = '\n\n'.join(f"{s['heading']}\n{s['text']}" for s in research['sections']) + '\n\n资料局限：' + research['limitations']
        from starlette.concurrency import run_in_threadpool
        def save():
            data = _archive_docx(item)
            title = re.sub(r'[\\/:*?"<>|\x00-\x1f]', '_', item['title'])[:100]
            result = app.state.content.upload(user, library['id'], f'AIHOT-文章-{title}-{item_id}.docx', data)
            if not result.get('reused'):
                tags = [tag[:60] for tag in item.get('tags', []) if isinstance(tag, str)][:30]
                store.execute('UPDATE kh_sources SET tags_json=? WHERE id=?', (json.dumps(tags, ensure_ascii=False), result['id']))
                result['tags'] = tags
            return result
        return {'data': await run_in_threadpool(save)}

    @app.get('/api/kh/hotspot/{key}/events/{story_id}/knowledge')
    async def event_knowledge(key: str, story_id: str, request: Request):
        user = get_user(request)
        entry = _find(key)
        if not re.fullmatch(ID_PATTERN, story_id):
            raise ApiError('NOT_FOUND', '事件标识无效', 404)
        library = store.one('SELECT * FROM libraries WHERE name=?', (entry['library'],))
        if not library:
            raise ApiError('NOT_FOUND', '目标行业知识库尚未创建', 404)
        store.authorize(user, library['id'], 'read')
        def literal(value):
            return value.replace('\\', '\\\\').replace('%', '\\%').replace('_', '\\_')
        source = store.one("SELECT * FROM kh_sources WHERE library_id=? AND deleted=0 AND name LIKE ? ESCAPE '\\' ORDER BY updated_at DESC LIMIT 1",
                           (library['id'], f'AIHOT-事件-{literal(key)}-%-{literal(story_id)}.docx'))
        if source:
            source = app.state.content.serialize_source(user, app.state.content.source(user, source['id']))
        return {'data': {'library_id': library['id'], 'source': source}}

    @app.get('/api/kh/hotspot/industries')
    async def industries(request: Request):
        user = get_user(request)
        # Advertise the configured integration, never credentials or upstream addresses.
        # Older services omit features; the frontend treats omission as unsupported.
        connected = len(os.getenv('KNOWHUB_INTEGRATION_TOKEN', '')) >= 32
        features = {'native_briefs': connected, 'editorial': connected and user['role'] == 'admin', 'reading': connected}
        return {'data': [
            {'key': e['key'], 'name': e['name'], 'library': e['library'],
             'categories': e['categories'], 'features': features} for e in _entries()
        ]}

    @app.get('/api/kh/hotspot/{key}/hot')
    async def hot(key: str, request: Request):
        get_user(request)
        entry = _find(key)
        now = time.monotonic()
        cached = cache.get(key)
        if cached and now - cached[0] < CACHE_TTL_SECONDS:
            return {'data': cached[1]}
        try:
            async with _http(getattr(app.state, 'hotspot_http', None)) as client:
                response = await client.get(entry['aihot'] + '/api/v1/hot-topics')
                response.raise_for_status()
                payload = _validate_payload(response.json())
        except (httpx.HTTPError, ValueError) as exc:
            logger.warning('热点上游 %s 不可用(%s)', key, exc.__class__.__name__)
            if cached:
                logger.warning('热点上游 %s 不可用(%s),使用 %d 秒前缓存', key, exc.__class__.__name__, now - cached[0])
                return {'data': cached[1]}
            raise ApiError('UPSTREAM_FAILED', '行业热点服务暂不可用，请稍后重试', 502)
        cache[key] = (now, payload)
        if len(cache) > MAX_CACHE_ENTRIES:
            oldest = min(cache, key=lambda item: cache[item][0])
            cache.pop(oldest, None)
        return {'data': payload}

    @app.get('/api/kh/hotspot/{key}/reports')
    async def reports(key: str, request: Request, kind: str = ''):
        user = get_user(request)
        entry = _find(key)
        library = store.one('SELECT * FROM libraries WHERE name=?', (entry['library'],))
        if not library:
            raise ApiError('NOT_FOUND', f'知识库「{entry["library"]}」尚未创建,请先由管理员创建并完成首次同步', 404)
        store.authorize(user, library['id'], 'read')
        if kind not in ('', '日报', '周报', '月报', '事件', '文章'):
            raise ApiError('INVALID_QUERY', '归档类型无效', 400)
        pattern = f'AIHOT-{kind}-%' if kind else 'AIHOT-%'
        rows = store.all(
            'SELECT * FROM kh_sources '
            'WHERE library_id=? AND deleted=0 AND name LIKE ? ORDER BY updated_at DESC',
            (library['id'], pattern),
        )
        visible = []
        for source in rows:
            if store.permissions(user, library['id'], source['folder_id'])['read']:
                visible.append(source)
                if len(visible) == REPORT_LIMIT:
                    break
        jobs = app.state.content.latest_jobs([s['id'] for s in visible])
        return {'data': [app.state.content.serialize_source(user, s, job=jobs.get(s['id'])) for s in visible]}
