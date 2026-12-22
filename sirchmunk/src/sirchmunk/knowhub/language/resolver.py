"""Resolve server-owned content; no arbitrary text, URLs or client ACL claims."""
import hashlib
import json
import os
import re

import httpx

from ..content import ContentService
from ..store import ApiError
from .. import hotspot
from .storage import packed
from .text import has_english


def digest(value):
    return hashlib.sha256(value.encode('utf-8')).hexdigest()


class ContentResolver:
    def __init__(self, store, content=None):
        self.store = store
        # The standalone worker must not run ContentService.__init__, whose
        # recovery changes unrelated ingestion jobs. Only read methods are used.
        self.content = content or object.__new__(ContentService)
        self.content.store = store

    def actor(self, user):
        current = self.store.current_user(user)
        if not current.get('active'):
            raise ApiError('AUTH_REQUIRED','账号已停用，请联系管理员',401)
        return current

    async def integration(self, entry, resource):
        token = os.getenv('KNOWHUB_INTEGRATION_TOKEN','')
        if len(token)<32:
            raise ApiError('NOT_CONFIGURED','行业内容服务尚未配置',503)
        try:
            async with httpx.AsyncClient(timeout=hotspot.HOT_TIMEOUT_SECONDS,follow_redirects=False) as client:
                async with client.stream('GET',entry['aihot']+'/api/integrations/knowhub/'+resource,headers={'Authorization':'Bearer '+token}) as response:
                    if response.status_code==404:
                        raise ApiError('UNAVAILABLE')
                    response.raise_for_status()
                    parts, size = [], 0
                    async for part in response.aiter_bytes():
                        size += len(part)
                        if size>hotspot.MAX_UPSTREAM_BYTES:
                            raise ValueError('oversized')
                        parts.append(part)
                    value=json.loads(b''.join(parts))
                    if not isinstance(value,dict):
                        raise ValueError('contract')
                    return value
        except (httpx.HTTPError,ValueError,TypeError) as exc:
            raise ApiError('UPSTREAM_FAILED','行业内容暂时无法读取，请稍后重试',502) from exc

    @staticmethod
    def sections(value):
        return '\n\n'.join((('## '+str(s.get('heading') or s.get('label'))+'\n\n') if s.get('heading') or s.get('label') else '')+str(s.get('text') or s.get('summary') or '') for s in value.get('sections',[]) if isinstance(s,dict))

    async def resolve(self, user, ref, require_version=False):
        user=self.actor(user)
        if not isinstance(ref,dict) or not isinstance(ref.get('id'),str) or not 1<=len(ref['id'])<=200:
            raise ApiError('INVALID_INPUT','内容引用无效',422)
        kind, oid, scope = ref.get('kind'),ref['id'],ref.get('scope')
        if not isinstance(kind,str) or not isinstance(scope,str):
            raise ApiError('INVALID_INPUT','内容类型无效',422)
        context=ref.get('context') or {}
        if not isinstance(context,dict) or len(packed(context))>2048:
            raise ApiError('INVALID_INPUT','内容上下文无效',422)
        for key in ('version_id','block_id','unit_id','conversation_id','industry','type','period','variant'):
            if key in context and (not isinstance(context[key],str) or not 1<=len(context[key])<=200):
                raise ApiError('INVALID_INPUT','内容上下文格式无效',422)
        allowed={'source':('body','block'),'wiki':('body',),'message':('answer',),'hotspot_article':('body','summary'),'hotspot_story':('body',),'brief':('body',),'research':('body',)}
        if kind not in allowed or scope not in allowed[kind]:
            raise ApiError('INVALID_INPUT','不支持的内容类型或范围',422)
        version=''
        canonical_context={}
        if kind=='source':
            source=self.content.source(user,oid)
            version=context.get('version_id') or source['current_version']
            if context.get('version_id'):
                if not self.store.one("SELECT 1 FROM kh_versions WHERE id=? AND source_id=? AND status IN ('current','historical')",(version,oid)):
                    raise ApiError('UNAVAILABLE')
                canonical_context={'version_id':version}
            if not version:
                raise ApiError('CONTENT_NOT_READY','正文尚未解析完成',409)
            blocks=self.store.all('SELECT id,text FROM kh_blocks WHERE source_id=? AND version_id=? ORDER BY ordinal,id',(oid,version))
            if scope=='block':
                bid=context.get('block_id')
                blocks=[b for b in blocks if b['id']==bid]
                canonical_context['block_id']=bid
                if not blocks:
                    raise ApiError('UNAVAILABLE')
            text='\n\n'.join(b['text'] for b in blocks)
        elif kind=='wiki':
            revision=context.get('revision')
            if revision is not None and (type(revision) is not int or revision<0):
                raise ApiError('INVALID_INPUT','Wiki 版本无效',422)
            page=self.content.page(user,oid,revision=revision)
            if revision is not None: canonical_context['revision']=revision
            version=str(page['revision'])
            text=page['content']
            if context.get('unit_id'):
                units=[u for u in page['units'] if u['id']==context['unit_id']]
                if not units:
                    raise ApiError('UNAVAILABLE')
                text=units[0]['text']
                canonical_context['unit_id']=context['unit_id']
        elif kind=='message':
            cid=context.get('conversation_id')
            row=self.store.one("SELECT m.* FROM kh_messages m JOIN kh_conversations c ON m.conversation_id=c.id WHERE m.id=? AND c.id=? AND c.user_id=? AND m.role='assistant' AND m.status='completed'",(oid,cid,user['id']))
            if not row:
                raise ApiError('UNAVAILABLE')
            for dependency in json.loads(row['deps_json']):
                source=self.content.source(user,dependency['source_id'])
                if source['current_version']!=dependency['version_id']:
                    raise ApiError('CONTENT_CHANGED','回答引用的资料已更新，请重新回答',409)
            text=row['content']
            version=digest(row['content']+row['deps_json']+row['citations_json'])
            canonical_context={'conversation_id':cid}
        else:
            if (kind in ('hotspot_article','hotspot_story') or (kind=='research' and not context.get('type'))) and not re.fullmatch(hotspot.ID_PATTERN,oid):
                raise ApiError('INVALID_INPUT','行业内容标识无效',422)
            entry=next((e for e in hotspot._entries() if e['key']==context.get('industry')),None)
            if not entry:
                raise ApiError('UNAVAILABLE')
            canonical_context={'industry':entry['key']}
            if kind=='hotspot_article':
                variant=context.get('variant')
                if variant not in (None,'original'):
                    raise ApiError('INVALID_INPUT','报道语言版本无效',422)
                if variant: canonical_context['variant']=variant
                value=await hotspot._fetch_view(entry,'items/'+oid+('/original' if variant=='original' else ''))
                if scope=='summary':
                    text=value.get('summary') or value.get('reason') or ''
                else:
                    if value.get('readingMode')=='summary-only':
                        raise ApiError('CONTENT_SCOPE_FORBIDDEN','该报道仅允许阅读摘要',403)
                    text=value.get('bodyText') or ''
                    if not text:
                        material=await self.integration(entry,'material/'+oid)
                        if material.get('id')!=oid or material.get('status')!='ok':
                            raise ApiError('CONTENT_NOT_READY','报道正文尚未准备好',409)
                        paragraphs=material.get('paragraphs')
                        text=material.get('bodyText') or ''
                        if isinstance(paragraphs,list) and all(isinstance(p,str) for p in paragraphs) and ' '.join(' '.join(paragraphs).split())==' '.join(text.split()):
                            text='\n\n'.join(paragraphs)
                version=str(value.get('updatedAt') or value.get('publishedAt') or '')
            elif kind=='hotspot_story':
                value=await hotspot._fetch_view(entry,'stories/'+oid)
                text=value.get('digest') or value.get('summary') or (value.get('excerpt') or {}).get('text') or ''
                version=str(value.get('updatedAt') or '')
            elif kind=='brief':
                period=context.get('period',oid)
                report_type=context.get('type')
                self.period(report_type,period)
                canonical_context.update(type=report_type,period=period)
                value=await hotspot._fetch_view(entry,f'reports/{report_type}/{period}')
                parts=[]
                lead=value.get('lead') or {}
                if lead.get('leadParagraph'): parts.append(lead['leadParagraph'])
                if value.get('overview'): parts.append(value['overview'])
                def citations(items):
                    return '\n\n'.join(str(x.get('title',''))+'\n\n'+str(x.get('summary') or x.get('reason') or '') for x in items if isinstance(x,dict))
                parts.append(citations(value.get('highlights',[])))
                for section in value.get('sections',[]):
                    parts.append('## '+str(section.get('label',''))+'\n\n'+str(section.get('summary') or '')+'\n\n'+citations(section.get('items',[])))
                parts.append(citations(value.get('flashes',[])))
                text='\n\n'.join(p for p in parts if p.strip())
                version=str(value.get('generatedAt') or '')
            else:
                if context.get('type'):
                    report_type,period=context.get('type'),context.get('period',oid)
                    self.period(report_type,period)
                    canonical_context.update(type=report_type,period=period)
                    value=(await self.integration(entry,f'briefing/{report_type}/{period}')).get('briefing')
                else:
                    value=(await self.integration(entry,'reading/'+oid)).get('reading')
                if not isinstance(value,dict):
                    raise ApiError('CONTENT_NOT_READY','研究正文尚未生成',409)
                text=self.sections(value)
                if value.get('limitations'): text+='\n\n资料局限：'+value['limitations']
                version=str(value.get('generatedAt') or '')
        if not isinstance(text,str) or not text.strip():
            raise ApiError('CONTENT_EMPTY','当前没有可处理的正文',409)
        content_hash=digest(text)
        canonical={'kind':kind,'id':oid,'scope':scope,'context':canonical_context,'version':digest(str(version)+':'+content_hash)}
        requested=ref.get('version')
        if require_version and not requested:
            raise ApiError('CONTENT_VERSION_REQUIRED','请先读取当前正文',409)
        if requested is not None and requested!=canonical['version']:
            raise ApiError('CONTENT_CHANGED','内容已更新，请重新打开正文后重试',409)
        return {'ref':canonical,'content_hash':content_hash,'text':text,'translatable':has_english(text)}

    @staticmethod
    def period(kind,period):
        if kind not in ('daily','weekly','monthly') or not isinstance(period,str) or not re.fullmatch(r'[0-9]{4}-(W[0-9]{2}|[0-9]{2}(-[0-9]{2})?)',period):
            raise ApiError('INVALID_INPUT','期刊参数无效',422)
