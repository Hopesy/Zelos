import {
  Inject,
  Injectable,
  type OnModuleInit,
  type OnApplicationShutdown,
} from "@nestjs/common";
import { Pool, type PoolClient } from "pg";
import lockfile from "proper-lockfile";
import { PGlite } from "@electric-sql/pglite";
import { resolve } from "node:path";
import { Config } from "./config.js";
import { extensionsSchema } from "./extensions-schema.js";
import { mcpSchema } from "./mcp-schema.js";
import { finishDataMigration } from './data-migration.js';

export interface Sql {
  query(sql: string, params?: any[]): Promise<{ rows: any[] }>;
}
const schema = `
CREATE TABLE IF NOT EXISTS users (
 id text PRIMARY KEY, email text NOT NULL UNIQUE, name text NOT NULL, password_hash text NOT NULL,
 settings jsonb NOT NULL DEFAULT '{}', created timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS sessions (
 token_hash text PRIMARY KEY, user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 expires timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS projects (
 id text PRIMARY KEY, owner_id text NOT NULL REFERENCES users(id), title text NOT NULL,
 description text NOT NULL DEFAULT '', instructions text NOT NULL DEFAULT '', plan jsonb NOT NULL DEFAULT '[]',
 notes jsonb NOT NULL DEFAULT '[]', created timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS models (
 user_id text PRIMARY KEY REFERENCES users(id), provider text NOT NULL, model text NOT NULL,
 base_url text NOT NULL, api_key text NOT NULL DEFAULT '', updated timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS schedules (
 id text PRIMARY KEY, owner_id text NOT NULL REFERENCES users(id), project_id text REFERENCES projects(id) ON DELETE SET NULL,
 name text NOT NULL, prompt text NOT NULL, frequency text NOT NULL, cron text, timezone text NOT NULL DEFAULT 'Asia/Shanghai',
 next_run timestamptz, enabled boolean NOT NULL DEFAULT true, last_run timestamptz,
 created timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS tasks (
 id text PRIMARY KEY, owner_id text NOT NULL REFERENCES users(id), project_id text REFERENCES projects(id) ON DELETE SET NULL,
 schedule_id text REFERENCES schedules(id) ON DELETE SET NULL, title text NOT NULL, prompt text NOT NULL,
 status text NOT NULL DEFAULT 'queued', output text NOT NULL DEFAULT '', error text,
 session_path text, model text, idempotency_key text, created timestamptz NOT NULL DEFAULT now(), updated timestamptz NOT NULL DEFAULT now(),
 UNIQUE(owner_id, idempotency_key));
CREATE INDEX IF NOT EXISTS task_owner ON tasks(owner_id, created DESC);
CREATE INDEX IF NOT EXISTS task_queue ON tasks(status, created);
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS conversation_view_id text;
CREATE TABLE IF NOT EXISTS conversation_views (
 id text PRIMARY KEY, task_id text NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
 anchor_id text NOT NULL, cutoff bigint NOT NULL, messages jsonb NOT NULL, events jsonb NOT NULL,
 draft jsonb, created timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS workspace_catalog (
 id text PRIMARY KEY, owner_id text NOT NULL REFERENCES users(id), name text NOT NULL,
 created timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS workspace_catalog_owner ON workspace_catalog(owner_id, created DESC);
CREATE TABLE IF NOT EXISTS execution_devices (
 id text PRIMARY KEY, owner_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 name text NOT NULL, platform text NOT NULL, token_hash text NOT NULL UNIQUE,
 created timestamptz NOT NULL DEFAULT now(), last_seen timestamptz, revoked timestamptz);
ALTER TABLE workspace_catalog ADD COLUMN IF NOT EXISTS execution_target text NOT NULL DEFAULT 'cloud';
ALTER TABLE workspace_catalog ADD COLUMN IF NOT EXISTS device_id text REFERENCES execution_devices(id);
ALTER TABLE workspace_catalog ADD COLUMN IF NOT EXISTS archived_at timestamptz;
ALTER TABLE workspace_catalog ADD COLUMN IF NOT EXISTS pinned_at timestamptz;
ALTER TABLE workspace_catalog ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE workspace_catalog ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;
ALTER TABLE workspace_catalog ADD COLUMN IF NOT EXISTS updated timestamptz NOT NULL DEFAULT now();
ALTER TABLE workspace_catalog ADD COLUMN IF NOT EXISTS is_default boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS workspace_owner_default ON workspace_catalog(owner_id) WHERE is_default=true;
ALTER TABLE workspace_catalog ADD COLUMN IF NOT EXISTS instructions text NOT NULL DEFAULT '';
ALTER TABLE projects ADD COLUMN IF NOT EXISTS legacy_document_id text;
CREATE TABLE IF NOT EXISTS execution_calls (
 id text PRIMARY KEY, owner_id text NOT NULL REFERENCES users(id), device_id text NOT NULL REFERENCES execution_devices(id),
 workspace_id text NOT NULL REFERENCES workspace_catalog(id), task_id text NOT NULL,
 digest text NOT NULL, status text NOT NULL, result jsonb, updated timestamptz NOT NULL DEFAULT now());
ALTER TABLE execution_calls ALTER COLUMN workspace_id DROP NOT NULL;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS workspace_id text REFERENCES workspace_catalog(id);
CREATE INDEX IF NOT EXISTS task_workspace_status ON tasks(workspace_id,status);
ALTER TABLE schedules ADD COLUMN IF NOT EXISTS workspace_id text REFERENCES workspace_catalog(id);
ALTER TABLE schedules ADD COLUMN IF NOT EXISTS waiting_for_device boolean NOT NULL DEFAULT false;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS permission_mode text NOT NULL DEFAULT 'default' CHECK(permission_mode IN ('default','full'));
ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_permission_mode_check;
ALTER TABLE tasks ADD CONSTRAINT tasks_permission_mode_check CHECK(permission_mode IN ('default','full','plan'));
CREATE TABLE IF NOT EXISTS task_tool_permissions (
 task_id text NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, name text NOT NULL, digest text NOT NULL,
 allowed boolean NOT NULL, PRIMARY KEY(task_id,name,digest));
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS file_ids jsonb NOT NULL DEFAULT '[]';
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS scene_context jsonb;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS archived_at timestamptz;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'manual';
UPDATE tasks SET source='schedule' WHERE schedule_id IS NOT NULL AND source='manual';
CREATE TABLE IF NOT EXISTS messages (
 id text PRIMARY KEY, task_id text NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
 role text NOT NULL, content text NOT NULL, created timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS events (
 id bigserial PRIMARY KEY, task_id text NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
 type text NOT NULL, data jsonb NOT NULL, created timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS event_task ON events(task_id, id);
CREATE TABLE IF NOT EXISTS files (
 id text PRIMARY KEY, owner_id text NOT NULL REFERENCES users(id), project_id text REFERENCES projects(id) ON DELETE SET NULL,
 task_id text REFERENCES tasks(id) ON DELETE SET NULL, name text NOT NULL, path text NOT NULL, size integer NOT NULL,
 mime text NOT NULL DEFAULT 'application/octet-stream', kind text NOT NULL DEFAULT 'upload',
 created timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS skills (
 id text PRIMARY KEY, owner_id text NOT NULL REFERENCES users(id), name text NOT NULL,
 instructions text NOT NULL, kind text NOT NULL DEFAULT 'skill', enabled boolean NOT NULL DEFAULT true,
 created timestamptz NOT NULL DEFAULT now(), UNIQUE(owner_id,name));
CREATE TABLE IF NOT EXISTS memories (
 id text PRIMARY KEY, owner_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 project_id text REFERENCES projects(id) ON DELETE CASCADE,
 content text NOT NULL, enabled boolean NOT NULL DEFAULT true,
 created timestamptz NOT NULL DEFAULT now(), updated timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS memory_owner ON memories(owner_id, updated DESC);
ALTER TABLE files ADD COLUMN IF NOT EXISTS relative_path text;
ALTER TABLE files ADD COLUMN IF NOT EXISTS artifact_key text;
ALTER TABLE files ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;
ALTER TABLE files ADD COLUMN IF NOT EXISTS content_hash text;
ALTER TABLE files ADD COLUMN IF NOT EXISTS device_id text REFERENCES execution_devices(id);
ALTER TABLE files ADD COLUMN IF NOT EXISTS execution_workspace_id text REFERENCES workspace_catalog(id);
CREATE UNIQUE INDEX IF NOT EXISTS artifact_version ON files(artifact_key,version) WHERE artifact_key IS NOT NULL;
CREATE TABLE IF NOT EXISTS artifact_shares (
 id text PRIMARY KEY, file_id text REFERENCES files(id) ON DELETE SET NULL,
 owner_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 token_hash text NOT NULL UNIQUE, token_encrypted text NOT NULL,
 name text NOT NULL, size integer NOT NULL, path text NOT NULL, version integer NOT NULL,
 created timestamptz NOT NULL DEFAULT now(), expires timestamptz NOT NULL, revoked timestamptz);
`;

