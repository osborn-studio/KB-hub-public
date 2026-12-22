"""Scoped legal-library import with exact byte/text deduplication, not legal advice."""
import base64
import hashlib
import os
from pathlib import Path
import re
import tempfile
import unicodedata
import io
import zipfile
from .content import parse_original
from .global_bot_tools import global_tool
from .store import ApiError, now

MAX_FILES = 10
MAX_FILE_BYTES = int(os.getenv('KNOWHUB_LEGAL_FILE_BYTES', str(8*1024*1024)))
MAX_BATCH_BYTES = int(os.getenv('KNOWHUB_LEGAL_BATCH_BYTES', str(16*1024*1024)))
MAX_EXPANDED_BYTES = 64*1024*1024
ALLOWED = {'.txt','.md','.pdf','.docx','.html','.htm'}

class LegalImport:
    def __init__(self, app, store):
        self.app,self.store=app,store
        store.execute('CREATE TABLE IF NOT EXISTS kh_legal_library(singleton INTEGER PRIMARY KEY CHECK(singleton=1),library_id TEXT NOT NULL)')
        store.execute('''CREATE TABLE IF NOT EXISTS kh_legal_imports(
            source_id TEXT PRIMARY KEY, library_id TEXT NOT NULL, raw_hash TEXT NOT NULL,
            text_hash TEXT, filename TEXT NOT NULL, created_at TEXT NOT NULL)''')
        store.execute('CREATE INDEX IF NOT EXISTS kh_legal_text_hash ON kh_legal_imports(library_id,text_hash)')
        store.execute('CREATE INDEX IF NOT EXISTS kh_versions_hash ON kh_versions(hash)')
        store.execute('CREATE INDEX IF NOT EXISTS kh_source_library_name ON kh_sources(library_id,name)')

    def library(self,user,required=True):
        row=self.store.one('SELECT l.* FROM kh_legal_library c JOIN libraries l ON l.id=c.library_id WHERE c.singleton=1 AND l.id NOT IN (SELECT library_id FROM library_tombstones)')
        if not row:
            if required:raise ApiError('LEGAL_LIBRARY_NOT_CONFIGURED','尚未配置法律资料库',409)
            return None
        self.store.authorize(user,row['id'],'read')
        return row

    def tools(self,tool):
        string={'type':'string'}
        files={'type':'array','minItems':1,'maxItems':MAX_FILES,'items':{'type':'object','properties':{k:string for k in ('filename','text_content','content_base64')},'required':['filename'],'additionalProperties':False}}
        return [
            tool('legal_list_files','列出法律资料库文件及处理状态',{}),
            tool('legal_search','只检索法律资料库，返回原文来源',{'query':string},['query']),
            tool('legal_read_file','读取法律资料库中的原文',{'source_id':string,'offset':{'type':'integer'},'limit':{'type':'integer'}},['source_id']),
            tool('legal_check_duplicates','导入预检查：对比文件 SHA-256、规范化全文和批内重复。不会创建资料。',{'files':files},['files']),
            tool('legal_import_files','批量导入法律资料，自动跳过完全重复文件。同名不同内容保留为独立资料，最多 10 文件、单个 8 MiB。generate_wiki=false 时只解析原文并建立检索，不调用摘要模型。',{'files':files,'generate_wiki':{'type':'boolean','default':True}},['files'],True),
        ]

    def prepare(self,args):
        files=args.get('files')
        if not isinstance(files,list) or not 1<=len(files)<=MAX_FILES:
            raise ApiError('INVALID_INPUT','每批请提交 1 至 10 个文件',422)
        prepared=[];total=0
        for item in files:
            if not isinstance(item,dict) or set(item)-{'filename','text_content','content_base64'} or not isinstance(item.get('filename'),str):
                raise ApiError('INVALID_INPUT','文件参数无效',422)
            filename=item['filename']
            if not filename or len(filename)>250 or re.search(r'[<>:"/\\|?*\x00-\x1f]',filename) or filename.endswith((' ','.')) or re.fullmatch(r'(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])',Path(filename).stem,re.I) or Path(filename).suffix.lower() not in ALLOWED:
                raise ApiError('INVALID_INPUT','仅支持合法文件名及 TXT、Markdown、PDF、DOCX、HTML 文件',422)
            if ('text_content' in item)==('content_base64' in item):
                raise ApiError('INVALID_INPUT','text_content 与 content_base64 必须二选一',422)
            try:
                value=item.get('text_content',item.get('content_base64'))
                if not isinstance(value,str) or len(value)>MAX_FILE_BYTES*2:raise ValueError()
                data=value.encode('utf8') if 'text_content' in item else base64.b64decode(value,validate=True)
            except (ValueError,TypeError) as exc:raise ApiError('INVALID_INPUT','文件编码无效',422) from exc
            total+=len(data)
            if not data or len(data)>MAX_FILE_BYTES or total>MAX_BATCH_BYTES:
                raise ApiError('FILE_TOO_LARGE','文件为空、超过单文件 8 MiB 或整批 16 MiB 限制',413)
            if Path(filename).suffix.lower()=='.docx':
                try:
                    with zipfile.ZipFile(io.BytesIO(data)) as archive:
                        entries=archive.infolist()
                        if len(entries)>2048 or sum(e.file_size for e in entries)>MAX_EXPANDED_BYTES:
                            raise ApiError('FILE_TOO_LARGE','DOCX 解压后内容超出限制',413)
                except zipfile.BadZipFile as exc:raise ApiError('INVALID_INPUT','DOCX 格式无效',422) from exc
            prepared.append({'filename':filename,'bytes':data,'raw_hash':hashlib.sha256(data).hexdigest()})
        # Extract before taking the database write lock; no originals are changed.
        for item in prepared:
            with tempfile.TemporaryDirectory(prefix='knowhub-legal-check-') as directory:
                path=Path(directory)/item['filename'];path.write_bytes(item['bytes'])
                try:blocks,warnings=parse_original(path,'legal-precheck',item['filename'])
                except Exception as exc:raise ApiError('FILE_PARSE_FAILED','文件内容无法解析，请检查格式后重试',422) from exc
            text='\n'.join(b['text'] for b in blocks)
            normalized=re.sub(r'\s+','',unicodedata.normalize('NFKC',text)).replace('\ufeff','').replace('\u200b','')
            item['text_hash']=hashlib.sha256(normalized.encode()).hexdigest() if normalized else None
            item['text_available']=bool(normalized)
        return prepared

    def match(self,user,library_id,item):
        content=self.app.state.content
        rows=self.store.all('''SELECT s.id,s.name,v.id AS version_id FROM kh_versions v JOIN kh_sources s ON s.id=v.source_id
            WHERE v.hash=? AND s.library_id=? AND s.deleted=0''',(item['raw_hash'],library_id))
        for row in rows:
            try:content.source(user,row['id'])
            except ApiError:continue
            return {'source_id':row['id'],'filename':row['name'],'reason':'identical_bytes','version_id':row['version_id']}
        if item['text_hash']:
            for row in self.store.all('''SELECT s.id,s.name FROM kh_legal_imports i JOIN kh_sources s ON s.id=i.source_id
                WHERE i.library_id=? AND i.text_hash=? AND s.deleted=0''',(library_id,item['text_hash'])):
                try:content.source(user,row['id'])
                except ApiError:continue
                return {'source_id':row['id'],'filename':row['name'],'reason':'identical_normalized_text'}
        return None

    def call(self,user,name,args):
        library=self.library(user);library_id=library['id'];content=self.app.state.content
        if name=='kh_legal_list_files':
            return {'library_id':library_id,'files':content.visible_sources(user,[library_id])}
        if name=='kh_legal_search':
            return global_tool(self.app.state.assistant,user,{},'search',{'library_id':library_id,**args})
        if name=='kh_legal_read_file':
            source=content.source(user,args.get('source_id'))
            if source['library_id']!=library_id:raise ApiError('FORBIDDEN','此接口仅可读取法律资料库',403)
            return global_tool(self.app.state.assistant,user,{},'read_file',args)
        if name not in ('kh_legal_check_duplicates','kh_legal_import_files'):raise ApiError('UNKNOWN_TOOL','工具不存在',422)
        write=name=='kh_legal_import_files'
        generate_wiki=args.get('generate_wiki',True)
        if not isinstance(generate_wiki,bool):raise ApiError('INVALID_INPUT','generate_wiki 必须为布尔值',422)
        self.store.authorize(user,library_id,'upload' if write else 'read')
        files=self.prepare(args);results=[];seen_raw={};seen_text={}
        for index,item in enumerate(files):
            with self.store.lock:
                if self.library(user)['id']!=library_id:raise ApiError('LEGAL_LIBRARY_CHANGED','法律资料库已调整，请重试',409)
                self.store.authorize(user,library_id,'upload' if write else 'read')
                match=self.match(user,library_id,item)
                batch_match=seen_raw.get(item['raw_hash']) or (seen_text.get(item['text_hash']) if item['text_hash'] else None)
                if not match and batch_match:match={'batch_index':batch_match['index'],'filename':batch_match['filename'],'reason':'duplicate_in_batch'}
                record={'index':index,'filename':item['filename'],'text_available':item['text_available']}
                if match:record.update(status='skipped_duplicate' if write else 'duplicate',match=match)
                else:
                    same_name=False
                    for existing in self.store.all('SELECT id FROM kh_sources WHERE library_id=? AND name=? AND deleted=0',(library_id,item['filename'])):
                        try:content.source(user,existing['id'])
                        except ApiError:continue
                        same_name=True;break
                    record.update(status='possible_revision' if same_name else 'new')
                    if write:
                        try:
                            source=content.upload(user,library_id,item['filename'],item['bytes'],generate_wiki=generate_wiki)
                            self.store.execute('INSERT OR REPLACE INTO kh_legal_imports VALUES(?,?,?,?,?,?)',(source['id'],library_id,item['raw_hash'],item['text_hash'],item['filename'],now()))
                            record.update(status='skipped_duplicate' if source.get('reused') else 'imported',source_id=source['id'],source_status=source.get('source_status'),possible_revision=same_name)
                        except ApiError as exc:
                            record.update(status='failed',error={'code':exc.code,'message':exc.message})
                if record['status']!='failed':
                    seen_raw[item['raw_hash']]=record
                    if item['text_hash']:seen_text[item['text_hash']]=record
                results.append(record)
        self.store.audit(user,'legal.import' if write else 'legal.duplicate_check','library',library_id,library['space'],{'files':len(files),'imported':sum(r['status']=='imported' for r in results)})
        return {'library_id':library_id,'library_name':library['name'],'results':results,'summary':{'total':len(results),'imported':sum(r['status']=='imported' for r in results),'duplicates':sum(r['status'] in ('duplicate','skipped_duplicate') for r in results),'failed':sum(r['status']=='failed' for r in results)},'comparison':'SHA-256 + NFKC normalized full text without whitespace; changed content is retained, not merged'}
