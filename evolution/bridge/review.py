"""用已授权的真实记录回放个人术语。浏览器不决定得分。"""
import asyncio
from fastapi import Request
from pydantic import BaseModel, Field
from sirchmunk.knowhub.identity import get_user
from sirchmunk.knowhub.store import ApiError
from . import experience
from .retrieval import RetrievalFacade
from .snapshot import fingerprint


class ReplayForm(BaseModel):
    """词源仅限本人已确认有帮助的引用。"""
    trigger: str = Field(min_length=2,max_length=60)
    block: str = Field(min_length=1,max_length=256)
    term: str = Field(default='',max_length=60)
    queries: list[str] = Field(min_length=2,max_length=6)


def context(facade, user, trace):
    """按不可伪造的检索代次重建范围，重新应用现行授权。"""
    row = facade.store.one("""SELECT e.evidence,e.input_hash,e.scope_hash,g.manifest FROM kh_episodes e
      JOIN kh_index_generations g ON e.scope_hash=g.scope_hash AND e.owner_id=g.owner_id
      WHERE e.owner_id=? AND e.trace_id=? AND e.feedback=1
      ORDER BY g.created_at DESC LIMIT 1""", (user['id'],trace))
    if not row:
        raise ApiError('UNAVAILABLE','请先确认引用有用',403)
    scope = {'source_ids':list(row['manifest'])}
    if not scope['source_ids'] or fingerprint(facade.sources(user,scope)) != row['scope_hash']:
        raise ApiError('STALE','引用或授权已改变',403)
    return scope, row


def validate(form, row):
    """对同一组独立保留题做盲测，不允许用原问题回放。"""
    queries = [q.strip() for q in form.queries]
    trigger = form.trigger.strip()
    if len(trigger)<2 or len(set(queries))!=len(queries) or any(
        trigger not in q or len(q)>200 or fingerprint(q)==row['input_hash'] for q in queries
    ):
        raise ApiError('INVALID_INPUT','请提供至少两个不同的新问题，均需包含别名',422)
    if not any(b['block']==form.block for b in row['evidence']):
        raise ApiError('INVALID_HINT','请选择本次引用的原文',422)
    return dict(trigger=trigger,blockId=form.block)


async def evaluate(app,user,trace,form):
    """手工对齐原词或让模型从一个原文块中提议，统一由独立检索回放决定。"""
    live=app.state.chat.search_adapter
    scope,row=context(live,user,trace)
    spec=validate(form,row)
    spec['trace']=trace
    if form.term.strip():
        block=next((b for b in live.resolve(user,scope) if b['id']==form.block),None)
        if not block:
            raise ApiError('UNAVAILABLE','原文已更新',403)
        key=experience.candidate(live.store,user,row['scope_hash'],dict(spec,term=form.term.strip(),block=block))
    else:
        try:
            key=await experience.propose(live,user,scope,spec)
        except (ValueError,KeyError,TypeError,TimeoutError) as exc:
            raise ApiError('MODEL_ERROR','未能提取原词，请手动输入',422) from exc
    cases=[dict(query=q.strip(),blockId=form.block) for q in form.queries]
    evaluator=RetrievalFacade(app.state.content)
    status=await experience.replay(evaluator,user,scope,dict(id=key,cases=cases))
    if status=='validated':
        context(live,user,trace)
        status=experience.transition(user,key,'shadow')
    return dict(id=key,status=status)


def register(app):
    """个人明确启用时复核反馈与授权。"""
    @app.post('/api/kh/evolution/{trace}/replay')
    def replay(request:Request,trace:str,form:ReplayForm):
        return {'data':asyncio.run(evaluate(app,get_user(request),trace,form))}

    @app.post('/api/kh/evolution/{item}/activate')
    def activate(request:Request,item:str):
        user=get_user(request)
        hint=app.state.store.one('SELECT origin_trace FROM kh_experiences WHERE id=? AND owner_id=?',
                                 (item,user['id']))
        if not hint:
            raise ApiError('UNAVAILABLE','记录不可用',403)
        context(app.state.chat.search_adapter,user,hint['origin_trace'])
        return {'data':experience.transition(user,item,'active')}
