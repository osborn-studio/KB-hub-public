"""Bounded, redacted operational events. No prompts, keys or provider response bodies."""
import json
import re
from fastapi import Request
from .identity import get_user
from .store import ApiError


def redact(value):
    value = re.sub(r'https?://\S+', '[地址已隐藏]', str(value))
    value = re.sub(r'(?i)\bBearer\s+\S+|\bsk-[\w-]+', '[密钥已隐藏]', value)
    value = re.sub(r'(?i)(api[_-]?key|token|password|authorization|cookie)\s*[:=]\s*[^\s,;]+', r'\1=[已隐藏]', value)
    return value[:1000]


def register(app, store):
    # Preserve the fact of pre-upgrade failures without inventing their missing cause.
    for row in store.all("SELECT u.*,m.conversation_id FROM usage u LEFT JOIN kh_messages m ON m.id=u.task_id WHERE u.status IN ('failed','interrupted') AND NOT EXISTS (SELECT 1 FROM kh_runtime_logs l WHERE l.call_id=u.call_id) ORDER BY u.created_at DESC LIMIT 100"):
        store.runtime_log('model','error','HISTORICAL_MODEL_FAILURE','历史模型调用失败；旧版本未记录具体原因，可重新尝试获取诊断。',
            log_id='legacy_'+row['id'],created_at=row['completed_at'] or row['created_at'],task_id=row['task_id'],call_id=row['call_id'],conversation_id=row['conversation_id'],
            details={'model':row['model'],'purpose':row['purpose']})

    @app.get('/api/kh/runtime-logs')
    async def logs(request: Request, level: str = '', component: str = '', q: str = '', page: int = 1):
        store.require_admin(get_user(request))
        if level not in ('','info','warning','error') or component not in ('','model','chat','files','ocr','api','system') or not 1 <= page <= 2000 or len(q)>200:
            raise ApiError('INVALID_INPUT','日志筛选参数无效',422)
        where, args = [], []
        for key,value in [('level',level),('component',component)]:
            if value:
                where.append(f'{key}=?'); args.append(value)
        if q:
            where.append('(instr(message,?)>0 OR instr(code,?)>0 OR instr(COALESCE(task_id,\'\'),?)>0 OR instr(COALESCE(conversation_id,\'\'),?)>0 OR instr(id,?)>0)')
            args.extend([q]*5)
        condition=' WHERE '+' AND '.join(where) if where else ''
        total=store.one('SELECT COUNT(*) AS n FROM kh_runtime_logs'+condition,args)['n']
        rows=store.all('SELECT * FROM kh_runtime_logs'+condition+' ORDER BY created_at DESC,id DESC LIMIT 50 OFFSET ?',(*args,(page-1)*50))
        for row in rows:
            row['details']=json.loads(row.pop('details_json'))
        return {'data':{'items':rows,'total':total,'page':page,'page_size':50}}
