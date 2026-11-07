export const extensionsSchema = `
CREATE TABLE IF NOT EXISTS model_credentials (
 owner_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,provider text NOT NULL,
 kind text NOT NULL CHECK(kind IN ('api_key','oauth')),secret text NOT NULL,
 revision integer NOT NULL DEFAULT 1,updated timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(owner_id,provider));
ALTER TABLE models ADD COLUMN IF NOT EXISTS account_provider text;
ALTER TABLE skills ADD COLUMN IF NOT EXISTS package_files jsonb NOT NULL DEFAULT '[]';
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS agent_state jsonb NOT NULL DEFAULT '{}';
ALTER TABLE models ADD COLUMN IF NOT EXISTS options jsonb NOT NULL DEFAULT '{}';
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS thinking_level text CHECK(thinking_level IN ('low','medium','high','xhigh','max'));
UPDATE tasks t SET thinking_level=COALESCE((SELECT m.options->>'thinkingLevel' FROM models m WHERE m.user_id=t.owner_id AND m.options->>'thinkingLevel' IN ('low','medium','high','xhigh','max')), 'max') WHERE t.thinking_level IS NULL;
ALTER TABLE tasks ALTER COLUMN thinking_level SET DEFAULT 'max';
ALTER TABLE tasks ALTER COLUMN thinking_level SET NOT NULL;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS resource_refresh jsonb NOT NULL DEFAULT '{}';
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS file_checkpoint_operation jsonb NOT NULL DEFAULT '{}';
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS extension_operation jsonb NOT NULL DEFAULT '{}';
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS model_provider text;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS model_catalog jsonb NOT NULL DEFAULT '{}';
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS plugin_bootstrap jsonb NOT NULL DEFAULT '{}';
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS parent_task_id text REFERENCES tasks(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS parent_tool_call_id text;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS subtask_index integer;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS subtask_spec jsonb;
CREATE UNIQUE INDEX IF NOT EXISTS task_delegation ON tasks(parent_task_id,parent_tool_call_id,subtask_index);
CREATE TABLE IF NOT EXISTS tool_results (
 id text PRIMARY KEY, task_id text NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
 run_id text NOT NULL,call_id text NOT NULL,name text NOT NULL,parts jsonb NOT NULL,
 output text NOT NULL,raw text NOT NULL,structured text,created timestamptz NOT NULL DEFAULT now(),UNIQUE(task_id,run_id,call_id));
CREATE TABLE IF NOT EXISTS tool_result_assets (
 id text PRIMARY KEY,result_id text NOT NULL REFERENCES tool_results(id) ON DELETE CASCADE,
 mime text NOT NULL,name text NOT NULL,data text NOT NULL);
CREATE TABLE IF NOT EXISTS command_logs (
 id text PRIMARY KEY,task_id text NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
 run_id text NOT NULL,call_id text NOT NULL,status text NOT NULL,streams jsonb NOT NULL DEFAULT '{}',
 error text,created timestamptz NOT NULL DEFAULT now(),updated timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS command_log_chunks (
 log_id text NOT NULL REFERENCES command_logs(id) ON DELETE CASCADE,sequence bigint NOT NULL,
 channel text NOT NULL,position bigint NOT NULL,content text NOT NULL,PRIMARY KEY(log_id,sequence));
CREATE INDEX IF NOT EXISTS command_log_positions ON command_log_chunks(log_id,channel,position);
ALTER TABLE command_logs ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'cloud';
ALTER TABLE command_logs ADD COLUMN IF NOT EXISTS local_context text;
ALTER TABLE models ADD COLUMN IF NOT EXISTS model_ids jsonb;
ALTER TABLE models ADD COLUMN IF NOT EXISTS request_headers text NOT NULL DEFAULT '';
ALTER TABLE models ADD COLUMN IF NOT EXISTS specifications jsonb NOT NULL DEFAULT '{}';
-- One-time transition from the old opt-in default. Future explicit opt-outs
-- remain intact across restarts. Operational migration markers are not user data.
CREATE TABLE IF NOT EXISTS schema_migrations (id text PRIMARY KEY);
WITH applied AS (
  INSERT INTO schema_migrations(id) VALUES ('vision-default-on-v1')
  ON CONFLICT(id) DO NOTHING RETURNING id
)
UPDATE models SET options=options || '{"vision":true}'::jsonb
WHERE EXISTS (SELECT 1 FROM applied);
ALTER TABLE users ADD COLUMN IF NOT EXISTS recovery_hash text;
ALTER TABLE files ADD COLUMN IF NOT EXISTS search_text text NOT NULL DEFAULT '';
ALTER TABLE files ADD COLUMN IF NOT EXISTS search_status text NOT NULL DEFAULT 'pending';
ALTER TABLE files ADD COLUMN IF NOT EXISTS search_error text;
ALTER TABLE files ADD COLUMN IF NOT EXISTS search_revision integer NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS file_pending_index ON files(created) WHERE search_status='pending';
CREATE TABLE IF NOT EXISTS service_configs (
 id text PRIMARY KEY, owner_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 name text NOT NULL,kind text NOT NULL,base_url text NOT NULL,secret text NOT NULL DEFAULT '',model text NOT NULL DEFAULT '',
 enabled boolean NOT NULL DEFAULT true,options jsonb NOT NULL DEFAULT '{}',created timestamptz NOT NULL DEFAULT now(),updated timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS service_owner ON service_configs(owner_id,kind);
CREATE TABLE IF NOT EXISTS integration_jobs (
 id text PRIMARY KEY,owner_id text NOT NULL REFERENCES users(id),service_id text REFERENCES service_configs(id) ON DELETE SET NULL,
 kind text NOT NULL,remote_id text,status text NOT NULL DEFAULT 'queued',request jsonb NOT NULL DEFAULT '{}',result jsonb NOT NULL DEFAULT '{}',error text,
 created timestamptz NOT NULL DEFAULT now(),updated timestamptz NOT NULL DEFAULT now());
ALTER TABLE integration_jobs ADD COLUMN IF NOT EXISTS idempotency_key text;
ALTER TABLE integration_jobs ADD COLUMN IF NOT EXISTS task_id text REFERENCES tasks(id) ON DELETE SET NULL;
ALTER TABLE integration_jobs ADD COLUMN IF NOT EXISTS phase text NOT NULL DEFAULT 'prepare';
ALTER TABLE integration_jobs ADD COLUMN IF NOT EXISTS submission_started boolean NOT NULL DEFAULT false;
ALTER TABLE integration_jobs ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 1;
CREATE INDEX IF NOT EXISTS job_task ON integration_jobs(task_id,created);
CREATE UNIQUE INDEX IF NOT EXISTS job_idempotency ON integration_jobs(owner_id,idempotency_key);
-- Retired collaboration schema: retained only for lossless legacy backup/restore.
-- No application endpoint or access policy reads these records.
CREATE TABLE IF NOT EXISTS teams(id text PRIMARY KEY,name text NOT NULL,created timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS team_members(team_id text NOT NULL REFERENCES teams(id) ON DELETE CASCADE,user_id text NOT NULL REFERENCES users(id),role text NOT NULL CHECK(role IN ('owner','admin','member','viewer')),created timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(team_id,user_id));
CREATE TABLE IF NOT EXISTS team_invites(id text PRIMARY KEY,team_id text NOT NULL REFERENCES teams(id) ON DELETE CASCADE,email text NOT NULL,role text NOT NULL CHECK(role IN ('admin','member','viewer')),token_hash text UNIQUE NOT NULL,created_by text NOT NULL REFERENCES users(id),expires timestamptz NOT NULL,used_at timestamptz,created timestamptz NOT NULL DEFAULT now());
ALTER TABLE projects ADD COLUMN IF NOT EXISTS team_id text REFERENCES teams(id);
ALTER TABLE projects ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS usage_entries(id text PRIMARY KEY,owner_id text NOT NULL REFERENCES users(id),resource_id text,kind text NOT NULL,input_tokens bigint NOT NULL DEFAULT 0,output_tokens bigint NOT NULL DEFAULT 0,cache_tokens bigint NOT NULL DEFAULT 0,created timestamptz NOT NULL DEFAULT now());
ALTER TABLE usage_entries ADD COLUMN IF NOT EXISTS model text NOT NULL DEFAULT '';
ALTER TABLE usage_entries ADD COLUMN IF NOT EXISTS provider text NOT NULL DEFAULT '';
ALTER TABLE usage_entries ADD COLUMN IF NOT EXISTS cache_read_tokens bigint;
ALTER TABLE usage_entries ADD COLUMN IF NOT EXISTS cache_write_tokens bigint;
ALTER TABLE usage_entries ADD COLUMN IF NOT EXISTS estimated_cost_usd numeric(24,9);
ALTER TABLE usage_entries ADD COLUMN IF NOT EXISTS pricing jsonb;
ALTER TABLE usage_entries ADD COLUMN IF NOT EXISTS purpose text;
CREATE INDEX IF NOT EXISTS usage_owner ON usage_entries(owner_id,created);
CREATE INDEX IF NOT EXISTS usage_owner_model ON usage_entries(owner_id,model,provider,created);
-- Retained only for restoring existing backups; application actions no longer write audit rows.
CREATE TABLE IF NOT EXISTS audit_log(id bigserial PRIMARY KEY,owner_id text NOT NULL REFERENCES users(id),action text NOT NULL,resource_id text,details jsonb NOT NULL DEFAULT '{}',created timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS memory_suggestions(id text PRIMARY KEY,owner_id text NOT NULL REFERENCES users(id),task_id text REFERENCES tasks(id) ON DELETE SET NULL,project_id text REFERENCES projects(id) ON DELETE CASCADE,content text NOT NULL,evidence text NOT NULL,reason text NOT NULL DEFAULT '',fingerprint text NOT NULL,status text NOT NULL DEFAULT 'pending',memory_id text REFERENCES memories(id) ON DELETE SET NULL,created timestamptz NOT NULL DEFAULT now(),updated timestamptz NOT NULL DEFAULT now(),UNIQUE(owner_id,fingerprint));
ALTER TABLE schedules ADD COLUMN IF NOT EXISTS last_error text;
ALTER TABLE schedules ADD COLUMN IF NOT EXISTS last_attempt timestamptz;
CREATE TABLE IF NOT EXISTS notifications(id text PRIMARY KEY,owner_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,event_key text NOT NULL,title text NOT NULL,status text NOT NULL,task_id text REFERENCES tasks(id) ON DELETE CASCADE,job_id text REFERENCES integration_jobs(id) ON DELETE CASCADE,schedule_id text REFERENCES schedules(id) ON DELETE CASCADE,read_at timestamptz,created timestamptz NOT NULL DEFAULT now(),UNIQUE(owner_id,event_key));
CREATE INDEX IF NOT EXISTS notification_owner ON notifications(owner_id,created DESC);
CREATE INDEX IF NOT EXISTS notification_unread ON notifications(owner_id) WHERE read_at IS NULL;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'result';
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS summary text NOT NULL DEFAULT '';
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS question_id text;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS resolved_at timestamptz;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS alerted_at timestamptz;
CREATE INDEX IF NOT EXISTS notification_pending ON notifications(owner_id,created DESC) WHERE kind<>'result' AND resolved_at IS NULL;
ALTER TABLE workspace_catalog ADD COLUMN IF NOT EXISTS plugin_operation jsonb NOT NULL DEFAULT '{}';
ALTER TABLE workspace_catalog ADD COLUMN IF NOT EXISTS plugin_runtime jsonb NOT NULL DEFAULT '{}';
CREATE TABLE IF NOT EXISTS pi_packages (
 id text PRIMARY KEY,owner_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 workspace_id text NOT NULL REFERENCES workspace_catalog(id) ON DELETE CASCADE,
 source text NOT NULL,revision text NOT NULL,enabled boolean NOT NULL DEFAULT true,
 metadata jsonb NOT NULL DEFAULT '{}',created timestamptz NOT NULL DEFAULT now(),updated timestamptz NOT NULL DEFAULT now(),
 UNIQUE(workspace_id,source));
ALTER TABLE pi_packages ADD COLUMN IF NOT EXISTS installation text NOT NULL DEFAULT '';
ALTER TABLE pi_packages ADD COLUMN IF NOT EXISTS filters jsonb NOT NULL DEFAULT '{}';
ALTER TABLE pi_packages ADD COLUMN IF NOT EXISTS scope text NOT NULL DEFAULT 'workspace';
ALTER TABLE pi_packages ADD COLUMN IF NOT EXISTS execution_target text NOT NULL DEFAULT 'cloud';
ALTER TABLE pi_packages ALTER COLUMN workspace_id DROP NOT NULL;
UPDATE pi_packages SET execution_target=w.execution_target FROM workspace_catalog w WHERE pi_packages.workspace_id=w.id AND pi_packages.execution_target<>w.execution_target;
CREATE UNIQUE INDEX IF NOT EXISTS pi_personal_package_source ON pi_packages(owner_id,execution_target,source) WHERE scope='personal';
CREATE TABLE IF NOT EXISTS pi_package_overrides(owner_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,workspace_id text NOT NULL REFERENCES workspace_catalog(id) ON DELETE CASCADE,package_id text NOT NULL REFERENCES pi_packages(id) ON DELETE CASCADE,enabled boolean,filters jsonb,PRIMARY KEY(workspace_id,package_id));
ALTER TABLE pi_packages ADD COLUMN IF NOT EXISTS bundle jsonb;
CREATE UNIQUE INDEX IF NOT EXISTS pi_account_package_source ON pi_packages(owner_id,source) WHERE scope='account';
CREATE TABLE IF NOT EXISTS pi_package_state(owner_id text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,operation jsonb NOT NULL DEFAULT '{}',runtimes jsonb NOT NULL DEFAULT '{}');
CREATE TABLE IF NOT EXISTS pi_package_deployments(package_id text NOT NULL REFERENCES pi_packages(id) ON DELETE CASCADE,environment text NOT NULL,revision text NOT NULL,metadata jsonb NOT NULL DEFAULT '{}',PRIMARY KEY(package_id,environment));
CREATE TABLE IF NOT EXISTS pi_package_cleanup(owner_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,device_id text NOT NULL REFERENCES execution_devices(id) ON DELETE CASCADE,package_id text NOT NULL,revision text NOT NULL DEFAULT '',attempts integer NOT NULL DEFAULT 0,last_error text,created timestamptz NOT NULL DEFAULT now(),updated timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(owner_id,device_id,package_id,revision));
CREATE TABLE IF NOT EXISTS llama_operations(owner_id text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,operation jsonb NOT NULL DEFAULT '{}');
`;
