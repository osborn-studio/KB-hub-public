"""消息边界与业务工作流分离。本机接收器不具备外发能力。"""
import asyncio
import hashlib
import json
import time

from sirchmunk.knowhub.store import ApiError
from .answers import Gateway
from .experience import record
from .snapshot import fingerprint
from .tools import Receipt, Tasks, document


class LocalRoom:
    """使用明确提供的附件和链接快照。不会访问互联网或飞书。"""
    def __init__(self, target, inputs):
        self.target = target
        self.inputs = inputs
        self.files = {}
        self.deliveries = []

    def read(self, name):
        """链接只允许命中预置的本地快照。"""
        if name not in self.inputs:
            raise ApiError('MISSING_RESOURCE', '未提供该资源的本地副本', 422)
        return self.inputs[name]

    def upload(self, data):
        """以内容哈希为本地文件标识。"""
        key = hashlib.sha256(data).hexdigest()
        self.files[key] = data
        return key

    def send(self, key):
        """回执只用于当前进程的本地验收。"""
        self.deliveries.append(self.files[key])
        return 'local-' + key


class Workflow:
    """服务端绑定收件人和可用工具，断点持久化到 PostgreSQL。"""
    required = ['source.import', 'knowledge.search', 'document.generate', 'room.reply']

    def __init__(self, app, user, policy, room):
        self.tasks = Tasks(app.state.store, policy)
        self.content = app.state.content
        self.facade = app.state.chat.search_adapter
        self.room, self.user = room, user

    def check(self, message):
        """所有动作前重新验证策略和目标。"""
        policy = self.tasks.policy
        self.tasks.authorize(self.user, message)
        if (self.room.target != policy['chat'] or policy.get('toolVersion') != 'v1'
                or not set(self.required).issubset(policy.get('tools', []))):
            raise ApiError('POLICY_DENIED', '回传目标或允许的工具已变化', 403)

    def completed(self, row, step, result):
        """步骤审计与检查点同事务提交。重试保留首次完成的结果。"""
        self.tasks.store.execute("""INSERT INTO kh_tool_calls(task_id,step_id,attempt_id,state,result)
           VALUES(?,?,?,'succeeded',?::jsonb) ON CONFLICT DO NOTHING""",
           (row['id'],step,str(row['attempts']),json.dumps(result)))

    async def ready(self, sid):
        """在无后台线程的演练环境中也执行原生解析队列。"""
        for _ in range(40):
            row = self.content.source(self.user, sid)
            if row['current_version']:
                return row['current_version']
            if not await self.content.process_one('source'):
                await asyncio.sleep(.1)
        raise ApiError('NOT_READY', '资料尚未就绪', 409)

    async def intake(self, row, progress):
        """同一事件重试不重复上传，不能把同名文件当成同一版本。"""
        message = row['intent']
        files = message.get('files', []) + message.get('links', [])
        if not 1 <= len(files) <= 10:
            raise ApiError('INVALID_FILES', '请选择 1 至 10 份资料', 422)
        versions = progress.setdefault('versions', {})
        for i, key in enumerate(files):
            self.check(message)
            inputs = progress.setdefault('inputs', [])
            if i == len(inputs):
                name, data = self.room.read(key)
                with self.tasks.store.tx():
                    result = self.content.upload(self.user, self.tasks.policy['library'], name, data,
                        key=f"{row['id']}-{i}", force_copy=True, generate_wiki=False)
                    inputs.append(result['id'])
                    self.tasks.save(row, 'running', progress)
            sid = inputs[i]
            version = await self.ready(sid)
            if versions.setdefault(sid, version) != version:
                raise ApiError('STALE_INPUT', '资料版本已改变', 409)
            self.tasks.save(row, 'running', progress)
        self.completed(row,'source.import',dict(versions=versions))

    def validate(self, row, progress):
        """防止依赖失效后重放成功结果或回传旧文件。"""
        self.check(row['intent'])
        scope = dict(library_ids=[self.tasks.policy['library']], source_ids=list(progress['versions']))
        current = self.facade.sources(self.user, scope)
        if {k:v[0] for k,v in current.items()} != progress['versions']:
            raise ApiError('SOURCE_UNAVAILABLE', '任务来源已失效', 403)
        return scope

    async def plan(self, row, progress):
        """仅允许固定的工作流。模型缺席时由已预授权的模板执行。"""
        if progress.get('steps'):
            return
        steps = self.required
        skill=self.tasks.store.one("""SELECT id FROM kh_skill_versions WHERE owner_id=? AND tool_version=?
            AND status='validated' ORDER BY created_at DESC LIMIT 1""",(self.user['id'],self.tasks.policy['toolVersion']))
        if skill:
            template=self.tasks.bind(self.user,skill['id'],row['intent'])
            if template['tools']!=steps[1:3] or template['postcondition']!='docxVerified':
                raise ApiError('STALE_SKILL','技能与工具不匹配',409)
            progress.update(skill=skill['id'],reused=True)
        elif self.facade.gateway:
            model = Gateway(self.facade.gateway, self.user, row['id'], lambda:self.check(row['intent']))
            proposal, _ = await model('planner', dict(query=row['intent']['query'],
                instruction='导入收件资料、查询、生成 Word，回传到本地模拟群。按顺序选用下列全部工具。', tools=steps))
            if proposal.get('steps') != steps:
                raise ApiError('PLAN_REJECTED', '所需操作超出模板', 409)
        progress.setdefault('reused',False)
        progress['steps'] = steps
        self.tasks.save(row, 'running', progress)

    async def compose(self, row, progress):
        """引用原件和答案一起写入 Word，成果默认排除出知识来源。"""
        scope = self.validate(row, progress)
        query = row['intent']['query']
        start = time.monotonic()
        result = await self.facade.find(self.user, scope, query, row['id'])
        evidence = result.pop('evidence')
        if not evidence:
            raise ApiError('NO_EVIDENCE', '缺少可核验的原文', 409)
        answer = await self.facade.answer(self.user, scope, query, evidence, result)
        self.validate(row, progress)
        if result.get('answerStatus')=='no_evidence':
            raise ApiError('NO_EVIDENCE', '原文不足以支持结论，请核对所选资料', 409)
        refs = [dict(source=b['source_id'], version=b['version_id'], block=b['id']) for b in evidence]
        data = document(query, evidence, answer)
        result['total_duration_ms'] = (time.monotonic()-start)*1000
        with self.tasks.store.tx() as db:
            report = self.content.upload(self.user, self.tasks.policy['library'], '资料核对.docx',
                data, key=row['id']+'-report', force_copy=True, generate_wiki=False)
            db.execute("INSERT INTO kh_source_origins VALUES(?,'generated',?,?)",
                       (report['id'], row['id'], json.dumps(refs)))
            record(self.tasks.store, self.user, query, result, [dict(b,block_id=b['id']) for b in evidence])
            self.completed(row,'knowledge.search',dict(generation=result['generation'],count=len(refs)))
            self.completed(row,'document.generate',dict(report=report['id']))
            progress.update(report=report['id'], docxVerified=True, degraded=result['degraded'],
                            digest=hashlib.sha256(data).hexdigest())
            self.tasks.save(row, 'running', progress)

    async def reply(self, row, progress):
        """只回传落库后读回并校验过的原件，不重复生成文件。"""
        vid = await self.ready(progress['report'])
        store = self.tasks.store
        data = (store.root / store.one('SELECT blob FROM kh_versions WHERE id=?', (vid,))['blob']).read_bytes()
        if hashlib.sha256(data).hexdigest() != progress['digest']:
            raise ApiError('INVALID_FILE', '回传文件已变化', 409)
        ledger = Receipt(store, row)
        if ledger['state'] == 'pending':
            self.validate(row, progress)
            key = self.room.upload(data)
            if not key:
                raise ApiError('UPLOAD_FAILED', '文件未上传', 409)
            ledger.update(state='uploaded', fileKey=key)
        if ledger['state'] == 'uploaded':
            self.validate(row, progress)
            if isinstance(self.room,LocalRoom) and ledger['fileKey'] not in self.room.files:
                # 本地接收器重启后从已核验的原件恢复内存。不会请求外部上传接口。
                if ledger['fileKey'] != progress['digest']:
                    raise ApiError('INVALID_FILE','文件回执不匹配',409)
                self.room.files[ledger['fileKey']]=data
            with store.tx():
                self.tasks.save(row, 'running', progress)
                ledger.update(state='sending')
            try:
                receipt = self.room.send(ledger['fileKey'])
            except (TimeoutError, OSError):
                receipt = None
            ledger.update(state='sent' if receipt else 'delivery_unknown', receipt=receipt)
        progress.update(receipt=ledger['receipt'])
        if ledger['state']!='sent':
            raise ApiError('DELIVERY_UNKNOWN','尚未确认回执，请先核对状态',409)
        with store.tx():
            self.completed(row,'room.reply',dict(receipt=ledger['receipt']))
            self.tasks.save(row, 'succeeded', progress)
        if not progress.get('skill'):
            # 成果和回执已经提交，技能提炼失败不能改变任务的成功状态。
            try:
                with store.tx():
                    skill=self.tasks.remember(self.user,row)
                    store.execute("""UPDATE kh_task_runs SET checkpoint=checkpoint||jsonb_build_object('skill',?::text)
                                     WHERE id=? AND state='succeeded'""",(skill,row['id']))
                progress['skill']=skill
            except Exception:
                import logging
                logging.getLogger(__name__).exception('保存任务技能失败，保留交付回执')

    async def run(self, message):
        """已完成事件只返回原回执。恢复任务使用数据库里的原请求。"""
        self.check(message)
        task = self.tasks.submit(self.user, message)
        row = self.tasks.store.one("SELECT * FROM kh_task_runs WHERE id=?", (task,))
        if fingerprint(row['intent']) != fingerprint(message):
            raise ApiError('CONFLICT', '事件内容已改变', 409)
        if row['state'] == 'succeeded':
            self.validate(row, row['checkpoint'])
            return row['checkpoint']
        row = self.tasks.lease(self.user, task)
        progress = row['checkpoint']
        try:
            await self.plan(row, progress)
            if not progress.get('report'):
                await self.intake(row, progress)
                await self.compose(row, progress)
            await self.reply(row, progress)
            return progress
        except Exception as exc:
            transient=getattr(exc,'code','')=='NOT_READY' or isinstance(exc,(TimeoutError,ConnectionError))
            state='waiting_dependency' if transient and row['attempts']<4 else 'paused_by_policy'
            self.tasks.save(row, state, progress)
            raise
