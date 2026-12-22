"""Single-writer snapshots and ACL adapter; all edits execute in OWLAPI."""
from __future__ import annotations
import hashlib
import json
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from functools import lru_cache
from pathlib import Path
from rdflib import RDF, URIRef
from rdflib.namespace import OWL
from ..store import ApiError, now, uid
from .engine import Engine
from .model import NS, METRIC_KEYS, FORMULAS, decimal, graph
from .views import ReadViews, text, uri
from .display import display_text

def digest(value):
    return hashlib.sha256(json.dumps(value,ensure_ascii=False,sort_keys=True,default=str).encode()).hexdigest()

@lru_cache(maxsize=4)
def template(kind):
    files={'harris-mini':'harris-mini-template.ttl','restaurant':'restaurant-template.ttl','fibo-mini':'fibo-mini-template.ttl'}
    return Path(__file__).with_name(files[kind]).read_text('utf-8') if kind in files else ''

@lru_cache(maxsize=32)
def model_template(body):
    g=graph();g.parse(data=body,format='turtle')
    if (URIRef('https://example.org/knowhub/harris-mini/'),RDF.type,OWL.Ontology) in g:return 'harris-mini'
    if (URIRef('https://example.org/knowhub/fibo-mini/'),RDF.type,OWL.Ontology) in g:return 'fibo-mini'
    if (NS.PnLRecord,RDF.type,OWL.Class) in g:return 'restaurant'
    return 'blank'

