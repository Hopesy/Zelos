export const authEmailSchema = `
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at timestamptz;
CREATE TABLE IF NOT EXISTS auth_email_codes (
 email text NOT NULL, purpose text NOT NULL, id text NOT NULL, digest text NOT NULL,
 subject text NOT NULL, attempts integer NOT NULL DEFAULT 0, delivered boolean NOT NULL DEFAULT false,
 expires timestamptz NOT NULL, sent_at timestamptz NOT NULL DEFAULT now(), consumed_at timestamptz,
 PRIMARY KEY(email,purpose));
CREATE TABLE IF NOT EXISTS auth_email_sends (
 id text PRIMARY KEY, email_hash text NOT NULL, ip_hash text NOT NULL, created timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS auth_email_sends_time ON auth_email_sends(created);
`;
