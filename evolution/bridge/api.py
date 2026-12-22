"""在现有用户会话内注册证据关系与个人经验界面。"""
import asyncio,json,logging,os
from pathlib import Path
from fastapi import Request
from fastapi.staticfiles import StaticFiles
from sirchmunk.knowhub.identity import get_user
from sirchmunk.knowhub.store import ApiError
from .experience import transition
from . import local, metrics
from .snapshot import fingerprint

LOG=logging.getLogger(__name__)

def indexPending(app):
    """合并同一知识库事件，后台构建所有者的索引。其他范围按访问构建。"""
    store=app.state.store
    facade=app.state.chat.search_adapter
    rows=store.all("""SELECT e.id,s.library_id,l.owner_id FROM kh_source_events e
       JOIN kh_sources s ON s.id=e.source_id JOIN libraries l ON l.id=s.library_id
       WHERE e.status='pending' ORDER BY e.created_at LIMIT 100""")
    for owner,lib in {(r['owner_id'],r['library_id']) for r in rows}:
        try:
            publishIndex(facade,store,owner,lib)
        except Exception:
            LOG.exception('授权快照尚未就绪，保留该库的待处理事件')
            continue
        ids=[r['id'] for r in rows if r['library_id']==lib]
        store.execute("UPDATE kh_source_events SET status='indexed',indexed_at=now() WHERE status='pending' AND id IN (SELECT jsonb_array_elements_text(?::jsonb))",
                      (json.dumps(ids),))

def publishIndex(facade,store,owner,lib):
    """单个知识库失败不会阻断其他知识库。"""
    scope={'library_ids':[lib]}
    user=store.current_user({'id':owner})
    sources=facade.sources(user,scope)
    snapshot=facade.snapshot(user,sources)
    if snapshot.blocks:
        snapshot.open().close()
        if sources!=facade.sources(user,scope):
            raise RuntimeError('STALE_INDEX')
        store.execute("""INSERT INTO kh_index_generations(generation,owner_id,scope_hash,manifest)
            VALUES(?,?,?,?::jsonb) ON CONFLICT DO NOTHING""",
            (snapshot.generation,user['id'],fingerprint(sources),json.dumps(sources)))

async def work(app):
    """索引故障稍后重试，原文仍然可以预览。"""
    while True:
        try:
            await asyncio.to_thread(indexPending,app)
        except Exception:
            LOG.exception('构建授权索引失败')
            await asyncio.sleep(10)
        await asyncio.sleep(2)

def dashboard(app,user):
    """不返回其他账号的经历。依赖不可用时隐藏整组冲突。"""
    store=app.state.store
    versions=app.state.chat.search_adapter.sources(user,{})
    rows=store.all("""SELECT e.trace_id,e.evidence,e.outcome,e.duration_ms,e.degraded,e.created_at,e.feedback,c.relation,
         e.hint_count,e.scorer_failed,e.invalid_citations,e.tokens
         FROM kh_episodes e LEFT JOIN kh_claim_records c ON e.trace_id=c.trace_id
         WHERE owner_id=? ORDER BY created_at DESC LIMIT 80""",(user['id'],))
    items=[]
    for row in rows:
        if not all(versions.get(b['source'],[None])[0]==b['version'] for b in row['evidence']):
            continue
        for b in row['evidence']:
            b['name']=versions[b['source']][1]
        items.append(row)
    hints=store.all("""SELECT x.id,x.status,x.validated_at,x.expires_at,x.origin_trace,x.trigger_word,x.term,
       r.baseline,r.trial FROM kh_experiences x LEFT JOIN kh_eval_runs r ON r.experience_id=x.id
      WHERE x.owner_id=? ORDER BY x.created_at DESC LIMIT 50""",(user['id'],))
    visible={row['trace_id'] for row in items}
    hints=[x for x in hints if x['origin_trace'] in visible]
    metrics.costs(store,user,items)
    tasks=store.all("""SELECT t.id,t.state,t.attempts,d.state AS delivery,t.checkpoint->>'report' AS report,
      t.checkpoint->>'skill' AS skill,t.checkpoint->>'reused'='true' AS reused,
      (SELECT count(*) FROM kh_tool_calls c WHERE c.task_id=t.id AND c.state='succeeded') AS steps,
      (t.state IN ('retry_scheduled','waiting_dependency') AND
         (t.checkpoint->>'report' IS NOT NULL OR jsonb_array_length(COALESCE(t.checkpoint->'inputs','[]'::jsonb))
            =jsonb_array_length(t.intent->'files'))) AS resumable FROM kh_task_runs t
      LEFT JOIN kh_delivery_outbox d ON t.id=d.task_id WHERE t.owner_id=? ORDER BY t.created_at DESC LIMIT 50""",(user['id'],))
    for task in tasks:
        if task.get('report') and task['id'] not in visible:
            task.pop('report')
    usage=store.one('SELECT COALESCE(SUM(total_tokens),0) AS total FROM usage WHERE user_id=?',(user['id'],))
    ops=dict(sent=sum(1 for t in tasks if t['delivery']=='sent'),retries=sum(max(0,t['attempts']-1) for t in tasks),
        pending=sum(1 for t in tasks if t['delivery'] in ('delivery_unknown','sending')),
        rollbacks=sum(1 for h in hints if h['status']=='rolled_back'),
        stale=sum(1 for h in hints if h['status']=='stale'),
        hits=sum(1 for e in items if e.get('hint_count',0)>0))
    ops.update(metrics.index_stats(store,versions),withEvidence=sum(bool(e['evidence']) for e in items))
    return dict(episodes=items,experiences=hints,tasks=tasks,sources=len(versions),tokens=usage['total'],
                libraries=local.libraries(store,user),operations=ops)