@Injectable()
export class Database implements OnModuleInit, OnApplicationShutdown {
  private pg?: Pool;
  private local?: PGlite;
  private release?: () => Promise<void>;
  private lease?: PoolClient;
  constructor(@Inject(Config) readonly config: Config) {}
  async onModuleInit() {
    this.release = await lockfile
      .lock(this.config.dataDir, {
        lockfilePath: resolve(this.config.dataDir, ".zelos.lock"),
        stale: 30000,
        update: 5000,
        retries: 0,
      })
      .catch(() => {
        throw new Error(
          "数据目录正在被 Zelos 或备份程序使用；请先停止应用。异常退出后等待 30 秒再试。",
        );
      });
    try {
      if (this.config.databaseUrl) {
        this.pg = new Pool({
          connectionString: this.config.databaseUrl,
          max: 10,
        });
        this.lease = await this.pg.connect();
        const result = await this.lease.query(
          "SELECT pg_try_advisory_lock(739128) AS acquired",
        );
        if (!result.rows[0].acquired)
          throw new Error("数据库正在被另一个 Zelos 应用或备份程序使用");
      } else this.local = new PGlite(resolve(this.config.dataDir, "postgres"));
      if (this.pg) await this.pg.query(schema + extensionsSchema + mcpSchema);
      else await this.local!.exec(schema + extensionsSchema + mcpSchema);
      await finishDataMigration(this);
    } catch (error) {
      await this.onApplicationShutdown();
      throw error;
    }
  }
  async query(sql: string, params: any[] = []): Promise<{ rows: any[] }> {
    return this.pg
      ? this.pg.query(sql, params)
      : this.local!.query(sql, params);
  }
  async rows<T = any>(sql: string, params: any[] = []): Promise<T[]> {
    return (await this.query(sql, params)).rows;
  }
  async one<T = any>(sql: string, params: any[] = []): Promise<T | undefined> {
    return (await this.rows<T>(sql, params))[0];
  }
  async transaction<T>(callback: (sql: Sql) => Promise<T>): Promise<T> {
    if (this.local) return this.local.transaction((tx) => callback(tx));
    const client = await this.pg!.connect();
    try {
      await client.query("BEGIN");
      const result = await callback(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  async onApplicationShutdown() {
    if (this.lease) {
      await this.lease
        .query("SELECT pg_advisory_unlock(739128)")
        .catch(() => {});
      this.lease.release();
      this.lease = undefined;
    }
    await this.pg?.end();
    await this.local?.close();
    if (this.release) {
      await this.release();
      this.release = undefined;
    }
  }
}
