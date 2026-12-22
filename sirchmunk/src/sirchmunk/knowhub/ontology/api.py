"""Authenticated plugin routes mounted in the knowledge-base application."""
import os
import json
from pathlib import Path

from fastapi import Request
from fastapi.responses import Response
from ..identity import get_user
from ..store import ApiError

PREFIX='/api/kh/ontology'


async def json_body(request):
    if 'application/json' not in request.headers.get('content-type',''):
        raise ApiError('INVALID_INPUT','请使用结构化请求格式',422)
    if request.headers.get('sec-fetch-site')=='cross-site':
        raise ApiError('ORIGIN_FORBIDDEN','请从知识库页面执行操作',403)
    try:
        raw=bytearray()
        async for chunk in request.stream():
            raw.extend(chunk)
            if len(raw)>1536*1024:raise ApiError('TOO_LARGE','请求超过大小限制',413)
        value=json.loads(raw)
    except (ValueError,UnicodeDecodeError):
        raise ApiError('INVALID_INPUT','请求内容必须是结构化对象',422)
    if not isinstance(value,dict):
        raise ApiError('INVALID_INPUT','请求内容必须是结构化对象',422)
    return value


def register(app,store):
    enabled=os.getenv('KNOWHUB_ONTOLOGY_ENABLED','true').lower() not in ('0','false','off')

    @app.get(PREFIX+'/plugin')
    async def plugin(request:Request):
        get_user(request)
        return {'data':{'id':'ontology-modeling','name':'本体建模','enabled':enabled,'page':'/ontology',
                        'description':'先理解金融基础概念、子类、属性与实例，再扩展财务业务',
                        'engine':'OWLAPI 5.1.16','import_enabled':False,'registration_required':False}}

    if not enabled:
        return
    from .runtime import OntologyService
    from .model import finance
    service=OntologyService(store)
    app.state.ontology=service

    @app.get(PREFIX+'/openapi.json')
    def contract(request:Request):
        get_user(request)
        from .contract import openapi_contract
        return openapi_contract()

    @app.post(PREFIX+'/demo/ensure')
    def ensure_demo(request:Request):
        return {'data':service.ensure_demo(get_user(request))}

    @app.get(PREFIX+'/reference')
    def reference(request:Request):
        get_user(request)
        return {'data':json.loads(Path(__file__).with_name('reference.json').read_text('utf-8'))}

    @app.get(PREFIX+'/models')
    async def models(request:Request):
        return {'data':service.listing(get_user(request))}

    @app.post(PREFIX+'/models')
    async def create(request:Request):
        value=await json_body(request)
        from starlette.concurrency import run_in_threadpool
        return {'data':await run_in_threadpool(service.create,get_user(request),value,key=request.headers.get('Idempotency-Key'))}

    @app.post(PREFIX+'/import')
    async def import_model(request:Request):
        get_user(request)
        raise ApiError('CAPABILITY_DISABLED','本次演示开放新建、编辑与导出；外部文件导入尚未开放',503)

    @app.get(PREFIX+'/models/{mid}')
    async def model(mid:str,request:Request):
        row,g=service.load(get_user(request),mid)
        return {'data':{**service.public(get_user(request),row),'schema':service.schema(g),'triple_count':len(g)}}

    @app.get(PREFIX+'/models/{mid}/entities')
    async def entities(mid:str,request:Request,q:str='',class_id:str='',limit:int=100):
        if not 1<=limit<=100 or len(q)>200:
            raise ApiError('INVALID_INPUT','请缩小查询范围',422)
        _,g=service.load(get_user(request),mid)
        return {'data':service.entities(g,q,class_id,limit)}

    @app.get(PREFIX+'/models/{mid}/entity')
    async def entity(mid:str,request:Request,iri:str):
        _,g=service.load(get_user(request),mid)
        return {'data':service.entity(g,iri)}

    @app.post(PREFIX+'/models/{mid}/edit')
    async def edit(mid:str,request:Request):
        value=await json_body(request)
        from starlette.concurrency import run_in_threadpool
        return {'data':await run_in_threadpool(service.mutate,get_user(request),mid,value,key=request.headers.get('Idempotency-Key'))}

    @app.get(PREFIX+'/models/{mid}/export')
    def export(mid:str,request:Request,format:str='xml'):
        if format not in ('xml','turtle'):
            raise ApiError('INVALID_INPUT','请选择本体文件或三元组文本格式',422)
        user=get_user(request)
        content=service.export(user,mid,format)
        ext='owl' if format=='xml' else 'ttl'
        return Response(content,media_type='application/rdf+xml' if format=='xml' else 'text/turtle',
                        headers={'Content-Disposition':f'attachment; filename="ontology.{ext}"'})

    @app.get(PREFIX+'/models/{mid}/finance')
    async def pnl(mid:str,request:Request,store_id:str='',period:str=''):
        _,g=service.load(get_user(request),mid)
        rows=finance(g)
        return {'data':[r for r in rows if (not store_id or r['storeId']==store_id) and (not period or r['period']==period)]}

    @app.get(PREFIX+'/models/{mid}/validate')
    async def validate(mid:str,request:Request):
        _,g=service.load(get_user(request),mid)
        return {'data':service.validate(g)}

    @app.post(PREFIX+'/models/{mid}/query')
    async def query(mid:str,request:Request):
        value=await json_body(request)
        _,g=service.load(get_user(request),mid)
        rows=finance(g)
        qid=value.get('query_id')
        if value.get('period'):
            rows=[r for r in rows if r['period']==value['period']]
        if value.get('store_id'):
            rows=[r for r in rows if r['storeId']==value['store_id']]
        if qid=='losses':
            rows=[r for r in rows if r['amounts'].get('net',0)<0]
        elif qid not in ('trend','expenses'):
            raise ApiError('INVALID_INPUT','请选择亏损门店、利润变化或科目构成查询',422)
        return {'data':{'query_id':qid,'query_method':'本体关系查询与确定性金额计算','rows':rows}}

    @app.get(PREFIX+'/interface')
    async def interface(request:Request):
        get_user(request)
        endpoints=[('GET','/plugin','插件状态'),('GET','/models','本体列表'),('POST','/models','创建本体'),
                   ('POST','/demo/ensure','准备当前用户的预置演示本体'),('GET','/models/{id}','概念与属性'),
                   ('GET','/models/{id}/entities','实例列表'),('GET','/models/{id}/entity?iri=对象标识','实体关系'),
                   ('POST','/models/{id}/edit','编辑概念、实例或手工录入损益'),('GET','/models/{id}/finance','损益记录'),('GET','/reference','FIBO标准参考'),
                   ('POST','/models/{id}/query','预设关系查询'),('GET','/models/{id}/validate','结构与金额校验'),
                   ('GET','/models/{id}/export?format=xml','导出Protégé兼容本体')]
        return {'data':{'authentication':'插件直接复用知识库登录，无需注册或再次登录；未登录返回401，无权访问返回404。',
                        'login':'/api/kh/login','prefix':PREFIX,'language':'中文','openapi':PREFIX+'/openapi.json',
                        'version_control':'编辑请求须带revision；版本冲突返回409。',
                        'templates':['harris-mini','restaurant','blank'],'default_demo':'harris-mini',
                        'import_formats':[],'import_enabled':False,'idempotency':'可附Idempotency-Key，24小时内同内容重试不重复写入',
                        'finance_operation':{'operation':'finance_record','revision':'当前版本','store_id':'门店实例标识','period':'2026-04','amounts':'12项输入金额，其余4项由服务端计算'},
                        'endpoints':[{'method':m,'path':PREFIX+p,'description':d} for m,p,d in endpoints]}}
