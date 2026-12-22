#!/usr/bin/env python3
"""KnowHub MCP server (stdio, newline-delimited JSON-RPC 2.0).

Exposes scoped discovery, original reading, continued QA and update proposals.
Human approval stays in KnowHub's browser review page, never in an MCP tool.

Credentials are read from KNOWHUB_ACCOUNT_FILE (JSON {"username","password"}),
never printed and never embedded in this file.
"""
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
import http.cookiejar

BASE = os.environ.get('KNOWHUB_BASE_URL', 'http://127.0.0.1:18640').rstrip('/')
ACCOUNT_FILE = os.environ.get(
    'KNOWHUB_ACCOUNT_FILE',
    r'E:\FDE项目\投研项目\knowhub-aihot\runtime-v2\local-admin.json')
TIMEOUT = int(os.environ.get('KNOWHUB_TIMEOUT', '300'))


def _sse(response):
    """Parse a text/event-stream body into (event_name, data) pairs."""
    ev, data = None, []
    for raw in response:
        line = raw.decode('utf-8', 'replace').rstrip('\r\n')
        if line == '':
            if ev is not None:
                yield ev, '\n'.join(data)
                ev, data = None, []
            continue
        if line.startswith(':'):
            continue
        if ':' in line:
            field, _, value = line.partition(':')
            value = value.lstrip(' ')
        else:
            field, value = line, ''
        if field == 'event':
            ev = value
        elif field == 'data':
            data.append(value)
    if ev is not None:
        yield ev, '\n'.join(data)


class KnowHub:
    def __init__(self):
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(
            urllib.request.HTTPCookieProcessor(self.jar))
        self.login()

    def _open(self, method, path, body=None, headers=None):
        data = None
        hdrs = {'Accept': 'application/json'}
        if headers:
            hdrs.update(headers)
        if body is not None:
            data = json.dumps(body, ensure_ascii=False).encode('utf-8')
            hdrs['Content-Type'] = 'application/json'
        req = urllib.request.Request(BASE + path, data=data, headers=hdrs,
                                     method=method)
        return self.opener.open(req, timeout=TIMEOUT)

    def _json(self, method, path, body=None):
        for attempt in (1, 2):
            try:
                r = self._open(method, path, body)
            except urllib.error.HTTPError as e:
                if e.code == 401 and attempt == 1:
                    self.login()
                    continue
                return {'error': e.code,
                        'detail': e.read().decode('utf-8', 'replace')[:500]}
            raw = r.read().decode('utf-8')
            try:
                return json.loads(raw)
            except Exception:
                return {'error': 'BAD_JSON', 'detail': raw[:500]}
        return {'error': 'AUTH'}

    def login(self):
        with open(ACCOUNT_FILE, 'r', encoding='utf-8') as f:
            acc = json.load(f)
        r = self._open('POST', '/api/kh/login',
                       {'username': acc['username'],
                        'password': acc['password']})
        r.read()

    def list_libraries(self):
        data = self._json('GET', '/api/kh/libraries')
        if isinstance(data, dict) and data.get('data') is not None:
            return [{'id': l['id'], 'name': l['name'],
                     'description': l.get('description', ''),
                     'space': l.get('space', '')} for l in data['data']]
        return data

    def search(self, query, library_id=''):
        libs = [{'id': library_id}] if library_id else self.list_libraries()
        out = []
        for lib in libs:
            lid = lib['id'] if isinstance(lib, dict) else lib
            path = ('/api/kh/search?library_id=' + urllib.parse.quote(lid)
                    + '&q=' + urllib.parse.quote(query or ''))
            r = self._json('GET', path)
            for it in (r.get('data') or []):
                it['library_id'] = lid
                out.append(it)
        return out

    def ask(self, question, library_ids=None, enable_web_search=None,
            source_ids=None, folder_ids=None, conversation_id=None):
        if conversation_id:
            conv = self._json('GET', '/api/kh/conversations/' + urllib.parse.quote(conversation_id, safe=''))
            if not isinstance(conv,dict) or not conv.get('data'):
                return {'error':conv}
            scope = conv['data']
            if enable_web_search is None:
                enable_web_search=scope.get('enable_web_search',False)
            for key, wanted in [('library_ids',library_ids),('source_ids',source_ids),('folder_ids',folder_ids)]:
                if wanted is not None and set(wanted) != set(scope.get(key,[])):
                    return {'error':'SCOPE_CONFLICT','detail':'继续会话须保持原范围；更改范围请创建新会话'}
            cid = conversation_id
        else:
            if source_ids and not library_ids:
                library_ids=[]
                for sid in source_ids:
                    detail=self._json('GET','/api/kh/sources/'+urllib.parse.quote(sid,safe=''))
                    if not detail.get('data'):return {'error':detail}
                    library_ids.append(detail['data']['library_id'])
                library_ids=list(dict.fromkeys(library_ids))
            conv = None
        if not conversation_id and not library_ids:
            libraries = self.list_libraries()
            if isinstance(libraries, dict):  # error payload
                return {'error': libraries}
            library_ids = [l['id'] for l in libraries]
        if not conversation_id:
            conv = self._json('POST', '/api/kh/conversations', {
                'library_ids': library_ids, 'source_ids': source_ids or [], 'folder_ids': folder_ids or [],
                'enable_web_search': bool(enable_web_search)})
            if not isinstance(conv, dict) or not conv.get('data'):
                return {'error': conv}
            cid = conv['data']['id']
        r = self._open('POST', '/api/kh/conversations/%s/messages' % cid,
                       {'content': question,
                        'enable_web_search': bool(enable_web_search)})
        text, citations, status, err = [], [], 'failed', None
        for ev, data in _sse(r):
            try:
                obj = json.loads(data)
            except Exception:
                obj = {}
            if ev == 'delta':
                text.append(obj.get('text', ''))
            elif ev == 'citations':
                citations = obj.get('citations', [])
            elif ev == 'done':
                status = obj.get('status', status)
            elif ev == 'error':
                err = obj
                status = 'error'
        answer = ''.join(text)
        if not answer and err:
            answer = err.get('message', '')
        return {'answer': answer, 'status': status, 'conversation_id':cid,
                'citations': citations, 'error': err}


