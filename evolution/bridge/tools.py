"""预授权任务、可验证成果与本地文件回传接口。"""
import io,json,os,time
from pathlib import Path
from docx import Document
from sirchmunk.knowhub.store import uid,ApiError
from .snapshot import fingerprint

def document(title,blocks,answer=None):
    """先核验实际生成的二进制文件与逐条引文。"""
    if not blocks or not all(x['text'].strip() for x in blocks):
        raise ValueError('NO_EVIDENCE')
    doc=Document()
    doc.add_heading(title,0)
    for b in blocks:
        doc.add_paragraph(b['text'])
        doc.add_paragraph(f"来源 {b['name']} · {b.get('version_id','')} · {b['id']}",style='Caption')
    if answer:
        doc.add_heading('核对结果',1)
        doc.add_paragraph(answer)
    stream=io.BytesIO()
    doc.save(stream)
    check=Document(io.BytesIO(stream.getvalue()))
    if any(check.paragraphs[i*2+1].text!=b['text'] for i,b in enumerate(blocks)):
        raise ValueError('DOCUMENT_VERIFICATION_FAILED')
    return stream.getvalue()

def deliver(client,ledger,title,blocks):
    """回执丢失保留核对状态；调用方提供已绑定的会话传输。"""
    if ledger.get('state') in ('delivery_unknown','sent','sending'):
        return
    if not ledger.get('fileKey'):
        key=client.upload(document(title,blocks))
        if not key:
            raise ValueError('UPLOAD_FAILED')
        ledger.update(state='uploaded',fileKey=key)
    ledger.update(state='sending')
    try:
        receipt=client.send(ledger['fileKey'])
    except TimeoutError:
        ledger.update(state='delivery_unknown')
        return
    ledger.update(state='sent' if receipt else 'delivery_unknown',receipt=receipt)

def saveReport(content,user,target,result):
    """派生成果保留引用，默认不参与后续事实检索。"""
    text,blocks=result
    # 避免跨库或跨目录产生隐式共享。
    lid=target['library_id']
    folder=target.get('folder_id')
    rows=content.visible_source_rows(user,[lid],source_ids=[x['source_id'] for x in blocks])
    allowed={r['id']:r['current_version'] for r in rows if r['folder_id']==folder}
    if not blocks or any(allowed.get(x['source_id'])!=x['version_id'] for x in blocks):
        raise ApiError('SOURCE_UNAVAILABLE','只能在原授权目录中保存报告',403)
    with content.store.tx() as db:
        report=content.upload(user,lid,target['title']+'.md',text.encode(),folder_id=folder,force_copy=True,generate_wiki=False)
        refs=[dict(source=b['source_id'],version=b['version_id'],block=b['id']) for b in blocks]
        db.execute("INSERT INTO kh_source_origins VALUES(?,'generated',?,?)",(report['id'],target.get('trace',''),json.dumps(refs)))
    return dict(report,origin='generated',source_id=report['id'])

