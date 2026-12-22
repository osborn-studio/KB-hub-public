"""统一网页、Bot、MCP 的授权检索，评分故障显式降级。"""
import asyncio
import concurrent.futures
import json
import logging
import math
import time
from sirchmunk.knowhub.answer_access import answer_access
from sirchmunk.knowhub.store import ApiError,uid
from .snapshot import Snapshot,engine,fingerprint
from .answers import Gateway,grounded
from . import experience
import threading
from collections import OrderedDict

LOG=logging.getLogger(__name__)
POOL=concurrent.futures.ThreadPoolExecutor(max_workers=4,thread_name_prefix='kh-sag2')

class BudgetError(ValueError):
    """需要重新切块的候选或超限请求。"""

def validateScores(result,expected):
    """拒绝漏项、重复项、越界分数和非有限数字。"""
    scores={}
    if not isinstance(result,dict) or not isinstance(result.get('items'),list):
        raise ValueError('SCORE_INVALID')
    for item in result['items']:
        key,score=str(item['candidate_id']),item['score']
        if key in scores or type(score) not in (float,int) or not math.isfinite(score) or not 0<=score<=1:
            raise ValueError('SCORE_INVALID')
        scores[key]=score
    if set(scores)!=set(expected):
        raise ValueError('SCORE_INCOMPLETE')
    return scores

def compact(row):
    """只发当前候选的完整片段。"""
    return dict(id=str(row['id']),title=row['title'],text=row['content'])

class DeepSeekScorer:
    """SAG2 的 client.score 协议实现，单轮所有批次使用同一评分尺。"""
    def __init__(self,model,batch=12):
        self.model,self.batch=model,batch

    async def evaluate(self,request):
        """无效 JSON 或空响应只额外尝试一次。"""
        for attempt in range(2):
            try:
                result,usage=await self.model('scorer',request)
                return validateScores(result,[x['id'] for x in request['candidates']]),usage
            except (ValueError,TypeError,KeyError) as exc:
                LOG.warning('评分格式错误 %s',type(exc).__name__)
                if attempt or isinstance(exc,BudgetError):
                    raise
                await asyncio.sleep(.15)

    async def score(self,query,candidates,evidence,context=None):
        """保留上游 jev_score 键及计量契约。"""
        usage=dict(requests=0,judgments=len(candidates),batches=[],input_tokens=0,output_tokens=0)
        result=[]
        for start in range(0,len(candidates),self.batch):
            rows=candidates[start:start+self.batch]
            payload=dict(query=query,candidates=list(map(compact,rows)),evidence=list(map(compact,evidence)),
                         protocol='evidence-necessity-v1',context=context)
            if len(json.dumps(payload,ensure_ascii=False))>42000:
                raise BudgetError('SCORE_INPUT_BUDGET')
            scores,cost=await self.evaluate(payload)
            usage['requests']+=1
            usage['batches'].append({'count':len(rows)})
            for key in ('input_tokens','output_tokens'):
                usage[key]+=cost.get(key) or 0
            result.extend(dict(x,jev_score=scores[str(x['id'])]) for x in rows)
        return result,usage

async def rank(index,query,model):
    """模型故障只允许当前代次 BM25，不跨引擎和授权范围。"""
    if model:
        try:
            result=await asyncio.wait_for(engine().search_sag2(index,DeepSeekScorer(model),query,
                                              candidate_k=18,seed_k=4,max_hops=2 if index.total>18 else 0),55)
            return result['candidates'][:12],False,result['jev_usage']
        except ApiError as exc:
            if exc.status in (401,403,404):
                raise
            LOG.warning('评分未完成 %s',exc.code)
        except (TimeoutError,ValueError,TypeError,KeyError) as exc:
            LOG.warning('评分降级 %s',type(exc).__name__)
    expression=index.match_query(query)
    return index.retrieve(expression,set(),12) if expression else [],True,{}

def runIndex(snapshot,query,model):
    """连接在固定线程创建、查询和释放，避免阻塞接口事件循环。"""
    index=snapshot.open()
    try:
        hits,degraded,usage=asyncio.run(rank(index,query,model))
        return dict(evidence=[snapshot.evidence(hit) for hit in hits],degraded=degraded,
                    generation=snapshot.generation,usage=usage)
    finally:
        index.close()