TOOLS = [
    {
        'name': 'list_libraries',
        'description': '列出当前账号可读的所有知识库（id、名称、简介、空间）。',
        'inputSchema': {'type': 'object', 'properties': {}},
    },
    {
        'name': 'search',
        'description': '在知识库中按关键词检索资料片段，返回来源标题、片段与定位。'
                       '不填 library_id 时检索全部知识库。',
        'inputSchema': {
            'type': 'object',
            'properties': {
                'query': {'type': 'string', 'description': '检索关键词'},
                'library_id': {'type': 'string',
                               'description': '可选，指定知识库 id'},
            },
            'required': ['query'],
        },
    },
    {
        'name': 'ask',
        'description': '基于知识库资料做检索增强问答（RAG），返回带引用出处的回答。'
                       '不填 library_ids 时在全部知识库中检索。',
        'inputSchema': {
            'type': 'object',
            'properties': {
                'question': {'type': 'string', 'description': '要回答的问题'},
                'library_ids': {'type': 'array',
                                'items': {'type': 'string'},
                                'description': '可选，限定检索的知识库 id 列表'},
                'enable_web_search': {'type': 'boolean',
                                      'description': '可选，是否开启联网搜索'},
            },
            'required': ['question'],
        },
    },
]

# Existing tool names remain compatible. New write tools can only prepare a
# proposal; a model-supplied boolean is never treated as human authorization.
TOOLS[2]['inputSchema']['properties'].update({
    'source_ids':{'type':'array','items':{'type':'string'},'description':'指定原文件；绕过等待 Wiki'},
    'folder_ids':{'type':'array','items':{'type':'string'},'description':'限定文件夹（需同时指定所属库）'},
    'conversation_id':{'type':'string','description':'继续已有知识库会话，保留上下文和原授权范围'},
})
TOOLS[2]['description'] += '返回 conversation_id 供追问；DSH 历史不会自动传入。'
TOOLS.extend([
 {'name':'find_files','description':'按知识库名、完整祖先目录和文件名找原文件，返回 source_id 和版本；正文检索请用 search/ask。',
  'inputSchema':{'type':'object','properties':{'query':{'type':'string'},'library_id':{'type':'string'},'offset':{'type':'integer'},'limit':{'type':'integer'}}}},
 {'name':'read_file','description':'读取有权限的原文件正文和定位，返回当前 version_id、SHA256；支持分页，不把抽取正文当原始二进制。',
  'inputSchema':{'type':'object','properties':{'source_id':{'type':'string'},'version_id':{'type':'string'},'offset':{'type':'integer'},'limit':{'type':'integer'}},'required':['source_id']}},
 {'name':'propose_file_update','description':'生成文件修改草稿及差异，保持原格式。必须用 read_file 的 base_version。text_content 仅用于文本格式；Office/PDF 等传完整文件的 content_base64。用户打开 approval_url 批准后才会提交新版本，本工具不能批准。',
  'inputSchema':{'type':'object','properties':{'source_id':{'type':'string'},'base_version':{'type':'string'},'summary':{'type':'string'},'text_content':{'type':'string'},'content_base64':{'type':'string'}},'required':['source_id','base_version','summary']}},
 {'name':'update_status','description':'查询用户是否批准以及提交的候选版本；submitted 仍需等文件解析成功。',
  'inputSchema':{'type':'object','properties':{'proposal_id':{'type':'string'}},'required':['proposal_id']}},
])
for tool in TOOLS:
    tool['annotations']={'readOnlyHint':tool['name'] not in ('propose_file_update','ask'),
                         'destructiveHint':False,'openWorldHint':tool['name']=='ask'}

