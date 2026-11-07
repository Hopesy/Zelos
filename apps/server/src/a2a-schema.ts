export const a2aSchema = `
CREATE TABLE IF NOT EXISTS service_accounts (
 name text PRIMARY KEY, owner_id text NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
 created timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS a2a_credentials (
 id text PRIMARY KEY, owner_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 name text NOT NULL, token_hash text NOT NULL UNIQUE, permission_mode text NOT NULL DEFAULT 'default',
 created timestamptz NOT NULL DEFAULT now(), revoked timestamptz);
CREATE TABLE IF NOT EXISTS a2a_tasks (
 task_id text PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
 owner_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 credential_id text NOT NULL REFERENCES a2a_credentials(id), context_id text NOT NULL,
 request jsonb NOT NULL, final_snapshot jsonb, created timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS a2a_task_context ON a2a_tasks(owner_id,context_id,created);
CREATE TABLE IF NOT EXISTS a2a_activity (
 root_task_id text NOT NULL REFERENCES a2a_tasks(task_id) ON DELETE CASCADE,
 sequence bigint NOT NULL, event_id bigint NOT NULL REFERENCES events(id) ON DELETE CASCADE,
 PRIMARY KEY(root_task_id,sequence), UNIQUE(root_task_id,event_id));
CREATE TABLE IF NOT EXISTS a2a_messages (
 owner_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE, message_id text NOT NULL,
 request_hash text NOT NULL, task_id text NOT NULL REFERENCES a2a_tasks(task_id) ON DELETE CASCADE,
 PRIMARY KEY(owner_id,message_id));
CREATE TABLE IF NOT EXISTS a2a_uploads (
 file_id text PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,
 owner_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE);
`;
