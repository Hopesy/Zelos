import {
  Inject,
  Injectable,
  type OnModuleInit,
  type OnApplicationShutdown,
} from "@nestjs/common";
import { Pool, type PoolClient } from "pg";
import { storageWriteError } from './storage-errors.mjs';
import lockfile from "proper-lockfile";
import type { PGlite } from "@electric-sql/pglite";
import {importBuiltinDependency} from './builtin-capabilities.mjs';
import { resolve } from "node:path";
import { Config } from "./config.js";
import { extensionsSchema } from "./extensions-schema.js";
import { mcpSchema } from "./mcp-schema.js";
import { finishDataMigration } from './data-migration.js';
import { assistantSchema } from './assistant-schema.js';
import { authEmailSchema } from './auth-email-schema.js';
import { a2aSchema } from './a2a-schema.js';
import { modelProfilesSchema } from './model-profiles-schema.js';
import { serviceResourcesSchema } from './service-resources-schema.js';
import { coordinationSchema } from './agent-coordination.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import { storage } from './storage.js';
import { localDatabase } from './local-database.mjs';
import {bindStorageAccountSource} from './storage-account-index.mjs';
import {backfillTaskFiles} from './task-file-references.js';

export type ExecutionFence = { id: string; taskId: string; owner: string; epoch: number };
export class ExecutionLeaseLost extends Error {
  constructor() { super('执行已失去运行资格，进度将由恢复流程核对'); }
}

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
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS title_source text;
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
ALTER TABLE execution_calls ADD COLUMN IF NOT EXISTS run_id text;
CREATE TABLE IF NOT EXISTS execution_releases (
 id text PRIMARY KEY, owner_id text NOT NULL REFERENCES users(id), device_id text NOT NULL REFERENCES execution_devices(id),
 workspace_id text NOT NULL, task_id text NOT NULL, run_id text NOT NULL,
 attempts integer NOT NULL DEFAULT 0, last_error text, retry_at timestamptz NOT NULL DEFAULT now(),
 created timestamptz NOT NULL DEFAULT now(), updated timestamptz NOT NULL DEFAULT now(),
 UNIQUE(device_id,workspace_id,task_id,run_id));
ALTER TABLE execution_releases ADD COLUMN IF NOT EXISTS requested boolean NOT NULL DEFAULT true;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS workspace_id text REFERENCES workspace_catalog(id);
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS execution_released_run_id text;
CREATE INDEX IF NOT EXISTS task_workspace_status ON tasks(workspace_id,status);
ALTER TABLE schedules ADD COLUMN IF NOT EXISTS workspace_id text REFERENCES workspace_catalog(id);
ALTER TABLE schedules ADD COLUMN IF NOT EXISTS waiting_for_device boolean NOT NULL DEFAULT false;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS permission_mode text NOT NULL DEFAULT 'default' CHECK(permission_mode IN ('default','full'));
ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_permission_mode_check;
ALTER TABLE tasks ADD CONSTRAINT tasks_permission_mode_check CHECK(permission_mode IN ('default','full','plan'));
ALTER TABLE tasks ALTER COLUMN permission_mode SET DEFAULT 'full';
CREATE TABLE IF NOT EXISTS task_tool_permissions (
 task_id text NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, name text NOT NULL, digest text NOT NULL,
 allowed boolean NOT NULL, PRIMARY KEY(task_id,name,digest));
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS file_ids jsonb NOT NULL DEFAULT '[]';
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS scene_context jsonb;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS archived_at timestamptz;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS pinned_at timestamptz;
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
ALTER TABLE files ADD COLUMN IF NOT EXISTS starred boolean NOT NULL DEFAULT false;
ALTER TABLE files ADD COLUMN IF NOT EXISTS artifact_key text;
ALTER TABLE files ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;
ALTER TABLE files ADD COLUMN IF NOT EXISTS content_hash text;
ALTER TABLE files ADD COLUMN IF NOT EXISTS device_id text REFERENCES execution_devices(id);
ALTER TABLE files ADD COLUMN IF NOT EXISTS execution_workspace_id text REFERENCES workspace_catalog(id);
CREATE UNIQUE INDEX IF NOT EXISTS artifact_version ON files(artifact_key,version) WHERE artifact_key IS NOT NULL;
CREATE TABLE IF NOT EXISTS task_file_references (
 task_id text NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
 file_id text NOT NULL REFERENCES files(id), kind text NOT NULL,
 PRIMARY KEY(task_id,file_id));
