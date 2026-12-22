"""Personal web originals; atomic source/version/block/message publication."""
from __future__ import annotations
import asyncio
import hashlib
import json
import re
import base64
import binascii
import os
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit
from .store import ApiError, now, uid
from .content import STAGES, packed
from sirchmunk.wiki.extraction import split_blocks


def canonical_url(url):
    try:
        p = urlsplit(url)
        if p.scheme not in ('http', 'https') or not p.hostname or p.username or p.password:
            raise ValueError()
        if p.port not in (None, 80 if p.scheme == 'http' else 443):
            raise ValueError()
        host = p.hostname.encode('idna').decode().lower()
        if ':' in host:
            host = '[' + host + ']'
        # Preserve query order, escapes, path case, and routing fragments: these
        # can be meaningful to the publisher. Do not merge distinct resources.
        fragment = p.fragment if p.fragment.startswith(('/', '!')) else ''
        return urlunsplit((p.scheme.lower(), host, p.path or '/', p.query, fragment))
    except (ValueError, UnicodeError):
        raise ApiError('WEB_URL_INVALID', '网页链接格式或端口不支持', 422)


def page_blocks(page):
    return [{'text': b['text'], 'ordinal': i, 'start': b['start'], 'end': b['end']}
            for i, b in enumerate(split_blocks(page['text'], 'web'))]


