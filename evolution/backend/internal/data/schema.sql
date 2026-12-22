-- 复用 KnowHub 的 PostgreSQL 模式。所有控制记录均绑定本机账号和业务范围。
CREATE TABLE IF NOT EXISTS kh_episodes(
 trace_id text PRIMARY KEY, owner_id text NOT NULL, scope_hash text NOT NULL, input_hash text NOT NULL,
 outcome text NOT NULL, evidence jsonb NOT NULL, duration_ms integer NOT NULL DEFAULT 0,
 degraded boolean NOT NULL DEFAULT false, feedback integer DEFAULT 0, created_at timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS kh_experiences(
 id text PRIMARY KEY, owner_id text NOT NULL, scope_hash text NOT NULL, trigger_word text NOT NULL, term text NOT NULL,
 status text NOT NULL DEFAULT 'candidate', origin_trace text NOT NULL, created_at timestamptz DEFAULT now(),
 validated_at timestamptz, expires_at timestamptz DEFAULT now()+interval '30 days');
CREATE INDEX IF NOT EXISTS kh_hints ON kh_experiences(owner_id,scope_hash,status);
CREATE TABLE IF NOT EXISTS kh_experience_dependencies(
 experience_id text REFERENCES kh_experiences(id),source_id text, version_id text,block_id text,spans jsonb,
 PRIMARY KEY(experience_id,source_id,version_id,block_id,spans));
CREATE INDEX IF NOT EXISTS kh_dependencies ON kh_experience_dependencies(source_id,version_id);
CREATE TABLE IF NOT EXISTS kh_eval_runs(
 id bigserial PRIMARY KEY, experience_id text REFERENCES kh_experiences(id), manifest text NOT NULL,
 baseline jsonb NOT NULL, trial jsonb NOT NULL, passed boolean NOT NULL, created_at timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS kh_release_records(
 version bigserial PRIMARY KEY, experience_id text REFERENCES kh_experiences(id), previous_version bigint,
 status text NOT NULL, created_at timestamptz DEFAULT now());
-- 引文关系由来源身份去重，同一文件的不同段落单独保留。
CREATE TABLE IF NOT EXISTS kh_claim_records(
 id text PRIMARY KEY, trace_id text NOT NULL REFERENCES kh_episodes(trace_id), relation text NOT NULL,
 state text NOT NULL DEFAULT 'open', created_at timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS kh_claim_evidence(
 claim_id text REFERENCES kh_claim_records(id), source_id text, version_id text, block_id text, locator jsonb,
 PRIMARY KEY(claim_id,source_id,version_id,block_id,locator));
CREATE TABLE IF NOT EXISTS kh_skill_versions(
 id text PRIMARY KEY, owner_id text NOT NULL, tool_version text NOT NULL, template jsonb NOT NULL, status text NOT NULL,
 created_at timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS kh_task_runs(
 id text PRIMARY KEY, owner_id text NOT NULL, provider text NOT NULL, app_id text NOT NULL, external_id text NOT NULL,
 conversation_id text NOT NULL, intent jsonb NOT NULL, state text NOT NULL DEFAULT 'accepted', checkpoint jsonb DEFAULT '{}',
 lease_id text, lease_until timestamptz, attempts integer NOT NULL DEFAULT 0, created_at timestamptz DEFAULT now(),
 UNIQUE(provider,app_id,external_id));
CREATE TABLE IF NOT EXISTS kh_tool_calls(
 task_id text REFERENCES kh_task_runs(id),step_id text,attempt_id text, state text NOT NULL, result jsonb,
 PRIMARY KEY(task_id,step_id));
CREATE TABLE IF NOT EXISTS kh_delivery_outbox(
 task_id text PRIMARY KEY REFERENCES kh_task_runs(id),destination text NOT NULL, state text NOT NULL DEFAULT 'pending',
 artifact text,file_key text,receipt text);
CREATE TABLE IF NOT EXISTS kh_index_generations(
 generation text PRIMARY KEY,owner_id text NOT NULL,scope_hash text NOT NULL,manifest jsonb NOT NULL,created_at timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS kh_source_events(id text PRIMARY KEY,source_id text NOT NULL,version_id text,
 status text NOT NULL DEFAULT 'pending',created_at text NOT NULL);
CREATE TABLE IF NOT EXISTS kh_source_origins(source_id text PRIMARY KEY,kind text NOT NULL,
 entity_id text NOT NULL,dependencies text NOT NULL DEFAULT '[]');
-- 来源状态改变时同步阻止旧经验，事务回滚则一同回滚。
CREATE OR REPLACE FUNCTION kh_v3_invalidate() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE kh_experiences SET status='stale' WHERE status IN ('candidate','validated','shadow','active')
 AND id IN (SELECT experience_id FROM kh_experience_dependencies WHERE source_id=OLD.id);
 RETURN NULL;
END $$;
CREATE OR REPLACE TRIGGER kh_v3_source_change AFTER UPDATE OF current_version,deleted,folder_id,library_id OR DELETE
 ON kh_sources FOR EACH ROW EXECUTE FUNCTION kh_v3_invalidate();
-- ACL 变更保守失效，重新验证后才可复用。
CREATE OR REPLACE FUNCTION kh_v3_acl() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE kh_experiences SET status='stale' WHERE status IN ('candidate','validated','shadow','active');
 RETURN NULL;
END $$;
CREATE OR REPLACE TRIGGER kh_v3_grants AFTER INSERT OR UPDATE OR DELETE ON grants FOR EACH STATEMENT EXECUTE FUNCTION kh_v3_acl();
CREATE OR REPLACE TRIGGER kh_v3_policy AFTER INSERT OR UPDATE OR DELETE ON grant_answer_policies FOR EACH STATEMENT EXECUTE FUNCTION kh_v3_acl();
CREATE OR REPLACE TRIGGER kh_v3_departments AFTER UPDATE OF department_id,active,role ON users FOR EACH STATEMENT EXECUTE FUNCTION kh_v3_acl();
CREATE OR REPLACE TRIGGER kh_v3_library AFTER UPDATE OF owner_id,public,space ON libraries FOR EACH STATEMENT EXECUTE FUNCTION kh_v3_acl();
CREATE OR REPLACE TRIGGER kh_v3_folder AFTER UPDATE OF parent_id ON folders FOR EACH STATEMENT EXECUTE FUNCTION kh_v3_acl();

-- 兼容已有的试点数据库，不以空值模拟费用或模型成功。
ALTER TABLE kh_episodes ADD COLUMN IF NOT EXISTS hint_count integer NOT NULL DEFAULT 0;
ALTER TABLE kh_episodes ADD COLUMN IF NOT EXISTS scorer_failed boolean;
ALTER TABLE kh_episodes ADD COLUMN IF NOT EXISTS invalid_citations integer;
ALTER TABLE kh_episodes ADD COLUMN IF NOT EXISTS tokens bigint;

-- 过去的导入没有实际完成时刻，保留 NULL。
ALTER TABLE kh_source_events ADD COLUMN IF NOT EXISTS indexed_at timestamptz;
CREATE INDEX IF NOT EXISTS kh_source_event_version ON kh_source_events(version_id,status);
CREATE INDEX IF NOT EXISTS kh_task_personal ON kh_task_runs(owner_id,created_at DESC);
CREATE INDEX IF NOT EXISTS kh_trace_personal ON kh_episodes(owner_id,created_at DESC);
CREATE INDEX IF NOT EXISTS kh_snapshot_scope ON kh_index_generations(owner_id,scope_hash,created_at DESC);