def historical(app,request,alias):
    """旧链接只在对应文档仍对本人可见时重定向，归档内容不重新发布。"""
    from urllib.parse import quote
    user=get_user(request)
    store=app.state.store
    if store.one("SELECT 1 FROM sqlite_master WHERE type='table' AND name='kh_history_alias'"):
        row=store.one('SELECT source_id FROM kh_history_alias WHERE page_id=?',(alias,))
        if row and row['source_id']:
            source=app.state.content.source(user,row['source_id'])
            return '/library?source='+quote(source['id'],safe='')
    return '/knowledge'


def summaryView(app,user,lid):
    """按照当前回答权限聚合引用和原件。不会查询旧簇、历史页面或全文。"""
    from collections import Counter
    store=app.state.store
    if lid:
        store.authorize(user,lid,'read')
    visible=app.state.chat.search_adapter.sources(user,{'library_ids':[lid]} if lid else {})
    info=dashboard(app,user)
    refs=Counter()
    conflicts=0
    durations=[]
    for row in info['episodes']:
        if not row['evidence'] or any(b['source'] not in visible for b in row['evidence']):
            continue
        refs.update({b['source'] for b in row['evidence']})
        conflicts+=int(row.get('relation')=='contradicts')
        durations.append(row['duration_ms'])
    durations.sort()
    top=[dict(id=sid,name=visible[sid][1],count=count) for sid,count in refs.most_common(10)]
    return dict(total=len(visible),answers=len(durations),referenced=len(refs),conflicts=conflicts,
                p50=durations[(len(durations)-1)//2] if durations else None,recent=top)


def register(app):
    """保留知识簇、知识总结与检索接口，独立工作台仅供隔离预览。"""
    from . import review
    review.register(app)
    local.register(app)
    app.router.routes[:]=[r for r in app.router.routes if '/wiki' not in r.path]
    @app.get('/api/kh/evolution/summary')
    def summary(request:Request,library_id:str|None=None):
        return {'data':summaryView(app,get_user(request),library_id)}
    @app.get('/api/kh/evolution')
    def overview(request:Request):
        return {'data':dashboard(app,get_user(request))}
    @app.get('/api/kh/evolution/{trace}/evidence')
    def proof(request:Request,trace:str):
        """只从原文按需取回对应片段。返回前再次检查回答权和版本。"""
        from .snapshot import engine
        user=get_user(request)
        item=app.state.store.one("SELECT evidence FROM kh_episodes WHERE trace_id=? AND owner_id=?",(trace,user['id']))
        if not item:
            raise ApiError('UNAVAILABLE','记录不可用',404)
        refs=item['evidence']
        facade=app.state.chat.search_adapter
        scope={'source_ids':list({r['source'] for r in refs})}
        def verify():
            versions=facade.sources(user,scope) if refs else {}
            if any(versions.get(r['source'],[None])[0]!=r['version'] for r in refs):
                raise ApiError('SOURCE_UNAVAILABLE','原文已更新或不在当前授权范围内',403)
        verify()
        engine()
        from chunking import source_content
        result=[]
        for ref in refs:
            block=app.state.store.one('SELECT text FROM kh_blocks WHERE id=? AND version_id=? AND source_id=?',
                (ref['block'],ref['version'],ref['source']))
            if not block:
                raise ApiError('UNAVAILABLE','引用已失效',404)
            spans=ref['locator'].get('spans')
            text=source_content(block['text'],spans) if spans else block['text']
            result.append(dict(block=ref['block'],text=text))
        verify()
        return {'data':result}

    @app.post('/api/kh/evolution/{record}/rollback')
    def rollback(request:Request,record:str):
        return {'data':transition(get_user(request),record,'rolled_back')}
    @app.post('/api/kh/evolution/{trace}/feedback')
    def feedback(request:Request,trace:str,value:int):
        user=get_user(request)
        if value not in (-1,1):
            raise ApiError('INVALID_INPUT','请选择有用或无用',422)
        row=app.state.store.one("UPDATE kh_episodes SET feedback=? WHERE trace_id=? AND owner_id=? RETURNING feedback",
                                 (value,trace,user['id']))
        if not row:
            raise ApiError('UNAVAILABLE')
        if value<0:
            app.state.store.execute("""UPDATE kh_experiences SET status='stale'
                WHERE owner_id=? AND origin_trace=? AND status IN ('candidate','validated','shadow','active')""",
                                    (user['id'],trace))
        return {'data':row}
    if os.environ.get('KH_UI_PREVIEW')=='1' and app.state.store.root.name=='staging':
        ui=Path(os.environ['KH_RUN_DIR'])/'next-ui'
        if ui.is_dir():
            app.mount('/evolution',StaticFiles(directory=ui,html=True),name='evolution')
