"""Application service for frozen, user-scoped language tasks."""
import asyncio
import copy
import json
import time
from time import monotonic
import uuid

from ..secrets import decrypt_key, encrypt_key
from ..store import ApiError
from .resolver import ContentResolver, digest
from .storage import LanguageStorage, packed
from .text import translate_protected_slots, translate_document, speech_segments, RULES_VERSION
from . import providers


DEFAULT_CONFIG = {
    'version': 1,
    'translation': {'enabled': False, 'provider': 'openai', 'endpoint': '', 'model': '', 'reasoning_effort': '', 'key_cipher': '', 'timeout_seconds': 90},
    'speech': {'enabled': False, 'endpoint': '', 'engine': '', 'voice': '', 'key_cipher': '', 'format': 'wav', 'speed': 1, 'timeout_seconds': 90},
    'limits': {'max_chars': 50000, 'max_pending': 20, 'max_queue': 200, 'per_user_per_minute': 20, 'segment_chars': 500, 'first_segment_chars': 120, 'translation_batch_chars': 3000, 'first_translation_chars': 600, 'cache_days': 7, 'max_audio_mb': 100, 'max_task_seconds': 600},
}


class LanguageService:
    def __init__(self, store, resolver=None):
        self.store=store
        self.resolver=resolver or ContentResolver(store)
        self.storage=LanguageStorage(store.root)

    def admin(self,user):
        user=self.resolver.actor(user)
        self.store.require_admin(user)
        return user

    def config(self,user):
        self.admin(user)
        value=self.storage.get_config(DEFAULT_CONFIG)
        for kind in ('translation','speech'):
            value[kind]['has_key']=bool(value[kind].pop('key_cipher',''))
        value['worker']=self.storage.worker_status()
        return value

    def save_config(self,user,patch):
        user=self.admin(user)
        if not isinstance(patch,dict) or set(patch)-{'translation','speech','limits'}:
            raise ApiError('LANGUAGE_CONFIG_INVALID','语言配置格式无效',422)
        # Serialize read-modify-write across processes to preserve credential edits.
        with self.storage.tx() as db:
            row=db.execute('SELECT value FROM config WHERE id=1').fetchone()
            value=self.storage.get_config(DEFAULT_CONFIG)
            for kind in ('translation','speech'):
                edit=patch.get(kind,{})
                allowed=set(DEFAULT_CONFIG[kind])-{'key_cipher'}|{'api_key','clear_key'}
                if not isinstance(edit,dict) or set(edit)-allowed:
                    raise ApiError('LANGUAGE_CONFIG_INVALID','语言配置包含未知字段',422)
                config=value[kind]
                for name,item in edit.items():
                    if name in ('api_key','clear_key'): continue
                    if name=='enabled':
                        if type(item) is not bool: raise ApiError('LANGUAGE_CONFIG_INVALID','启用状态必须为布尔值',422)
                    elif name in ('timeout_seconds','speed'):
                        lo,hi=(5,300) if name=='timeout_seconds' else (0.25,4)
                        if type(item) not in (int,float) or not lo<=item<=hi: raise ApiError('LANGUAGE_CONFIG_INVALID','超时或语速超出范围',422)
                    elif not isinstance(item,str) or len(item)>2048 or any(ord(c)<32 for c in item):
                        raise ApiError('LANGUAGE_CONFIG_INVALID','配置文字格式无效',422)
                    config[name]=item.strip() if isinstance(item,str) else item
                if 'clear_key' in edit and type(edit['clear_key']) is not bool:
                    raise ApiError('LANGUAGE_CONFIG_INVALID','清除密钥参数无效',422)
                key=edit.get('api_key','')
                if not isinstance(key,str) or len(key)>8192 or any(ord(c)<32 for c in key):
                    raise ApiError('LANGUAGE_CONFIG_INVALID','密钥格式无效',422)
                if edit.get('clear_key'): config['key_cipher']=''
                elif key.strip(): config['key_cipher']=encrypt_key(self.store,key.strip())
                if config.get('endpoint'): config['endpoint']=providers.validate_endpoint(config['endpoint'])
            if value['translation'].get('reasoning_effort','') not in ('','low','medium','high'):
                raise ApiError('LANGUAGE_CONFIG_INVALID','推理强度须为默认、low、medium 或 high',422)
            if value['translation']['provider']!='openai':
                raise ApiError('LANGUAGE_CONFIG_INVALID','当前支持 EasyTL OpenAI 翻译适配器',422)
            if value['speech']['format'] not in ('wav','mp3'):
                raise ApiError('LANGUAGE_CONFIG_INVALID','音频格式必须为 WAV 或 MP3',422)
            ranges={'max_chars':(100,200000),'max_pending':(1,100),'max_queue':(1,1000),'per_user_per_minute':(1,100),'segment_chars':(100,2000),'first_segment_chars':(16,500),'translation_batch_chars':(200,6000),'first_translation_chars':(100,2000),'cache_days':(1,30),'max_audio_mb':(1,1024),'max_task_seconds':(30,3600)}
            limits=patch.get('limits',{})
            if not isinstance(limits,dict) or set(limits)-set(ranges): raise ApiError('LANGUAGE_CONFIG_INVALID','任务限额格式无效',422)
            for name,item in limits.items():
                lo,hi=ranges[name]
                if type(item) is not int or not lo<=item<=hi: raise ApiError('LANGUAGE_CONFIG_INVALID','任务限额超出范围',422)
                value['limits'][name]=item
            value['version']+=1
            db.execute('INSERT INTO config VALUES(1,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value',(packed(value),))
        self.store.audit(user,'language.configure','language','config','company',{'version':value['version']})
        return self.config(user)

    def configured(self,config,kind):
        value=config[kind]
        if not value.get('enabled'):
            raise ApiError('LANGUAGE_NOT_CONFIGURED','请管理员在设置中配置并启用翻译或朗读服务',503)
        if kind=='translation' and (not value.get('model') or not value.get('key_cipher')):
            raise ApiError('LANGUAGE_NOT_CONFIGURED','请管理员配置翻译模型与密钥',503)
        if kind=='speech' and not all(value.get(k) for k in ('endpoint','engine','voice')):
            raise ApiError('LANGUAGE_NOT_CONFIGURED','请管理员配置 VoiceStudio 地址、引擎和音色',503)

    async def resolve(self,user,ref):
        snapshot=await self.resolver.resolve(user,ref)
        if len(snapshot['text'])>self.storage.get_config(DEFAULT_CONFIG)['limits']['max_chars']:
            raise ApiError('LANGUAGE_TEXT_TOO_LONG','正文超出处理上限，请选择较小片段',413)
        return snapshot

    async def create(self,user,kind,value,test=False):
        user=self.resolver.actor(user)
        if kind not in ('translation','speech') or not isinstance(value,dict):
            raise ApiError('INVALID_INPUT','语言任务格式无效',422)
        if test:
            self.admin(user)
            text='Open models improve knowledge retrieval.' if kind=='translation' else '欢迎使用 KnowHub 朗读功能。'
            snapshot={'ref':{'kind':'config_test','id':kind,'scope':'body','version':'1'},'text':text,'content_hash':digest(text),'translatable':kind=='translation','test':True}
        else:
            snapshot=await self.resolver.resolve(user,value.get('ref'),require_version=True)
        config=self.storage.get_config(DEFAULT_CONFIG)
        if len(snapshot['text'])>config['limits']['max_chars']:
            raise ApiError('LANGUAGE_TEXT_TOO_LONG','正文超出处理上限，请选择较小片段',413)
        if kind=='translation' and not snapshot['translatable']:
            return {'task_id':None,'status':'unchanged','ref':snapshot['ref'],'content_hash':snapshot['content_hash'],'text':snapshot['text'],'complete':True}
        self.configured(config,kind)
        if kind=='speech':
            variant=value.get('text_variant','original')
            if variant not in ('original','translation'):
                raise ApiError('INVALID_INPUT','朗读版本无效',422)
            snapshot['text_variant']=variant
            if variant=='translation':
                translation_id=value.get('translation_id')
                if not isinstance(translation_id,str): raise ApiError('INVALID_INPUT','请先完成翻译',422)
                translation=self.owned(user,translation_id)
                frozen=json.loads(translation['snapshot'])
                if translation['kind']!='translation' or translation['status']!='ready' or frozen['ref']!=snapshot['ref'] or frozen['content_hash']!=snapshot['content_hash']:
                    raise ApiError('TRANSLATION_MISMATCH','译文与当前正文不匹配，请重新翻译',409)
                snapshot['translation_id']=translation_id
                snapshot['speech_text']=json.loads(translation['result'])['text']
                if len(snapshot['speech_text'])>config['limits']['max_chars']:
                    raise ApiError('LANGUAGE_TEXT_TOO_LONG','译文超出朗读上限，请选择较小片段',413)
        key=digest(packed({'kind':kind,'snapshot':snapshot,'config_version':config['version'],'rules_version':RULES_VERSION}))
        if test:
            # A connectivity test must observe this attempt, not reuse an old
            # successful supplier response after that supplier went offline.
            key=digest(key+uuid.uuid4().hex)
        row=self.storage.enqueue(user['id'],kind,key,snapshot,config,config['limits'])
        return self.serialize(row)

    def owned(self,user,task_id):
        user=self.resolver.actor(user)
        row=self.storage.get(task_id)
        if not row or row['user_id']!=user['id']:
            raise ApiError('UNAVAILABLE')
        return row

    async def authorize(self,row):
        user=self.resolver.actor({'id':row['user_id']})
        snapshot=json.loads(row['snapshot'])
        if snapshot.get('test'):
            self.admin(user)
        else:
            await self.resolver.resolve(user,snapshot['ref'],require_version=True)
        return snapshot

    def serialize(self,row):
        snapshot=json.loads(row['snapshot'])
        result=json.loads(row['result'])
        if row['kind']=='translation' and row['status']=='ready':
            result['artifact_id']=row['id']
        usage=json.loads(row.get('usage') or '{}')
        usage.update(cost=None,status=row['status'],source_characters=len(snapshot['text']),
                     duration_ms=round(max(0,row['updated']-row['started'])*1000) if row.get('started') else None)
        return {'task_id':row['id'],'status':row['status'],'ref':snapshot['ref'],'content_hash':snapshot['content_hash'],
                **result,'complete':row['status']=='ready','usage':usage,
                'worker_available':self.storage.worker_status()['available'],
                **({'error':json.loads(row['error'])} if row.get('error') else {})}

    async def task(self,user,task_id):
        row=self.owned(user,task_id)
        await self.authorize(row)
        if row['status']=='running' and row['lease_until']<=time.time():
            return {**self.serialize(row),'status':'interrupted','complete':False,'error':{'code':'LANGUAGE_INTERRUPTED','message':'任务执行中断，请手动重试'}}
        return self.serialize(row)

    async def audio(self,user,artifact_id,index):
        row=self.owned(user,artifact_id)
        if row['kind']!='speech' or row['status'] not in ('running','ready') or (row['status']=='running' and row['lease_until']<=time.time()):
            raise ApiError('UNAVAILABLE')
        await self.authorize(row)
        return self.storage.audio(artifact_id,index)

    async def process_one(self,translate=None,synthesize=None):
        row=self.storage.claim()
        if not row: return False
        task_id,token=row['id'],row['lease_token']
        config=json.loads(row['config'])
        kind=row['kind']
        deadline=monotonic()+config['limits'].get('max_task_seconds',600)
        def remaining():
            seconds=deadline-monotonic()
            if seconds<=0:
                raise ApiError('LANGUAGE_TASK_TIMEOUT','任务处理超时；已停止后续调用，请缩小正文后手动重试',503)
            return seconds
        async def guard():
            remaining()
            snapshot=await self.authorize(row)
            current=self.storage.get_config(DEFAULT_CONFIG)
            self.configured(current,kind)
            if current['version']!=config['version']:
                raise ApiError('LANGUAGE_CONFIG_CHANGED','服务配置已变更，请重新提交任务',409)
            if not self.storage.heartbeat(task_id,token):
                raise ApiError('LANGUAGE_INTERRUPTED','任务租约已失效，请手动重试',409)
            return snapshot
        async def heartbeat():
            while True:
                await asyncio.sleep(20)
                if not self.storage.heartbeat(task_id,token): return
        pulse=asyncio.create_task(heartbeat())
        try:
            snapshot=await guard()
            provider_config=dict(config[kind])
            provider_config['api_key']=decrypt_key(self.store,provider_config.pop('key_cipher',''))
            if kind=='translation':
                loop=asyncio.get_running_loop()
                def checked_translate(text):
                    asyncio.run_coroutine_threadsafe(guard(),loop).result()
                    self.storage.record_call(task_id,token,sum(map(len,text)) if isinstance(text,list) else len(text),started=True)
                    provider_config['timeout_seconds']=min(config[kind]['timeout_seconds'],remaining())
                    provider=translate or (providers.translate_batch if isinstance(text,list) else providers.translate)
                    try:
                        result=provider(text,provider_config)
                    except ApiError as exc:
                        if translate or not isinstance(text,list) or exc.code!='LANGUAGE_INVALID_RESULT': raise
                        # The batch returned an observed malformed structure, not
                        # an uncertain transport failure. Recover its small units
                        # individually, with every extra call metered and bounded
                        # by the same task deadline. Already published text stays.
                        return [checked_translate(value) for value in text]
                    self.storage.record_call(task_id,token,0,output_chars=sum(map(len,result)) if isinstance(result,list) else len(result) if isinstance(result,str) else 0)
                    asyncio.run_coroutine_threadsafe(guard(),loop).result()
                    return result
                repair=checked_translate if translate else lambda value: translate_protected_slots(value,checked_translate)
                def publish_partial(result):
                    asyncio.run_coroutine_threadsafe(guard(),loop).result()
                    if len(result['text'])>config['limits']['max_chars']:
                        raise ApiError('LANGUAGE_TEXT_TOO_LONG','翻译结果超出配置上限，请选择较小片段',413)
                    if not self.storage.publish(task_id,token,result,ready=False):
                        raise ApiError('LANGUAGE_INTERRUPTED','任务租约已失效，请手动重试',409)
                result=await asyncio.to_thread(translate_document,snapshot['text'],repair,
                    translate_batch=None if translate else checked_translate,
                    batch_chars=config['limits'].get('translation_batch_chars',3000),
                    first_batch_chars=config['limits'].get('first_translation_chars',600),
                    on_progress=publish_partial)
                if len(result['text'])>config['limits']['max_chars']:
                    raise ApiError('LANGUAGE_TEXT_TOO_LONG','翻译结果超出配置上限，请选择较小片段',413)
                await guard()
                self.storage.publish(task_id,token,result,ready=True)
            else:
                segments=speech_segments(snapshot.get('speech_text',snapshot['text']),config['limits']['segment_chars'],
                    first_chars=config['limits'].get('first_segment_chars',120))
                if not segments: raise ApiError('CONTENT_EMPTY','正文没有可朗读的文字',409)
                result={'artifact_id':task_id,'segments':[],'complete':False}
                for index,text in enumerate(segments):
                    await guard()
                    self.storage.record_call(task_id,token,len(text),started=True)
                    provider_config['timeout_seconds']=min(config[kind]['timeout_seconds'],remaining())
                    blob,mime=await asyncio.to_thread(synthesize or providers.synthesize,text,provider_config)
                    if not isinstance(blob,bytes) or not blob or len(blob)>20*1024*1024 or mime not in ('audio/wav','audio/mpeg'):
                        raise ApiError('LANGUAGE_INVALID_RESULT','朗读服务返回的音频无效',502)
                    await guard()
                    result['segments'].append({'index':index,'url':f'/api/kh/language/audio/{task_id}/{index}','mime':mime})
                    result['complete']=index==len(segments)-1
                    if not self.storage.publish(task_id,token,result,ready=result['complete'],audio=(index,blob,mime),max_audio_bytes=config['limits']['max_audio_mb']*1024*1024):
                        break
        except asyncio.CancelledError:
            # An in-flight external request may still complete. Leave the lease
            # to expire; a second process marks it interrupted without retrying.
            raise
        except Exception as exc:
            error={'code':exc.code,'message':exc.message} if isinstance(exc,ApiError) else {'code':'LANGUAGE_FAILED','message':'语言任务未完成，请检查服务配置后手动重试'}
            self.storage.fail(task_id,token,error)
        finally:
            pulse.cancel()
            try: await pulse
            except asyncio.CancelledError: pass
        return True
