// Additive foundation. Task/session storage remains the existing Pi harness.
export const assistantSchema = `
CREATE TABLE IF NOT EXISTS assistants (
 id text PRIMARY KEY, owner_id text NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
 main_task_id text NOT NULL UNIQUE REFERENCES tasks(id) DEFERRABLE INITIALLY DEFERRED,
 state text NOT NULL DEFAULT 'active' CHECK(state IN ('active','paused','disabled')),
 version integer NOT NULL DEFAULT 1, authorization_version integer NOT NULL DEFAULT 1,
 created timestamptz NOT NULL DEFAULT now(), updated timestamptz NOT NULL DEFAULT now());
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'task';
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS assistant_id text REFERENCES assistants(id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS assistant_version integer;
CREATE INDEX IF NOT EXISTS task_assistant_activity ON tasks(assistant_id,created DESC,id);
CREATE UNIQUE INDEX IF NOT EXISTS assistant_main_identity ON tasks(assistant_id) WHERE kind='assistant_main';
CREATE TABLE IF NOT EXISTS assistant_operations (
 assistant_id text NOT NULL REFERENCES assistants(id) ON DELETE CASCADE, operation_key text NOT NULL,
 kind text NOT NULL, digest text NOT NULL, result jsonb NOT NULL, created timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(assistant_id,operation_key));
CREATE TABLE IF NOT EXISTS assistant_events (
 id text PRIMARY KEY, assistant_id text NOT NULL REFERENCES assistants(id) ON DELETE CASCADE,
 source_key text NOT NULL, kind text NOT NULL, task_id text REFERENCES tasks(id) ON DELETE SET NULL,
 payload jsonb NOT NULL, authorization_version integer NOT NULL,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','delivered','discarded')),
 due_at timestamptz NOT NULL DEFAULT now(), delivered_at timestamptz,
 created timestamptz NOT NULL DEFAULT now(), UNIQUE(assistant_id,source_key));
CREATE INDEX IF NOT EXISTS assistant_pending_events ON assistant_events(state,due_at);
CREATE TABLE IF NOT EXISTS assistant_wakeups (
 id text PRIMARY KEY, assistant_id text NOT NULL REFERENCES assistants(id) ON DELETE CASCADE,
 reason text NOT NULL, due_at timestamptz NOT NULL, authorization_version integer NOT NULL,
 state text NOT NULL DEFAULT 'scheduled' CHECK(state IN ('scheduled','delivered','cancelled')),
 created timestamptz NOT NULL DEFAULT now());
INSERT INTO schema_migrations(id) VALUES ('cloud-assistant-foundation-v1') ON CONFLICT DO NOTHING;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS execution_epoch integer NOT NULL DEFAULT 0;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS stop_requested_at timestamptz;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS instruction_version integer NOT NULL DEFAULT 1;
CREATE TABLE IF NOT EXISTS task_attempts (
 id text PRIMARY KEY, task_id text NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
 epoch integer NOT NULL, worker_id text NOT NULL,
 state text NOT NULL DEFAULT 'active' CHECK(state IN ('active','finished','interrupted')),
 lease_until timestamptz NOT NULL, started timestamptz NOT NULL DEFAULT now(), finished timestamptz,
 UNIQUE(task_id,epoch));
CREATE UNIQUE INDEX IF NOT EXISTS task_live_attempt ON task_attempts(task_id) WHERE state='active';
INSERT INTO schema_migrations(id) VALUES ('cloud-assistant-attempts-v1') ON CONFLICT DO NOTHING;
ALTER TABLE task_attempts ADD COLUMN IF NOT EXISTS snapshot jsonb NOT NULL DEFAULT '{}';
ALTER TABLE assistants ADD COLUMN IF NOT EXISTS memory_version integer NOT NULL DEFAULT 1;
CREATE TABLE IF NOT EXISTS assistant_responsibilities (
 id text PRIMARY KEY, assistant_id text NOT NULL REFERENCES assistants(id) ON DELETE CASCADE,
 title text NOT NULL, goal text NOT NULL, criteria text NOT NULL, priority integer NOT NULL DEFAULT 0,
 state text NOT NULL DEFAULT 'active' CHECK(state IN ('active','waiting','needs_input','paused','completed','cancelled')),
 version integer NOT NULL DEFAULT 1, evidence jsonb NOT NULL DEFAULT '[]', last_report_hash text,
 created timestamptz NOT NULL DEFAULT now(), updated timestamptz NOT NULL DEFAULT now());
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS responsibility_id text REFERENCES assistant_responsibilities(id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS responsibility_version integer;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS assistant_observation jsonb;
ALTER TABLE assistant_wakeups ADD COLUMN IF NOT EXISTS responsibility_id text REFERENCES assistant_responsibilities(id) ON DELETE CASCADE;
CREATE TABLE IF NOT EXISTS assistant_followups (
 id text PRIMARY KEY, assistant_id text NOT NULL REFERENCES assistants(id) ON DELETE CASCADE,
 responsibility_id text NOT NULL REFERENCES assistant_responsibilities(id) ON DELETE CASCADE,
 reason text NOT NULL, timing jsonb NOT NULL, cron text, timezone text NOT NULL, next_run timestamptz,
 ends_at timestamptz, enabled boolean NOT NULL DEFAULT true, authorization_version integer NOT NULL,
 last_run timestamptz, created timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS assistant_followup_due ON assistant_followups(next_run) WHERE enabled;
CREATE TABLE IF NOT EXISTS assistant_notes (
 id text PRIMARY KEY, assistant_id text NOT NULL REFERENCES assistants(id) ON DELETE CASCADE,
 note_key text NOT NULL, kind text NOT NULL CHECK(kind IN ('fact','decision','constraint','progress')),
 content text NOT NULL, responsibility_id text REFERENCES assistant_responsibilities(id) ON DELETE CASCADE,
 source_task_id text REFERENCES tasks(id) ON DELETE SET NULL, source_message_id text REFERENCES messages(id) ON DELETE SET NULL,
 version integer NOT NULL DEFAULT 1, forgotten_at timestamptz,
 created timestamptz NOT NULL DEFAULT now(), updated timestamptz NOT NULL DEFAULT now(), UNIQUE(assistant_id,note_key));
CREATE INDEX IF NOT EXISTS assistant_note_lookup ON assistant_notes(assistant_id,responsibility_id,updated DESC);
ALTER TABLE assistant_notes ALTER CONSTRAINT assistant_notes_source_message_id_fkey DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE assistant_events ADD COLUMN IF NOT EXISTS sequence bigserial;
CREATE UNIQUE INDEX IF NOT EXISTS assistant_event_sequence ON assistant_events(sequence);
INSERT INTO schema_migrations(id) VALUES ('cloud-assistant-work-v1') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS cloud_environments (
 name text PRIMARY KEY, owner_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 task_id text REFERENCES tasks(id) ON DELETE CASCADE, workspace_id text REFERENCES workspace_catalog(id) ON DELETE CASCADE,
 root text NOT NULL, image text NOT NULL, state text NOT NULL DEFAULT 'sleeping', busy boolean NOT NULL DEFAULT false,
 preview_port integer, updated timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS assistant_browsers (
 assistant_id text PRIMARY KEY REFERENCES assistants(id) ON DELETE CASCADE,
 mode text NOT NULL DEFAULT 'agent' CHECK(mode IN ('agent','human')),
 version integer NOT NULL DEFAULT 1, lease_id text, observation_required boolean NOT NULL DEFAULT true,
 updated timestamptz NOT NULL DEFAULT now());
ALTER TABLE assistant_browsers ADD COLUMN IF NOT EXISTS task_id text REFERENCES tasks(id) ON DELETE SET NULL;
CREATE TABLE IF NOT EXISTS assistant_subscriptions (
 id text PRIMARY KEY, assistant_id text NOT NULL REFERENCES assistants(id) ON DELETE CASCADE,
 responsibility_id text NOT NULL REFERENCES assistant_responsibilities(id) ON DELETE CASCADE,
 name text NOT NULL, secret text NOT NULL, enabled boolean NOT NULL DEFAULT true,
 authorization_version integer NOT NULL, cursor text, last_event_at timestamptz, created timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS assistant_external_events (
 subscription_id text NOT NULL REFERENCES assistant_subscriptions(id) ON DELETE CASCADE,
 event_id text NOT NULL, digest text NOT NULL, created timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(subscription_id,event_id));
ALTER TABLE assistant_subscriptions ADD COLUMN IF NOT EXISTS provider text NOT NULL DEFAULT 'webhook';
ALTER TABLE assistant_subscriptions ADD COLUMN IF NOT EXISTS event_types jsonb NOT NULL DEFAULT '["release"]';
ALTER TABLE assistant_followups ADD COLUMN IF NOT EXISTS cancelled_at timestamptz;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS trigger_event_id text REFERENCES assistant_events(id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED;
CREATE UNIQUE INDEX IF NOT EXISTS assistant_task_trigger ON tasks(trigger_event_id) WHERE trigger_event_id IS NOT NULL;
ALTER TABLE assistant_subscriptions ADD COLUMN IF NOT EXISTS creation_key text;
ALTER TABLE assistant_subscriptions ADD COLUMN IF NOT EXISTS creation_digest text;
CREATE UNIQUE INDEX IF NOT EXISTS assistant_subscription_creation ON assistant_subscriptions(assistant_id,creation_key) WHERE creation_key IS NOT NULL;
`;