class RetrievalFacade:
    """业务层是授权唯一来源。每一次发模型及读取结果前检查快照。"""
    def __init__(self,content,gateway=None):
        self.content,self.gateway,self.store=content,gateway,content.store
        self.cache=OrderedDict()
        self.lock=threading.RLock()
        self.pg=getattr(self.store.db,'engine','')=='postgresql'

    @answer_access
    def sources(self,user,scope):
        """同一库内显式文件与授权目录使用并集。"""
        rows=self.content.visible_source_rows(user,library_ids=scope.get('library_ids'))
        direct=set(scope.get('source_ids',[]))
        folders=set(scope.get('folder_ids',[]))
        if folders or direct:
            rows=[s for s in rows if s['id'] in direct or (folders and
                folders.intersection(self.store.folder_chain(s['library_id'],s['folder_id'])))]
        generated={x['source_id'] for x in self.store.all("SELECT source_id FROM kh_source_origins WHERE kind IN ('generated','mixed')")}
        return {s['id']:(s['current_version'],s['name'],s['library_id'],s['folder_id'])
                for s in rows if s['current_version'] and s['id'] not in generated}

    def blocks(self,sources):
        """只读已授权版本，数据库按批返回原文。"""
        if not sources:
            return []
        versions=tuple(s[0] for s in sources.values())
        marks=','.join('?' for _ in versions)
        rows=self.store.all(f'SELECT * FROM kh_blocks WHERE version_id IN ({marks}) ORDER BY source_id,ordinal',versions)
        return [dict(id=row['id'],source_id=row['source_id'],version_id=row['version_id'],
                     name=sources[row['source_id']][1],library_id=sources[row['source_id']][2],
                     text=row['text'],locator=json.loads(row['locator_json']))
                for row in rows if row['source_id'] in sources and sources[row['source_id']][0]==row['version_id']]

    def resolve(self,user,scope):
        """对外可核查的原文集合。"""
        return self.blocks(self.sources(user,scope))

    def snapshot(self,user,sources):
        # 命中同一授权代次时不重复读取整库正文。失效版本无法再命中。
        key=(user['id'],fingerprint(sources))
        with self.lock:
            if key not in self.cache:
                self.cache[key]=Snapshot(self.store.root,key,self.blocks(sources))
                if len(self.cache)>8:
                    self.cache.popitem(last=False)
            self.cache.move_to_end(key)
            return self.cache[key]

    async def find(self,user,scope,query,trace=None):
        """检索前锁定主体、版本、文件夹与权限，并在输出时复核。"""
        if not isinstance(query,str) or not 0<len(query.strip())<=6000:
            raise ApiError('INVALID_INPUT','检索词长度不正确',422)
        trace=trace or uid('trace')
        sources=self.sources(user,scope)
        def validate():
            if sources!=self.sources(user,scope):
                raise ApiError('SOURCE_UNAVAILABLE','原文版本或访问授权已变化',403)
        snapshot=await asyncio.to_thread(self.snapshot,user,sources)
        scopeHash=fingerprint(sources)
        hints=experience.lookup(self.store,user,scopeHash,query) if self.pg else []
        if hints:
            query+=' '+' '.join(x['term'] for x in hints)
        validate()
        if not snapshot.blocks:
            return dict(generation=snapshot.generation,evidence=[],degraded=False,trace_id=trace,usage={},scopeHash=scopeHash,experienceIds=[],sources_total=len(sources))
        model=Gateway(self.gateway,user,trace,validate) if self.gateway else None
        result=await asyncio.get_running_loop().run_in_executor(POOL,runIndex,snapshot,query,model)
        if model:
            result.update(deadline=model.deadline,tokens=model.tokens,scoreFailed=result['degraded'])
        validate()
        if self.pg:
            self.store.execute('''INSERT INTO kh_index_generations(generation,owner_id,scope_hash,manifest)
              VALUES(?,?,?,?::jsonb) ON CONFLICT DO NOTHING''',(snapshot.generation,user['id'],scopeHash,json.dumps(sources)))
        return dict(result,trace_id=trace,sources_total=len(sources),scopeHash=scopeHash,experienceIds=[h['id'] for h in hints])

    async def search(self,user,scope,question,history,gateway,task_id,coverage):
        """兼容 KnowHub 对话调用，返回可直接引用的块。"""
        result=await self.find(user,scope,question,task_id)
        coverage.update({k:v for k,v in result.items() if k!='evidence'})
        coverage.update(engine='sag2-deepseek',sources_used=len({b['source_id'] for b in result['evidence']}))
        return result['evidence']

    async def answer(self,user,scope,question,blocks,coverage):
        # 所有输出均从已通过权限核验的原文提取。
        def validate():
            if coverage['scopeHash']!=fingerprint(self.sources(user,scope)):
                raise ApiError('SOURCE_UNAVAILABLE','原文或权限已变化',403)
        model=Gateway(self.gateway,user,coverage['trace_id'],validate)
        model.deadline=min(model.deadline,coverage.pop('deadline',model.deadline))
        model.tokens=coverage.get('tokens',0)
        payload=dict(query=question,evidence=[dict(index=i+1,title=x['name'],text=x['text']) for i,x in enumerate(blocks)])
        try:
            if not self.gateway:
                raise ValueError('MODEL_UNAVAILABLE')
            data,_=await model('answerer',payload)
            validate()
            coverage['tokens']=model.tokens
            if data.get('missing') and not data.get('claims'):
                coverage.update(partial_answer=True,answerStatus='no_evidence')
                return '本次授权资料中没有找到能够回答此问题的原文。'
            answer=grounded(data,blocks,question)
            coverage.update(conflict=bool(data.get('conflict')),partial_answer=bool(data.get('missing')),answerStatus='partial' if data.get('missing') else 'verified')
            return answer
        except (ValueError,TypeError,KeyError,TimeoutError,ApiError) as exc:
            if isinstance(exc,ApiError) and exc.status in (401,403,404):
                raise
            validate()
            coverage['invalidCitations']=int(str(exc) in ('INVALID_QUOTE','INVALID_CITATION','CONFLICT_INCOMPLETE'))
            coverage.update(degraded=True,answerStatus='snippets',answerError=getattr(exc,'code',type(exc).__name__))
            return '未能生成可验证的完整回答，以下仅为原文片段。\n\n'+'\n\n'.join(f'{x["text"]} [{i+1}]' for i,x in enumerate(blocks[:3]))

    def tool(self,user,libraries,query):
        """同步工具可从原生 Bot 的异步上下文或 MCP 线程调用。"""
        def execute():
            return asyncio.run(self.find(user,{'library_ids':libraries},query))
        with concurrent.futures.ThreadPoolExecutor(1) as executor:
            result=executor.submit(execute).result(timeout=90)
        matches=[dict(b,block_id=b['id'],excerpt=b['text']) for b in result.pop('evidence')]
        return dict(result,query=query,matches=matches)

    def close(self):
        """各检索请求已关闭独立连接。"""
