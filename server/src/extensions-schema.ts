export const extensionsSchema = `
ALTER TABLE skills ADD COLUMN IF NOT EXISTS package_files jsonb NOT NULL DEFAULT '[]';
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS agent_state jsonb NOT NULL DEFAULT '{}';
ALTER TABLE models ADD COLUMN IF NOT EXISTS options jsonb NOT NULL DEFAULT '{}';
ALTER TABLE models ADD COLUMN IF NOT EXISTS model_ids jsonb;
ALTER TABLE models ADD COLUMN IF NOT EXISTS request_headers text NOT NULL DEFAULT '';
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
`;