class OntologyService(ReadViews):
    def __init__(self,store):
        self.store=store;self.engine=Engine()
        store.execute('''CREATE TABLE IF NOT EXISTS kh_ontology_models_v2(
          id TEXT PRIMARY KEY,name TEXT NOT NULL,owner_id TEXT NOT NULL,library_id TEXT,
          revision INTEGER NOT NULL,body TEXT NOT NULL,sha256 TEXT NOT NULL,
          editable INTEGER NOT NULL,synthetic INTEGER NOT NULL,axioms INTEGER NOT NULL,
          created_at TEXT NOT NULL,updated_at TEXT NOT NULL)''')
        store.execute('''CREATE TABLE IF NOT EXISTS kh_ontology_snapshots(
          model_id TEXT NOT NULL,revision INTEGER NOT NULL,body TEXT NOT NULL,sha256 TEXT NOT NULL,
          actor_id TEXT NOT NULL,operation TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(model_id,revision))''')
        store.execute('''CREATE TABLE IF NOT EXISTS kh_ontology_idempotency(
          actor_id TEXT NOT NULL,scope TEXT NOT NULL,key TEXT NOT NULL,request_hash TEXT NOT NULL,
          response TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(actor_id,scope,key))''')
        store.execute('CREATE TABLE IF NOT EXISTS kh_ontology_demo_owners(owner_id TEXT PRIMARY KEY,model_id TEXT NOT NULL)')
        store.execute('CREATE TABLE IF NOT EXISTS kh_ontology_learning_owners(owner_id TEXT PRIMARY KEY,model_id TEXT NOT NULL)')

    def actor(self,user):
        current=self.store.one('SELECT * FROM users WHERE id=?',(user['id'],))
        if not current or not current['active']:raise ApiError('FORBIDDEN','当前账户不可用',403)
        return current

    def access(self,user,row,action='read'):
        if not row:raise ApiError('UNAVAILABLE')
        user=self.actor(user)
        if row['library_id']:result=self.store.authorize(user,row['library_id'],action)
        elif row['owner_id']==user['id']:result={'read':True,'edit':True}
        else:raise ApiError('UNAVAILABLE')
        return {**result,'edit':bool(result.get('edit')) and bool(row['editable'])}

    def row(self,user,mid,action='read'):
        row=self.store.one('SELECT * FROM kh_ontology_models_v2 WHERE id=?',(mid,))
        permissions=self.access(user,row,action)
        if action=='edit' and not permissions['edit']:raise ApiError('READ_ONLY','导入本体为只读；请新建受控模型进行编辑',403)
        return row

    def load(self,user,mid):
        row=self.row(user,mid)
        if hashlib.sha256(row['body'].encode()).hexdigest()!=row['sha256']:raise ApiError('SNAPSHOT_ERROR','本体快照完整性检查失败',503)
        g=graph();g.parse(data=row['body'],format='turtle')
        return row,g

    def public(self,user,row):
        result={k:row[k] for k in ('id','name','library_id','revision','created_at','updated_at','sha256','axioms')}
        result['name']=display_text(row['name'])
        kind=model_template(row['body'])
        return {**result,'template':kind,'permissions':self.access(user,row),'readOnly':not bool(row['editable']),
                'isSynthetic':bool(row['synthetic']),'dataNature':'演示数据' if row['synthetic'] else '性质待确认',
                'engine':'OWLAPI 5.1.16','industry':{'restaurant':'餐饮行业','fibo-mini':'金融基础','harris-mini':'金融基础'}.get(kind,'待确认')}

    def listing(self,user):
        self.actor(user);result=[]
        for row in self.store.all('SELECT * FROM kh_ontology_models_v2 ORDER BY updated_at DESC'):
            try:result.append(self.public(user,row))
            except ApiError as e:
                if e.status not in (403,404):raise
        return result

    def auth_version(self,user,lib):
        actor=self.actor(user);actor.pop('password_hash',None);values={'actor':actor}
        if lib:
            self.store.authorize(actor,lib,'edit')
            values.update(library=self.store.one('SELECT * FROM libraries WHERE id=?',(lib,)),
                          grants=self.store.all('SELECT * FROM grants WHERE library_id=? ORDER BY id',(lib,)),
                          departments=self.store.all('SELECT * FROM departments ORDER BY id'))
        return digest(values)

    def cached(self,user,scope,key,data):
        if not key:return None
        text(key,'幂等键',128)
        row=self.store.one('SELECT * FROM kh_ontology_idempotency WHERE actor_id=? AND scope=? AND key=?',(user['id'],scope,key))
        if not row:return None
        if (datetime.now(timezone.utc)-datetime.fromisoformat(row['created_at'])).total_seconds()>86400:
            self.store.execute('DELETE FROM kh_ontology_idempotency WHERE actor_id=? AND scope=? AND key=?',(user['id'],scope,key));return None
        if row['request_hash']!=digest(data):raise ApiError('IDEMPOTENCY_CONFLICT','同一幂等键已用于不同内容',409)
        return json.loads(row['response'])

    def remember(self,user,scope,key,data,result):
        if key:self.store.execute('INSERT INTO kh_ontology_idempotency VALUES(?,?,?,?,?,?)',
            (user['id'],scope,key,digest(data),json.dumps(result,ensure_ascii=False),now()))

    def create(self,user,data,imported=None,key=None):
        name=text(data.get('name'),'本体名称');lib=data.get('library_id') or None
        if lib:lib=text(lib,'知识库标识')
        kind=data.get('template','blank')
        if kind not in ('blank','restaurant','fibo-mini','harris-mini'):raise ApiError('INVALID_INPUT','请选择金融基础、餐饮示例或空白本体',422)
        version=self.auth_version(user,lib);cached=self.cached(user,'create',key,data)
        if cached:self.row(user,cached['id']);return cached
        candidate=self.engine.run(imported if imported is not None else template(kind))
        mid=uid('ontology')
        with self.store.tx():
            if version!=self.auth_version(user,lib):raise ApiError('AUTH_CHANGED','权限已变化，请刷新后重试',409)
            cached=self.cached(user,'create',key,data)
            if cached:return cached
            stamp=now()
            self.store.execute('INSERT INTO kh_ontology_models_v2 VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
                (mid,name,user['id'],lib,1,candidate['content'],candidate['sha256'],int(candidate['editable'] and imported is None),int(kind in ('restaurant','fibo-mini','harris-mini') and imported is None),candidate['axioms'],stamp,stamp))
            self.store.execute('INSERT INTO kh_ontology_snapshots VALUES(?,?,?,?,?,?,?)',(mid,1,candidate['content'],candidate['sha256'],user['id'],'import' if imported is not None else 'create',stamp))
            self.store.audit(user,'ontology.create','ontology',mid,'company' if lib else 'personal',{'template':kind,'revision':1})
            result=self.public(user,self.row(user,mid));self.remember(user,'create',key,data,result)
        return result

    def ensure_demo(self,user):
        self.actor(user)
        known=self.store.one('SELECT model_id FROM kh_ontology_learning_owners WHERE owner_id=?',(user['id'],))
        if known:
            current=self.row(user,known['model_id'])
            if model_template(current['body'])=='harris-mini':return self.public(user,current)
        # Change the learning entry only; existing models and their snapshots stay intact.
        result=self.create(user,{'name':'金融基础本体 Mini','template':'harris-mini'},key='foundation-mini-demo-v1')
        with self.store.tx():
            self.actor(user)
            current=self.store.one('SELECT model_id FROM kh_ontology_learning_owners WHERE owner_id=?',(user['id'],))
            if current and model_template(self.row(user,current['model_id'])['body'])=='harris-mini':
                return self.public(user,self.row(user,current['model_id']))
            self.store.execute('INSERT INTO kh_ontology_learning_owners VALUES(?,?) ON CONFLICT(owner_id) DO UPDATE SET model_id=excluded.model_id',(user['id'],result['id']))
        return result

    def mutate(self,user,mid,data,key=None):
        if type(data.get('revision')) is not int:raise ApiError('INVALID_INPUT','请提供当前本体版本',422)
        row=self.row(user,mid,'edit');version=self.auth_version(user,row['library_id']);cached=self.cached(user,mid,key,data)
        if cached:return cached
        if row['revision']!=data['revision']:raise ApiError('VERSION_CONFLICT','本体已有更新，请刷新后重试',409)
        op=data.get('operation')
        if op not in ('class','object_property','data_property','instance','rename','relation','value','finance_record'):raise ApiError('INVALID_INPUT','不支持的建模操作',422)
        if data.get('predicate') in (str(NS.isSynthetic),str(NS.dataset)):raise ApiError('PROTECTED_FIELD','数据性质和数据集归属不能直接修改',422)
        edit=self.finance_edit(row,data) if op=='finance_record' else dict(data)
        candidate=self.engine.run(row['body'],'edit',edit)
        with self.store.tx():
            current=self.row(user,mid,'edit')
            if version!=self.auth_version(user,current['library_id']):raise ApiError('AUTH_CHANGED','权限已变化，请刷新后重试',409)
            cached=self.cached(user,mid,key,data)
            if cached:return cached
            if current['revision']!=row['revision']:raise ApiError('VERSION_CONFLICT','本体已有更新，请刷新后重试',409)
            rev=row['revision']+1;stamp=now()
            self.store.execute('UPDATE kh_ontology_models_v2 SET body=?,sha256=?,axioms=?,revision=?,updated_at=? WHERE id=? AND revision=?',(candidate['content'],candidate['sha256'],candidate['axioms'],rev,stamp,mid,row['revision']))
            self.store.execute('INSERT INTO kh_ontology_snapshots VALUES(?,?,?,?,?,?,?)',(mid,rev,candidate['content'],candidate['sha256'],user['id'],op,stamp))
            self.store.audit(user,'ontology.edit','ontology',mid,'company' if row['library_id'] else 'personal',{'operation':op,'revision':rev})
            result={'model':self.public(user,self.row(user,mid)),'entity_id':candidate['entity_id']};self.remember(user,mid,key,data,result)
        return result

    def finance_edit(self,row,data):
        if not row['synthetic'] or model_template(row['body'])!='restaurant':raise ApiError('INVALID_INPUT','请在餐饮演示本体中录入损益',422)
        if data.get('store_id'):uri(data['store_id'])
        else:text(data.get('new_store_label'),'门店名称')
        text(data.get('period'),'月份',7)
        values=data.get('amounts')
        if not isinstance(values,dict):raise ApiError('INVALID_INPUT','请填写完整损益输入',422)
        amounts={}
        try:
            for k in METRIC_KEYS[:9]+['nonop_income','nonop_expense','special']:
                raw=str(values[k])
                if len(raw)>40:raise ValueError()
                v=decimal(raw)
                if abs(v)>Decimal('1000000000000') or v!=v.quantize(Decimal('.01')):raise ValueError()
                amounts[k]=v
        except (KeyError,ValueError,ArithmeticError):raise ApiError('INVALID_INPUT','请完整填写金额，最多两位小数且绝对值不超过一万亿元；缺失不补零',422)
        amounts['operating']=amounts['revenue']-sum(amounts[k] for k in METRIC_KEYS[1:9])
        amounts['ordinary']=amounts['operating']+amounts['nonop_income']-amounts['nonop_expense']
        amounts['tax']=(max(amounts['ordinary'],Decimal(0))*Decimal('.15')).quantize(Decimal('.01'),rounding=ROUND_HALF_UP)
        amounts['net']=amounts['ordinary']-amounts['special']-amounts['tax']
        sample=json.loads(Path(__file__).with_name('restaurant-sample.json').read_text('utf-8'))
        labels=dict(zip(METRIC_KEYS,sample['records'][0]['amounts'].keys()))
        return {**data,'label':text(data.get('label','手工录入的餐饮模拟损益')),
                'amounts':{k:format(v,'.2f') for k,v in amounts.items()},'labels':labels,'formulas':FORMULAS}

    def export(self,user,mid,fmt):
        row=self.row(user,mid);result=self.engine.run(row['body'],'export_xml') if fmt=='xml' else {'content':row['body']}
        with self.store.tx():
            self.row(user,mid);self.store.audit(user,'ontology.export','ontology',mid,'company' if row['library_id'] else 'personal',{'format':fmt,'revision':row['revision']})
        return result['content']
