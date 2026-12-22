"""本机受控操作。没有外发地址，也不接收前端传入的身份或系统命令。"""
import asyncio
import hashlib
import os
import re
from fastapi import Request
from sirchmunk.knowhub.identity import get_user
from sirchmunk.knowhub.store import ApiError
from .pipeline import Workflow, LocalRoom
from .snapshot import fingerprint


def libraries(store, user):
    """本机演练限本人创建且可写入的个人库。"""
    if os.getenv('KH_LOCAL_REHEARSAL')!='1':
        return []
    result=[]
    for row in store.all("SELECT id,name FROM libraries WHERE space='personal' AND owner_id=? ORDER BY name",(user['id'],)):
        try:
            store.authorize(user,row['id'],'upload')
            result.append(row)
        except ApiError:
            continue
    return result


def owner(store,user,lid):
    """只允许个人操作自己的库。"""
    if lid not in {lib['id'] for lib in libraries(store,user)}:
        raise ApiError('DENIED','请选择自己的个人资料库',403)


def reindex(app,user,lid):
    """本机注册的维护动作只操作当前用户的索引。"""
    owner(app.state.store,user,lid)
    adapter=app.state.chat.search_adapter
    scope=dict(library_ids=[lid])
    sources=adapter.sources(user,scope)
    snap=adapter.snapshot(user,sources)
    if snap.blocks:
        db=snap.open()
        try:
            if db.db.execute('PRAGMA quick_check').fetchone()[0]!='ok':
                raise ApiError('CHECK_FAILED','索引不可用',409)
        finally:
            db.close()
    if sources!=adapter.sources(user,scope):
        raise ApiError('STALE','资料已更新，请刷新',409)
    return dict(status='indexed' if snap.blocks else 'empty',generation=snap.generation,count=len(sources))


async def inputs(form):
    """校验大小和哈希后捕捉本机附件。HTML 当作静态页面处理。"""
    items={}
    size=0
    for i,file in enumerate(form.getlist('files')):
        if not getattr(file,'filename',None):
            raise ApiError('INVALID_INPUT','请提供附件',422)
        data=await file.read(16*1024*1024+1)
        size+=len(data)
        if not data or size>16*1024*1024:
            raise ApiError('INVALID_SIZE','请上传非空附件，总大小不超过 16 MB',422)
        key=fingerprint([i,file.filename,hashlib.sha256(data).hexdigest()])
        items[key]=(file.filename,data)
    if not items:
        raise ApiError('INVALID_INPUT','请选择本机文件',422)
    return items


def register(app):
    """只向通过本机启动器运行的工作台开放。"""
    if os.getenv('KH_LOCAL_REHEARSAL')!='1':
        return

    @app.post('/api/kh/evolution/reindex')
    def rebuild(request:Request,body:dict):
        return {'data':reindex(app,get_user(request),body.get('library'))}

    @app.post('/api/kh/evolution/{task}/resume')
    async def resume(request:Request,task:str):
        """只允许从本人已持久化的本机输入继续，不重放发送结果未知的任务。"""
        user=get_user(request)
        row=app.state.store.one("""SELECT state,conversation_id,intent,checkpoint FROM kh_task_runs
            WHERE id=? AND owner_id=? AND app_id=?""",(task,user['id'],'rehearsal-'+user['id']))
        if not row:
            raise ApiError('UNAVAILABLE','任务不可用',404)
        progress=row['checkpoint']
        if row['state'] not in ('retry_scheduled','waiting_dependency') or (
            not progress.get('report') and len(progress.get('inputs',[]))!=len(row['intent']['files'])):
            raise ApiError('TASK_BUSY','任务未就绪或尚未完整接收附件',409)
        lid=row['conversation_id']
        owner(app.state.store,user,lid)
        policy=dict(tenant='localhost',app='rehearsal-'+user['id'],sender=user['id'],chat=lid,
                    library=lid,owner=user['id'],toolVersion='v1',tools=Workflow.required)
        flow=Workflow(app,user,policy,LocalRoom(lid,{}))
        return {'data':await flow.run(row['intent'])}

    @app.post('/api/kh/evolution/rehearsal')
    async def run(request:Request):
        user=get_user(request)
        form=await request.form(max_files=10,max_fields=3)
        lid=form.get('library')
        owner(app.state.store,user,lid)
        key=request.headers.get('Idempotency-Key','')
        query=form.get('query')
        if not re.fullmatch('[a-zA-Z0-9_-]{8,96}',key) or not isinstance(query,str) or not 1<=len(query.strip())<=500:
            raise ApiError('INVALID_INPUT','请检查请求编号和问题',422)
        items=await inputs(form)
        binding=dict(tenant='localhost',app='rehearsal-'+user['id'],sender=user['id'],chat=lid)
        policy=dict(binding,library=lid,owner=user['id'],toolVersion='v1',tools=Workflow.required)
        flow=Workflow(app,user,policy,LocalRoom(lid,items))
        event=dict(binding,files=list(items),messageId=key,query=query)
        return {'data':await flow.run(event)}
