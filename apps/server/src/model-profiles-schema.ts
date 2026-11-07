export const modelProfilesSchema=`
CREATE TABLE IF NOT EXISTS model_profiles (
 owner_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE, name text NOT NULL,
 revision integer NOT NULL, payload text NOT NULL, metadata jsonb NOT NULL,
 is_default boolean NOT NULL DEFAULT false, updated timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(owner_id,name));
CREATE TABLE IF NOT EXISTS task_model_bindings (
 task_id text PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
 owner_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 payload text NOT NULL, metadata jsonb NOT NULL, created timestamptz NOT NULL DEFAULT now());
`;