class Tasks:
    """参数化工具策略由后端注入，消息不具备配置权限。"""
    def __init__(self,store,policy):
        self.store,self.policy=store,policy

    def authorize(self,actor,message):
        """身份、租户、会话与工具版本必须同时匹配。"""
        if not self.policy or actor['id']!=self.policy['owner']:
            raise ApiError('FORBIDDEN','未配置此操作者',403)
        if any(not self.policy.get(k) or message.get(k)!=self.policy[k] for k in ('tenant','app','chat','sender')):
            raise ApiError('FORBIDDEN','接收会话不匹配',403)
        self.store.authorize(self.store.current_user(actor),self.policy['library'],'upload')

    def submit(self,actor,message):
        """重连使用同一 ID，补充确认不能创建新任务。"""
        self.authorize(actor,message)
        if not message.get('messageId') or not message.get('query','').strip() or message['query'].strip()=='确认':
            raise ApiError('INTENT_REQUIRED','请补充已有任务标识',422)
        key=(self.policy['app'],message['messageId'])
        self.store.execute("""INSERT INTO kh_task_runs(id,owner_id,provider,app_id,external_id,conversation_id,intent)
            VALUES(?,?,'feishu',?,?,?,?::jsonb) ON CONFLICT DO NOTHING""",
            (uid('task'),actor['id'],*key,self.policy['chat'],json.dumps(message)))
        row=self.store.one("""SELECT id FROM kh_task_runs WHERE provider='feishu' AND app_id=? AND external_id=?
            AND owner_id=? AND conversation_id=?""",(*key,actor['id'],self.policy['chat']))
        if not row:
            raise ApiError('CONFLICT','消息已绑定其他主体',409)
        return row['id']

    def lease(self,actor,task):
        """租约令牌用于阻止停顿后恢复的旧进程提交。"""
        token=uid('lease')
        row=self.store.one("""UPDATE kh_task_runs SET state='running',lease_id=?,lease_until=now()+interval '120 seconds',
            attempts=attempts+1 WHERE id=? AND owner_id=? AND state IN ('accepted','retry_scheduled','waiting_dependency')
            RETURNING *""",(token,task,actor['id']))
        if not row:
            raise ApiError('TASK_BUSY','任务无法重复领取',409)
        self.authorize(actor,row['intent'])
        return row

    def save(self,row,state,checkpoint):
        """校验租约并持久化进度。"""
        result=self.store.one("""UPDATE kh_task_runs SET checkpoint=?::jsonb,state=?,lease_until=now()+interval '120 seconds'
          WHERE id=? AND state='running' AND lease_id=? AND lease_until>now() RETURNING id""",
          (json.dumps(checkpoint),state,row['id'],row['lease_id']))
        if not result:
            raise ApiError('LEASE_LOST','任务已转移',409)

    def remember(self,actor,row):
        """只从已验证成功的任务派生模板，不记录上次文件名或参数。"""
        spec={'required':['query'],'tools':['knowledge.search','document.generate'],'postcondition':'docxVerified'}
        saved=self.store.one("""INSERT INTO kh_skill_versions(id,owner_id,tool_version,template,status)
            SELECT ?,owner_id,?,?::jsonb,'validated' FROM kh_task_runs
            WHERE id=? AND owner_id=? AND state='succeeded' AND (checkpoint->>'docxVerified')='true' RETURNING id""",
            (uid('skill'),self.policy['toolVersion'],json.dumps(spec),row['id'],actor['id']))
        if not saved:
            raise ApiError('INVALID_SKILL','任务未通过校验',409)
        return saved['id']

    def bind(self,actor,skill,message):
        """每次使用都以新参数及当前策略重新求值。"""
        self.authorize(actor,message)
        row=self.store.one("SELECT * FROM kh_skill_versions WHERE id=? AND owner_id=?",(skill,actor['id']))
        if not row or row['tool_version']!=self.policy['toolVersion'] or row['status']!='validated':
            raise ApiError('STALE_SKILL','工具已升级，请重新验证',409)
        if not set(row['template']['tools'])<=set(self.policy['tools']) or not message.get('query'):
            raise ApiError('FORBIDDEN','技能权限或参数不足',403)
        return dict(row['template'],query=message['query'])

class Receipt(dict):
    """上传和发送分别提交检查点，不把未知回执视为失败重试。"""
    def __init__(self,store,row):
        self.store,self.task=store,row['id']
        store.execute("INSERT INTO kh_delivery_outbox(task_id,destination) VALUES(?,?) ON CONFLICT DO NOTHING",
                      (self.task,row['conversation_id']))
        item=store.one('SELECT * FROM kh_delivery_outbox WHERE task_id=?',(self.task,))
        super().__init__(state=item['state'],fileKey=item['file_key'],receipt=item['receipt'])

    def update(self,**values):
        """先抢占写入意图，外部调用失败后不丢回执。"""
        before=self['state']
        super().update(**values)
        saved=self.store.one("""UPDATE kh_delivery_outbox SET state=?,file_key=?,receipt=? WHERE task_id=? AND state=?
            RETURNING task_id""",(self['state'],self['fileKey'],self.get('receipt'),self.task,before))
        if not saved:
            raise ApiError('DELIVERY_CONFLICT','请核对投递状态',409)
