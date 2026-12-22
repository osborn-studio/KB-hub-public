"""Scoped bot reading and human-reviewed immutable file replacements.

MCP exposes proposal creation/status only. Confirmation is a same-origin browser
action, bound to the authenticated session, exact source/version/ACL and bytes.
This is a tool boundary, not a sandbox against an administrator with shell access.
"""
from __future__ import annotations

import base64
import difflib
import hashlib
import json
import os
from pathlib import Path
import secrets
import time

from fastapi import Request
from fastapi.responses import HTMLResponse, Response
from .content import json_body
from .identity import get_user
from .answer_access import answer_access
from .store import ApiError, now, uid

TEXT_SUFFIXES = {'.txt', '.md', '.csv', '.tsv', '.json', '.yaml', '.yml', '.xml', '.html', '.log'}


class BotFiles:
    def __init__(self, content):
        self.content, self.store = content, content.store
        self.review_key = secrets.token_bytes(32)
        self.ttl = int(os.getenv('KNOWHUB_BOT_PROPOSAL_TTL', '900'))
        self.max_bytes = int(os.getenv('KNOWHUB_BOT_MAX_BYTES', str(8 * 1024 * 1024)))
        if self.ttl <= 0 or self.max_bytes <= 0:
            raise ValueError('Bot proposal limits must be positive')
        self.store.execute('''CREATE TABLE IF NOT EXISTS kh_bot_proposals(
          id TEXT PRIMARY KEY,user_id TEXT NOT NULL,source_id TEXT NOT NULL,
          snapshot TEXT NOT NULL,filename TEXT NOT NULL,body BLOB,
          summary TEXT NOT NULL,diff TEXT NOT NULL,expires REAL NOT NULL,
          status TEXT NOT NULL,result TEXT,created_at TEXT NOT NULL)''')

    def snapshot(self, user, sid, action='edit'):
        source = self.content.source(user, sid, action)
        if not source['current_version'] or source['candidate_version']:
            raise ApiError('SOURCE_BUSY', '文件正在处理，请稍后重试', 409)
        version = self.store.one('SELECT * FROM kh_versions WHERE id=?', (source['current_version'],))
        identity = {k: source[k] for k in ('id', 'library_id', 'folder_id', 'current_version', 'updated_at', 'permissions')}
        identity['hash'] = version['hash']
        return source, version, json.dumps(identity, sort_keys=True)

    @answer_access
    def read(self, user, sid, version_id=None, offset=0, limit=16000):
        source = self.content.source(user, sid)
        vid = version_id or source['current_version']
        version = self.store.one('SELECT * FROM kh_versions WHERE id=? AND source_id=?', (vid, sid))
        if not version:
            raise ApiError('UNAVAILABLE')
        try:
            offset, limit = int(offset), int(limit)
        except (ValueError, TypeError):
            raise ApiError('INVALID_INPUT', '读取范围不正确', 422)
        if offset < 0 or not 1 <= limit <= 64000:
            raise ApiError('INVALID_INPUT', '读取范围不正确', 422)
        blocks = self.store.all('SELECT id,text,locator_json FROM kh_blocks WHERE version_id=? ORDER BY ordinal', (vid,))
        total, result, used = 0, [], 0
        for block in blocks:
            end = total + len(block['text'])
            if end > offset and used < limit:
                start = max(0, offset-total)
                text = block['text'][start:start+limit-used]
                result.append({'block_id': block['id'], 'text': text,
                    'locator': json.loads(block['locator_json']), 'excerpt_offset': start})
                used += len(text)
            total = end
        self.content._audit(user, 'bot.read', source, {'version_id': vid})
        return {'source_id': sid, 'version_id': vid, 'name': version['filename'],
                'sha256': version['hash'], 'blocks': result, 'total_characters': total,
                'next_offset': offset+used if offset+used < total else None,
                'original_url': f'/api/kh/sources/{sid}/original?version={vid}'}

    def propose(self, user, sid, value):
        with self.store.lock:
            self.store.execute("UPDATE kh_bot_proposals SET body=NULL,status='expired' WHERE status='pending' AND expires<?",(time.time(),))
            source, version, snapshot = self.snapshot(user, sid)
            if value.get('base_version') != version['id']:
                raise ApiError('VERSION_CONFLICT', '必须基于刚读取的当前版本提交', 409)
            filename = version['filename']
            if ('text_content' in value) == ('content_base64' in value):
                raise ApiError('INVALID_INPUT', '请提供文本内容或完整文件，二选一', 422)
            if 'text_content' in value:
                if Path(filename).suffix.lower() not in TEXT_SUFFIXES or not isinstance(value['text_content'], str):
                    raise ApiError('BINARY_REPLACEMENT_REQUIRED', '此格式需提交保持原格式的完整文件', 422)
                data = value['text_content'].encode('utf8')
            else:
                encoded = value['content_base64']
                if not isinstance(encoded, str) or len(encoded) > ((self.max_bytes+2)//3)*4:
                    raise ApiError('INVALID_SIZE', '文件超过 bot 更新大小限制', 413)
                try:
                    data = base64.b64decode(encoded, validate=True)
                except (ValueError, TypeError):
                    raise ApiError('INVALID_INPUT', '文件编码不正确', 422)
            if not data or len(data) > self.max_bytes:
                raise ApiError('INVALID_SIZE', '文件为空或超过 bot 更新大小限制', 413)
            summary = value.get('summary')
            if not isinstance(summary, str) or not summary.strip() or len(summary) > 2000:
                raise ApiError('INVALID_INPUT', '请说明修改目的（1–2000 字符）', 422)
            digest = hashlib.sha256(data).hexdigest()
            diff = f"原 SHA256: {version['hash']}\n新 SHA256: {digest}\n字节: {version['size']} → {len(data)}"
            if 'text_content' in value:
                old = (self.store.root/version['blob']).read_bytes()
                try:
                    before = old.decode('utf-8-sig')
                except UnicodeError:
                    before = '[原件不是 UTF-8，请下载核对；新版本将使用 UTF-8]'
                diff += '\n' + '\n'.join(difflib.unified_diff(before.splitlines(),value['text_content'].splitlines(),
                    fromfile='原版本',tofile='拟发布版本',lineterm=''))
            pid = uid('bp')
            self.store.execute('INSERT INTO kh_bot_proposals VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
                (pid,user['id'],sid,snapshot,filename,data,summary,diff,time.time()+self.ttl,'pending',None,now()))
            self.content._audit(user, 'bot.propose_update', source, {'proposal_id':pid,'base_version':version['id'],'new_hash':digest})
            return {'proposal_id':pid,'status':'pending','source_id':sid,'base_version':version['id'],
                    'approval_url':f'/bot-workbench?proposal={pid}', 'summary':summary,'diff':diff,
                    'requires_human_approval':True}

    def proposal(self, user, pid):
        row = self.store.one('SELECT * FROM kh_bot_proposals WHERE id=? AND user_id=?', (pid,user['id']))
        if not row:
            raise ApiError('UNAVAILABLE')
        self.content.source(user, row['source_id'])
        # Recover a crash after upload's transaction but before proposal status.
        if row['status'] == 'pending':
            completed = self.store.one('SELECT * FROM kh_idempotency WHERE user_id=? AND key=?',
                                       (user['id'],'bot-proposal:'+pid))
            if completed:
                row['status']='submitted'
                row['result']=json.dumps({'source_id':completed['source_id'],'candidate_version':completed['version_id']})
                self.store.execute("UPDATE kh_bot_proposals SET status='submitted',result=?,body=NULL WHERE id=?",(row['result'],pid))
        return row

    def view(self, user, pid):
        row = self.proposal(user,pid)
        source = self.content.source(user,row['source_id'])
        result = json.loads(row['result']) if row['result'] else None
        return {**{k:row[k] for k in ('id','source_id','filename','summary','diff','expires','status')},
                'result':result,'published':bool(result and result['candidate_version']==source['current_version']),
                'current_version':source['current_version'],'candidate_version':source['candidate_version']}

    def decide(self, user, pid, approve):
        # ContentService.upload owns its transaction. Keep the shared reentrant
        # lock across snapshot check/upload/status, but do not nest BEGINs.
        with self.store.lock:
            row = self.proposal(user,pid)
            if row['status'] != 'pending':
                return self.view(user,pid)
            if time.time() > row['expires']:
                raise ApiError('PROPOSAL_EXPIRED', '授权已过期，请重新生成草稿', 409)
            source, version, snapshot = self.snapshot(user,row['source_id'])
            if snapshot != row['snapshot']:
                raise ApiError('VERSION_CONFLICT', '文件位置、版本或权限已变化，请重新生成草稿', 409)
            if approve:
                result = self.content.upload(user,source['library_id'],row['filename'],row['body'],
                    folder_id=source['folder_id'],replaces_id=source['id'],key='bot-proposal:'+pid)
                payload = json.dumps({'source_id':source['id'],'candidate_version':result['candidate_version']})
                status = 'submitted'
            else:
                payload, status = None, 'rejected'
            self.store.execute('UPDATE kh_bot_proposals SET status=?,result=?,body=NULL WHERE id=?',(status,payload,pid))
            self.content._audit(user,'bot.'+status,source,{'proposal_id':pid})
            return self.view(user,pid)


def register(app, content):
    service = BotFiles(content)
    app.state.bot_files = service

    @app.get('/api/kh/bot/files')
    async def find(request:Request,q:str='',library_id:str|None=None,offset:int=0,limit:int=50):
        user = get_user(request)
        if offset < 0 or not 1 <= limit <= 200 or len(q) > 1000:
            raise ApiError('INVALID_INPUT','检索参数不正确',422)
        from .file_navigation import FileNavigator
        # Reuse product path metadata, including every ancestor folder.
        navigator = FileNavigator(content,None)
        terms = q.casefold().split()
        matches = []
        for source in content.visible_source_rows(user,library_ids=[library_id] if library_id else None):
            metadata = navigator.metadata(source)
            haystack = metadata['display_path'].casefold()
            if terms and not all(term in haystack for term in terms):
                continue
            matches.append({'source_id':source['id'],'name':source['name'],
                'library_id':source['library_id'],'folder_id':source['folder_id'],
                'version_id':source['current_version'],'updating':bool(source['candidate_version']),**metadata})
        return {'data':{'files':matches[offset:offset+limit],'total':len(matches),
                        'next_offset':offset+limit if offset+limit < len(matches) else None}}

    @app.get('/api/kh/bot/sources/{sid}/read')
    async def read(sid:str,request:Request,version_id:str|None=None,offset:int=0,limit:int=16000):
        return {'data':service.read(get_user(request),sid,version_id,offset,limit)}

    @app.post('/api/kh/bot/sources/{sid}/proposals')
    async def propose(sid:str,request:Request):
        return {'data':service.propose(get_user(request),sid,await json_body(request))}

    @app.get('/api/kh/bot/proposals/{pid}')
    async def status(pid:str,request:Request):
        return {'data':service.view(get_user(request),pid)}

    @app.get('/api/kh/bot/proposals/{pid}/file')
    async def proposed_file(pid:str,request:Request):
        row = service.proposal(get_user(request),pid)
        if row['status'] != 'pending' or time.time() > row['expires']:
            raise ApiError('PROPOSAL_EXPIRED','草稿已失效',409)
        from urllib.parse import quote
        return Response(row['body'],media_type='application/octet-stream',headers={
            'Content-Disposition':"attachment; filename*=UTF-8''"+quote(row['filename'])})

    @app.get('/bot-workbench')
    async def workbench(request:Request):
        # Authentication remains the existing KnowHub session; no second bot
        # account, desktop ticket or hidden global library scope is introduced.
        get_user(request)
        token = secrets.token_urlsafe(32)
        session = request.cookies.get('kh_session','')
        page = (Path(__file__).with_name('bot_workbench.html')).read_text('utf8').replace('__CSRF__',token)
        response = HTMLResponse(page,headers={'Cache-Control':'no-store',
            'Content-Security-Policy':"default-src 'self'; script-src 'nonce-"+token+"'; style-src 'unsafe-inline'; frame-ancestors 'none'"})
        # Signed with a process-local review key; after restart reopen the page.
        # One login's challenge cannot authorize another login's request.
        import hmac
        signature = hmac.new(service.review_key,(session+token).encode(),hashlib.sha256).hexdigest()
        response.set_cookie('kh_bot_review',token+'.'+signature,httponly=True,samesite='strict',
                            secure=request.url.scheme=='https',max_age=service.ttl,path='/api/kh/bot')
        return response

    @app.post('/api/kh/bot/proposals/{pid}/decision')
    async def decision(pid:str,request:Request):
        import hmac
        user = get_user(request)
        origin = request.headers.get('origin')
        if origin != str(request.base_url).rstrip('/'):
            raise ApiError('HUMAN_REVIEW_REQUIRED','请在知识库授权页面确认',403)
        token = request.headers.get('x-kh-review','')
        signature = hmac.new(service.review_key,(request.cookies.get('kh_session','')+token).encode(),hashlib.sha256).hexdigest()
        expected = token+'.'+signature
        if not token or not hmac.compare_digest(expected,request.cookies.get('kh_bot_review','')):
            raise ApiError('HUMAN_REVIEW_REQUIRED','授权页面已过期，请重新打开',403)
        value = await json_body(request)
        if not isinstance(value.get('approve'),bool):
            raise ApiError('INVALID_INPUT','请选择批准或拒绝',422)
        return {'data':service.decide(user,pid,value['approve'])}