CREATE INDEX IF NOT EXISTS task_file_reference_file ON task_file_references(file_id);
CREATE TABLE IF NOT EXISTS artifact_shares (
 id text PRIMARY KEY, file_id text REFERENCES files(id) ON DELETE SET NULL,
 owner_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 token_hash text NOT NULL UNIQUE, token_encrypted text NOT NULL,
 name text NOT NULL, size integer NOT NULL, path text NOT NULL, version integer NOT NULL,
 created timestamptz NOT NULL DEFAULT now(), expires timestamptz NOT NULL, revoked timestamptz);
CREATE TABLE IF NOT EXISTS conversation_shares (
 id text PRIMARY KEY, task_id text NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
 owner_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 token_hash text NOT NULL UNIQUE, token_encrypted text NOT NULL, snapshot jsonb NOT NULL,
 created timestamptz NOT NULL DEFAULT now(), expires timestamptz NOT NULL, revoked timestamptz);
CREATE INDEX IF NOT EXISTS conversation_share_task ON conversation_shares(task_id,owner_id,created DESC);
`;
export const databaseSchema = schema + extensionsSchema + mcpSchema + assistantSchema + authEmailSchema + a2aSchema + modelProfilesSchema + serviceResourcesSchema + coordinationSchema + `
ALTER TABLE skills ADD COLUMN IF NOT EXISTS package_path text;
ALTER TABLE skills ADD COLUMN IF NOT EXISTS package_checksum text;
ALTER TABLE tool_result_assets ADD COLUMN IF NOT EXISTS object_hash text;
`;
interface LocalSql extends Sql { exec(sql: string): Promise<unknown>; transaction<T>(callback: (sql: Sql) => Promise<T>): Promise<T>; close(): Promise<unknown> }

@Injectable()
export class Database implements OnModuleInit, OnApplicationShutdown {
  private pg?: Pool;
  private local?: LocalSql;
  private release?: () => Promise<void>;
  private lease?: PoolClient;
  private execution = new AsyncLocalStorage<ExecutionFence | undefined>();
  private executionTransaction = new AsyncLocalStorage<{sql:Sql;active:boolean;fence:string}>();
  private currentTransaction() {
    const transaction=this.executionTransaction.getStore();
    return transaction?.active&&transaction.fence===this.execution.getStore()?.id?transaction.sql:undefined;
  }
  withExecution<T>(fence: ExecutionFence, work: () => Promise<T>) { return this.execution.run(fence, work); }
  bindExecution<F extends (...args:any[])=>any>(work:F):F {
    const fence=this.execution.getStore();
    return ((...args:any[])=>this.executionTransaction.exit(()=>this.execution.run(fence,()=>work(...args)))) as F;
  }
  withoutExecution<T>(work: () => Promise<T>) { return this.execution.run(undefined, work); }
  private async checkExecution(tx: Sql, fence: ExecutionFence, finishing=false) {
    // Use the same lock order as user actions. Every execution transaction is
    // fenced, including writes through injected file/usage/extension services.
    await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [fence.owner]);
    const valid = await tx.query(`SELECT a.id FROM task_attempts a JOIN tasks t ON t.id=a.task_id
      WHERE a.id=$1 AND a.task_id=$2 AND a.epoch=$3 AND t.execution_epoch=a.epoch
      AND (a.state='active' OR $4 AND a.state='finished') AND a.lease_until>clock_timestamp()`, [fence.id,fence.taskId,fence.epoch,finishing]);
    if (!valid.rows.length) throw new ExecutionLeaseLost();
  }
  async assertExecution() { if(this.execution.getStore()) await this.transaction(async()=>{}); }
  constructor(@Inject(Config) readonly config: Config) {}
  private releaseStorageAccountSource?:()=>void;
  private storageIndexTransaction=new AsyncLocalStorage<{sql:Sql;active:boolean}>();
  async onModuleInit() {
    if (!storage.unified(this.config.dataDir) || this.config.databaseUrl) this.release = await lockfile
      .lock(this.config.dataDir, {
        lockfilePath: storage.servicePath(this.config.dataDir, 'lock'),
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
      } else if (storage.unified(this.config.dataDir)) {
        this.local = await localDatabase(this.config.dataDir, process.env.ZELOS_LOCAL_SCHEMA || 'public') as unknown as LocalSql;
      } else {
        const { PGlite } = await importBuiltinDependency('legacy-storage','@electric-sql/pglite') as typeof import('@electric-sql/pglite');
        this.local = new PGlite(storage.servicePath(this.config.dataDir, 'postgres'));
      }
      const guard=await this.one("SELECT to_regclass('harness_schema') AS name");
      if(guard?.name){
        const version=await this.one('SELECT version FROM harness_schema WHERE id=1');
        if(Number(version?.version)>1)throw new Error('数据库由更新版本的 Zelos 创建，当前版本不能写入；请使用匹配版本或恢复升级前备份');
      }
      if (this.pg) await this.pg.query(databaseSchema);
      else await this.local!.exec(databaseSchema);
      await this.query('CREATE TABLE IF NOT EXISTS harness_schema (id integer PRIMARY KEY CHECK(id=1),version integer NOT NULL)');
      await this.query('INSERT INTO harness_schema(id,version) VALUES(1,1) ON CONFLICT(id) DO NOTHING');
      await finishDataMigration(this);
      await this.transaction(tx=>backfillTaskFiles(tx));
      this.releaseStorageAccountSource=bindStorageAccountSource(this.config.dataDir,()=>{
        const active=this.storageIndexTransaction.getStore(),sql=active?.active?active.sql:this;
        return sql.query(`SELECT id,owner_id FROM workspace_catalog UNION SELECT id,owner_id FROM projects UNION SELECT COALESCE(workspace_id,project_id,parent_task_id,id) AS id,owner_id FROM tasks LIMIT 10001`).then(result=>result.rows);
      });
    } catch (error) {
      await this.onApplicationShutdown();
      throw error;
    }
  }
  async query(sql: string, params: any[] = []): Promise<{ rows: any[] }> {
    const current=this.currentTransaction();
    if(current)return current.query(sql,params);
    // Host SQL is trusted. Plain reads need no ownership lock; fencing the
    // thousands of SDK catalog reads would starve heartbeat and user actions.
    // CTEs, writes and locking reads still go through the guarded transaction.
    const plainRead=/^\s*SELECT\b/i.test(sql)&&! /\b(FOR\s+(UPDATE|SHARE)|INTO|nextval|setval)\b/i.test(sql);
    if (this.execution.getStore()&&!plainRead) return this.transaction(tx=>tx.query(sql,params));
    return (this.pg
      ? this.pg.query(sql, params)
      : this.local!.query(sql, params)).catch(error=>{throw storageWriteError(error);});
  }
  async rows<T = any>(sql: string, params: any[] = []): Promise<T[]> {
    return (await this.query(sql, params)).rows;
  }
  async one<T = any>(sql: string, params: any[] = []): Promise<T | undefined> {
    return (await this.rows<T>(sql, params))[0];
  }
  async transaction<T>(callback: (sql: Sql) => Promise<T>): Promise<T> {
    const fence=this.execution.getStore();
    const current=this.currentTransaction();
    if(current)return callback(current);
    const guarded=async(tx:Sql)=>{
      if(fence)await this.checkExecution(tx,fence);
      const context={sql:tx,active:true,fence:fence?.id||''};
      let value:T;
      try{value=await this.storageIndexTransaction.run(context,()=>fence?this.executionTransaction.run(context,()=>callback(tx)):callback(tx));}
      finally{context.active=false;}
      if(fence)await this.checkExecution(tx,fence,true);
      return value;
    };
    if (this.local) return this.local.transaction((tx) => guarded(tx)).catch(error=>{throw storageWriteError(error);});
    const client = await this.pg!.connect();
    try {
      await client.query("BEGIN");
      const result = await guarded(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(()=>{});
      throw storageWriteError(error);
    } finally {
      client.release();
    }
  }
  async onApplicationShutdown() {
    this.releaseStorageAccountSource?.();this.releaseStorageAccountSource=undefined;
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