def pdf_payload(page):
    maximum=max(1024,min(20971520,int(os.getenv('KNOWHUB_WEB_PDF_MAX_BYTES','10485760'))))
    encoded=page.get('pdf_base64')
    try:
        if not isinstance(encoded,str) or len(encoded)>4*((maximum+2)//3):
            raise ValueError()
        data=base64.b64decode(encoded,validate=True)
        if len(data)>maximum or not data.startswith(b'%PDF-') or b'%%EOF' not in data[-1024:]:
            raise ValueError()
        if not re.fullmatch(r'[a-f0-9]{64}',str(page.get('snapshot_hash',''))):
            raise ValueError()
        return data
    except (ValueError,binascii.Error):
        raise ApiError('WEB_PDF_INVALID','网页 PDF 快照无效或超过大小限制，未归档此页',502)


class WebSourceService:
    def __init__(self, store, content):
        self.store, self.content = store, content
        with store.lock:
            store.db.executescript('''
            CREATE TABLE IF NOT EXISTS kh_web_libraries(owner_id TEXT PRIMARY KEY,library_id TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS kh_web_sources(library_id TEXT NOT NULL,canonical_url TEXT NOT NULL,
              source_id TEXT NOT NULL,PRIMARY KEY(library_id,canonical_url));
            CREATE TABLE IF NOT EXISTS kh_web_versions(version_id TEXT PRIMARY KEY,metadata_json TEXT NOT NULL,raw_blob TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS kh_web_runs(message_id TEXT PRIMARY KEY REFERENCES kh_messages(id),details_json TEXT NOT NULL);
            ''')

    def metadata(self, version_id):
        row = self.store.one('SELECT metadata_json FROM kh_web_versions WHERE version_id=?', (version_id,))
        return json.loads(row['metadata_json']) if row else None

    def check(self, user, stop):
        if stop.is_set():
            raise asyncio.CancelledError()
        current = self.store.current_user(user)
        if not current['active']:
            raise ApiError('SOURCE_UNAVAILABLE', '账号已停用，保存已停止', 403)
        return current

    def library(self, user, db):
        row = self.store.one('''SELECT l.* FROM kh_web_libraries w JOIN libraries l ON l.id=w.library_id
          WHERE w.owner_id=? AND l.owner_id=? AND l.space='personal'
          AND NOT EXISTS(SELECT 1 FROM library_tombstones t WHERE t.library_id=l.id)''', (user['id'],user['id']))
        if row:
            self.store.authorize(user, row['id'], 'upload')
            return row['id']
        lid = uid('lib')
        db.execute('INSERT INTO libraries VALUES(?,?,?,?,?,?,?,?)', (lid, '联网资料库', '对话中实际引用的网页原文', 'personal', user['id'], 0, now(), now()))
        db.execute('INSERT OR REPLACE INTO kh_web_libraries VALUES(?,?)', (user['id'], lid))
        return lid

    def save_page(self, user, library_id, page, db, files):
        url = canonical_url(page['url'])
        text = page['text']
        pdf = pdf_payload(page)
        digest = hashlib.sha256(pdf).hexdigest()
        body_hash = hashlib.sha256(text.encode('utf-8')).hexdigest()
        snapshot_hash = hashlib.sha256((page['snapshot_hash']+body_hash).encode()).hexdigest()
        previous = self.store.one('''SELECT s.* FROM kh_web_sources w JOIN kh_sources s ON s.id=w.source_id
          WHERE w.library_id=? AND w.canonical_url=? AND s.deleted=0 AND s.library_id=?''', (library_id,url,library_id))
        if previous and previous['candidate_version']:
            raise ApiError('WEB_SOURCE_BUSY', '网页来源正在更新，请稍后重试', 409)
        version = self.store.one('SELECT * FROM kh_versions WHERE id=?', (previous['current_version'],)) if previous else None
        previous_meta = self.metadata(version['id']) if version else None
        if (version and version['filename'].lower().endswith('.pdf') and version['status']=='current'
                and previous_meta and previous_meta.get('snapshot_hash')==snapshot_hash):
            rows = self.store.all('SELECT * FROM kh_blocks WHERE version_id=? ORDER BY ordinal', (version['id'],))
            return previous, version['id'], rows, 'reused'
        sid, vid, pid = previous['id'] if previous else uid('s'), uid('v'), previous['page_id'] if previous else uid('p')
        title = re.sub(r'[\\/:*?"<>|\x00-\x1f]', '_', page['title']).strip()[:180] or '网页原文'
        filename = title + '.pdf'
        blob, raw_blob = f'originals/{vid}.pdf', f'originals/{vid}.html'
        for relative, value in ((blob,pdf),(raw_blob,page.get('raw_html','').encode('utf-8')),
                                (f'originals/{vid}.txt',text.encode('utf-8'))):
            path = self.store.root / relative
            temp = path.with_suffix(path.suffix+'.tmp')
            files.extend([temp,path])
            temp.write_bytes(value)
            temp.replace(path)
        timestamp = now()
        ordinal = (self.store.one('SELECT MAX(ordinal) n FROM kh_versions WHERE source_id=?',(sid,))['n'] or 0)+1
        if not previous:
            db.execute('''INSERT INTO kh_sources(id,library_id,name,mime,size,owner_id,current_version,page_id,created_at,updated_at)
              VALUES(?,?,?,?,?,?,?,?,?,?)''',(sid,library_id,filename,'application/pdf',len(pdf),user['id'],vid,pid,timestamp,timestamp))
            if not self.content.raw:
                db.execute('''INSERT INTO kh_pages(id,library_id,source_id,kind,title,author_id,created_at,updated_at)
                  VALUES(?,?,?,?,?,?,?,?)''',(pid,library_id,sid,'file',title,user['id'],timestamp,timestamp))
        else:
            self.content.source(user, sid, 'edit')
            db.execute("UPDATE kh_versions SET status='historical' WHERE source_id=? AND status='current'",(sid,))
            db.execute('UPDATE kh_sources SET current_version=?,candidate_version=NULL,name=?,mime=?,size=?,updated_at=? WHERE id=?', (vid,filename,'application/pdf',len(pdf),timestamp,sid))
        db.execute('''INSERT INTO kh_versions(id,source_id,ordinal,hash,blob,filename,size,status,created_at)
          VALUES(?,?,?,?,?,?,?,?,?)''',(vid,sid,ordinal,digest,blob,filename,len(pdf),'current',timestamp))
        metadata = {k:page.get(k) for k in ('url','final_url','title','fetched_at','published_at','extractor_version','truncated')}
        metadata.update(body_hash=body_hash, raw_hash=hashlib.sha256(page.get('raw_html','').encode()).hexdigest(),
                        kind='web',archive_format='pdf',snapshot_hash=snapshot_hash,pdf_sha256=digest,pdf_render=page.get('pdf_render',{}))
        db.execute('INSERT INTO kh_web_versions VALUES(?,?,?)',(vid,packed(metadata),raw_blob))
        for b in page_blocks(page):
            locator = {'type':'web','paragraph':b['ordinal']+1,'start':b['start'],'end':b['end'],'version_id':vid,'url':page['url']}
            db.execute('INSERT INTO kh_blocks VALUES(?,?,?,?,?,?)',(uid('wb'),sid,vid,b['text'],packed(locator),b['ordinal']))
        db.execute('INSERT OR REPLACE INTO kh_web_sources VALUES(?,?,?)',(library_id,url,sid))
        stages = [{'name':s,'status':'success' if i<2 else 'queued','error':None} for i,s in enumerate(STAGES)]
        db.execute('INSERT INTO kh_jobs VALUES(?,?,?,?,?,?,?,?,?)',(uid('job'),sid,vid,user['id'],'queued',packed(stages),None,timestamp,timestamp))
        self.store.audit(user,'web.saved','source',sid,'personal',{'version_id':vid,'url':url})
        source = self.store.one('SELECT * FROM kh_sources WHERE id=?',(sid,))
        self.content.publish(db,sid,vid)
        return source,vid,self.store.all('SELECT * FROM kh_blocks WHERE version_id=? ORDER BY ordinal',(vid,)),'updated' if previous else 'saved'

    def commit(self, user, message_id, answer, status, citations, pages, details, stop, valid):
        files=[]
        try:
            with self.store.tx() as db:
                user=self.check(user,stop)
                local=[c for c in citations if 'web_page' not in c]
                if not valid(user,[{'source_id':c['source_id'],'version_id':c['version_id']} for c in local],current=True):
                    raise ApiError('SOURCE_UNAVAILABLE','资料或权限已变化',403)
                selected=list(dict.fromkeys(c['web_page'] for c in citations if 'web_page' in c))
                mapped={}
                lid=self.library(user,db) if selected else None
                for key in selected:
                    mapped[key]=self.save_page(user,lid,pages[key],db,files)
                result=[]
                for c in citations:
                    if 'web_page' not in c:
                        result.append(c)
                        continue
                    source,vid,blocks,action=mapped[c['web_page']]
                    b=blocks[c['web_ordinal']]
                    result.append({'source_id':source['id'],'version_id':vid,'block_id':b['id'],'library_id':lid,
                                   'name':source['name'],'excerpt':b['text'],'locator':json.loads(b['locator_json']),
                                   'citation_number':c['citation_number'],'web':self.metadata(vid)})
                details['cited_count']=len(selected)
                details['saved_count']=sum(v[3] in ('saved','updated') for v in mapped.values())
                details['reused_count']=sum(v[3]=='reused' for v in mapped.values())
                details['stage']='completed'
                details['library_id']=lid
                for item in details['items']:
                    if item['id'] in mapped:
                        source,vid,_,action=mapped[item['id']]
                        item.update(status=action,source_id=source['id'],version_id=vid,reason='回答已引用；已归档个人知识库' if action!='reused' else '回答已引用；正文未变化，复用已有版本')
                    elif item['status']=='read':
                        item.update(status='not_cited',reason='未被本轮回答引用，不入库')
                deps=list({(c['source_id'],c['version_id']):{'source_id':c['source_id'],'version_id':c['version_id']} for c in result}.values())
                db.execute('UPDATE kh_messages SET content=?,status=?,citations_json=?,deps_json=? WHERE id=?',
                           (answer,status,packed(result),packed(deps),message_id))
                db.execute('INSERT OR REPLACE INTO kh_web_runs VALUES(?,?)',(message_id,packed(details)))
                self.check(user,stop)
            return result,deps
        except BaseException:
            for path in files:
                path.unlink(missing_ok=True)
            raise
