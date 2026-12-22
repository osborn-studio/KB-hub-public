"""个人原文依赖、回放、发布与校验。策略变更交由 Kratos 控制服务。"""
import asyncio,json,os,logging,time
import httpx
from sirchmunk.knowhub.store import uid,ApiError
from .snapshot import fingerprint
from .answers import Gateway

LOG=logging.getLogger(__name__)

def transition(user,record,step,**evaluation):
    """仅允许服务器生成的发布请求。"""
    port=int(os.environ['KH_CONTROL_PORT'])
    command=dict(owner=user['id'],id=record,next=step,**evaluation)
    with httpx.Client(trust_env=False,timeout=8) as client:
        reply=client.post(f'http://127.0.0.1:{port}/api/v1/transition',json=command,
            headers={'Authorization':'Bearer '+os.environ['KH_CONTROL_TOKEN']})
    if reply.status_code!=200:
        raise ApiError('TRANSITION_REJECTED','发布条件已变化，请重新验证',409)
    return reply.json()['status']

def lookup(store,user,scope,question):
    """不读取其他主体或已失效的提示。"""
    rows=store.all("""SELECT id,term FROM kh_experiences WHERE owner_id=? AND scope_hash=?
        AND status='active' AND expires_at>now() AND instr(?,trigger_word)>0 ORDER BY validated_at DESC LIMIT 3""",
        (user['id'],scope,question))
    return rows

def record(store,user,question,coverage,citations):
    """事务只保存已核验的依赖和输入摘要，学习独立运行。"""
    trace=coverage['trace_id']
    refs=[dict(source=x['source_id'],version=x['version_id'],block=x['block_id'],locator=x['locator']) for x in citations]
    with store.tx() as db:
        db.execute("""INSERT INTO kh_episodes(trace_id,owner_id,scope_hash,input_hash,outcome,evidence,duration_ms,degraded)
          VALUES(?,?,?,?,?,?::jsonb,?,?::int::boolean) ON CONFLICT DO NOTHING""",
          (trace,user['id'],coverage['scopeHash'],fingerprint(question),coverage.get('answerStatus','verified'),
           json.dumps(refs),int(coverage.get('total_duration_ms',0)),int(coverage['degraded'])))
        db.execute("""UPDATE kh_episodes SET hint_count=?,scorer_failed=?::int::boolean,invalid_citations=?,tokens=?
            WHERE trace_id=? AND owner_id=?""",(len(coverage.get('experienceIds',[])),int(coverage.get('scoreFailed',False)),
            coverage.get('invalidCitations',0),coverage.get('tokens'),trace,user['id']))
        if refs:
            relation='contradicts' if coverage.get('conflict') else 'supports'
            db.execute('INSERT INTO kh_claim_records(id,trace_id,relation) VALUES(?,?,?) ON CONFLICT DO NOTHING',(trace,trace,relation))
            db.execute("""INSERT INTO kh_claim_evidence SELECT trace_id,x->>'source',x->>'version',x->>'block',x->'locator'
              FROM kh_episodes,jsonb_array_elements(evidence) x WHERE trace_id=? ON CONFLICT DO NOTHING""",(trace,))

def candidate(store,user,scope,proposal):
    """以当前版本、原文定位、个人范围绑定术语，待回放前不可命中。"""
    item=uid('exp')
    block=proposal['block']
    if not proposal['term'].strip() or proposal['term'] not in block['text'] or not proposal['trigger'].strip():
        raise ApiError('INVALID_HINT','提示须对应原文',422)
    with store.tx() as db:
        db.execute("""INSERT INTO kh_experiences(id,owner_id,scope_hash,trigger_word,term,origin_trace)
            VALUES(?,?,?,?,?,?)""",(item,user['id'],scope,proposal['trigger'],proposal['term'],proposal['trace']))
        db.execute("""INSERT INTO kh_experience_dependencies VALUES(?,?,?,?,?::jsonb)""",
            (item,block['source_id'],block['version_id'],block['id'],json.dumps(block['locator'])))
    return item

async def replay(facade,user,scope,spec):
    """用独立保留问题复查目标块；只有提高命中率的个人策略可进入灰度。"""
    key=spec['id']
    result=facade.store.one("SELECT * FROM kh_experiences WHERE id=? AND owner_id=? AND status='candidate'",(key,user['id']))
    if not result or result['scope_hash']!=fingerprint(facade.sources(user,scope)):
        raise ApiError('SOURCE_UNAVAILABLE','验证范围已失效',403)
    tests=spec['cases']
    if not tests or any(result['trigger_word'] not in x['query'] for x in tests):
        raise ApiError('INVALID_REPLAY','回放必须覆盖触发词',422)
    base=await measure(facade,user,scope,(tests,''))
    trial=await measure(facade,user,scope,(tests,result['term']))
    if result['scope_hash']!=fingerprint(facade.sources(user,scope)):
        raise ApiError('SOURCE_UNAVAILABLE','范围已变化',403)
    return transition(user,key,'validated',manifest=fingerprint(tests),baseline=base,trial=trial)

async def measure(facade,user,scope,inputs):
    """使用固定检索预算，回放不向模型发送任何内容。"""
    tests,term=inputs
    hits=0
    start=time.monotonic()
    for case in tests:
        result=await facade.find(user,scope,case['query']+' '+term)
        if case['blockId'] in {x['id'] for x in result['evidence'][:3]}:
            hits+=1
    return dict(cases=len(tests),covered=hits,unsupported=0,elapsed=int((time.monotonic()-start)*1000))

async def propose(facade,user,scope,details):
    """授权范围内提炼个人候选，模型无法修改生命周期。"""
    blocks=facade.resolve(user,scope)
    block=next((x for x in blocks if x['id']==details['blockId']),None)
    if not block:
        raise ApiError('SOURCE_UNAVAILABLE','来源不可用',403)
    sources=facade.sources(user,scope)
    def validate():
        if sources!=facade.sources(user,scope):
            raise ApiError('SOURCE_UNAVAILABLE','范围已变化',403)
    model=Gateway(facade.gateway,user,details['trace'],validate)
    data,_=await model('evolver',dict(query=details['trigger'],text=block['text']))
    validate()
    return candidate(facade.store,user,fingerprint(sources),dict(details,block=block,term=data['term']))