_CLIENT = None


def _client():
    global _CLIENT
    if _CLIENT is None:
        _CLIENT = KnowHub()
    return _CLIENT


def call_tool(name, args):
    kh = _client()
    if name == 'list_libraries':
        return kh.list_libraries()
    if name == 'search':
        return kh.search(args.get('query', ''), args.get('library_id', ''))
    if name == 'ask':
        return kh.ask(args.get('question', ''),
                      args.get('library_ids'),args.get('enable_web_search'),
                      args.get('source_ids'),args.get('folder_ids'),args.get('conversation_id'))
    if name == 'find_files':
        params={k:args[k] for k in ('library_id','offset','limit') if k in args}
        params['q']=args.get('query','')
        return kh._json('GET','/api/kh/bot/files?'+urllib.parse.urlencode(params))
    if name == 'read_file':
        params={k:args[k] for k in ('version_id','offset','limit') if k in args}
        return kh._json('GET','/api/kh/bot/sources/'+urllib.parse.quote(args['source_id'],safe='')+'/read?'+urllib.parse.urlencode(params))
    if name == 'propose_file_update':
        result=kh._json('POST','/api/kh/bot/sources/'+urllib.parse.quote(args['source_id'],safe='')+'/proposals',
                        {k:args[k] for k in ('base_version','summary','text_content','content_base64') if k in args})
        if isinstance(result.get('data'),dict) and result['data'].get('approval_url','').startswith('/'):
            result['data']['approval_url']=BASE+result['data']['approval_url']
        return result
    if name == 'update_status':
        return kh._json('GET','/api/kh/bot/proposals/'+urllib.parse.quote(args['proposal_id'],safe=''))
    raise ValueError('unknown tool: ' + name)


def main():
    for raw in sys.stdin.buffer:
        try:
            line = raw.decode('utf-8').strip()
        except Exception:
            continue
        if not line:
            continue
        try:
            req = json.loads(line)
        except Exception:
            continue
        rpc_id = req.get('id')
        method = req.get('method')
        if method == 'initialize':
            resp = {'jsonrpc': '2.0', 'id': rpc_id, 'result': {
                'protocolVersion': '2024-11-05',
                'capabilities': {'tools': {}},
                'serverInfo': {'name': 'knowhub', 'version': '0.1.0'}}}
        elif method == 'ping':
            resp = {'jsonrpc': '2.0', 'id': rpc_id, 'result': {}}
        elif method == 'tools/list':
            resp = {'jsonrpc': '2.0', 'id': rpc_id, 'result': {'tools': TOOLS}}
        elif method == 'tools/call':
            try:
                res = call_tool(req['params']['name'],
                                req['params'].get('arguments') or {})
                text = json.dumps(res, ensure_ascii=False)
                resp = {'jsonrpc': '2.0', 'id': rpc_id,
                        'result': {'content': [{'type': 'text', 'text': text}]}}
            except Exception as exc:
                resp = {'jsonrpc': '2.0', 'id': rpc_id,
                        'result': {'isError': True, 'content': [
                            {'type': 'text',
                             'text': json.dumps({'error': str(exc)})}]}}
        elif rpc_id is None:
            continue  # notifications (e.g. notifications/initialized)
        else:
            resp = {'jsonrpc': '2.0', 'id': rpc_id,
                    'error': {'code': -32601, 'message': 'Method not found'}}
        sys.stdout.write(json.dumps(resp, ensure_ascii=True) + '\n')
        sys.stdout.flush()


if __name__ == '__main__':
    main()
