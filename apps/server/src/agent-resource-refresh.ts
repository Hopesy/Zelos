import { ConflictException, Inject, Injectable, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { Database, type Sql } from './database.js';
import { AgentResources } from './agent-resources.js';
import { AgentService } from './agent.js';
import { contextBusy } from './agent-context-state.js';
import { requireActiveWorkspace } from './workspace-lifecycle.js';

type Operation = { id: string; status: 'pending' | 'running' | 'cancelling' | 'completed' | 'failed' | 'cancelled' | 'interrupted';
  requestedAt: string; startedAt?: string; finishedAt?: string; error?: string; changed?: boolean };
const pending = (operation?: Operation) => ['pending', 'running', 'cancelling'].includes(operation?.status || '');

/** Maintenance requests are durable and never interrupt an active response.
 * The task scheduler shares the owner lock and leaves pending refreshes first.
 * Complete snapshots are published before replacing the idle runtime; no model
 * request, queued user input or native transcript is consumed by maintenance. */
@Injectable()
export class AgentResourceRefresh implements OnApplicationBootstrap, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private polling?: Promise<void>;
  private active?: { taskId: string; id: string; controller: AbortController };
  private closing = false;
  constructor(@Inject(Database) private db: Database, @Inject(AgentResources) private resources: AgentResources,
    @Inject(AgentService) private agent: AgentService) {}

  async onApplicationBootstrap() {
    const stale = await this.db.rows("SELECT id,owner_id,resource_refresh FROM tasks WHERE resource_refresh->>'status' IN ('running','cancelling')");
    for (const task of stale) await this.db.transaction(tx => this.save(tx, task.id, { ...task.resource_refresh,
      status: 'interrupted', finishedAt: new Date().toISOString(), error: '服务重启中断了刷新，原有资源已保留，请重试' }));
    this.timer = setInterval(() => { void this.tick().catch(error => console.error('Resource refresh:', error.message)); }, 300);
    this.timer.unref();
  }
  async onModuleDestroy() {
    this.closing = true; clearInterval(this.timer); this.active?.controller.abort();
    await this.polling;
  }
  async status(task: any) {
    const [row, resources] = await Promise.all([
      this.db.one('SELECT resource_refresh FROM tasks WHERE id=$1', [task.id]),
      this.db.one("SELECT data FROM events WHERE task_id=$1 AND type='resources_ready' ORDER BY id DESC LIMIT 1", [task.id]),
    ]);
    return { resources: resources?.data || null, operation: row?.resource_refresh?.id ? row.resource_refresh : null, readOnly: !!task.readOnly };
  }
  async request(task: any, id: string) {
    if (this.closing) throw new ConflictException('服务正在关闭，请稍后重试');
    return this.db.transaction(async tx => {
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [task.owner_id]);
      await requireActiveWorkspace(tx, task.owner_id, task.workspace_id);
      const row = (await tx.query('SELECT resource_refresh FROM tasks WHERE id=$1 AND owner_id=$2 FOR UPDATE', [task.id, task.owner_id])).rows[0];
      if (!row) throw new ConflictException('会话已移除');
      const duplicate = (await tx.query("SELECT data FROM events WHERE task_id=$1 AND type='resource_refresh' AND data->>'id'=$2 ORDER BY id DESC LIMIT 1", [task.id, id])).rows[0];
      if (duplicate) return { operation: duplicate.data, duplicate: true };
      if (pending(row.resource_refresh)) return { operation: row.resource_refresh, duplicate: true };
      const operation: Operation = { id, status: 'pending', requestedAt: new Date().toISOString() };
      await this.save(tx, task.id, operation);
      return { operation, duplicate: false };
    });
  }
  async cancel(task: any, id: string) {
    const operation = await this.db.transaction(async tx => {
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [task.owner_id]);
      const row = (await tx.query('SELECT resource_refresh FROM tasks WHERE id=$1 FOR UPDATE', [task.id])).rows[0];
      if (row?.resource_refresh?.id !== id) throw new ConflictException('刷新请求已变化，请重新打开资源面板');
      const current: Operation = row.resource_refresh;
      if (!pending(current)) return current;
      const next: Operation = { ...current, status: current.status === 'pending' ? 'cancelled' : 'cancelling',
        ...(current.status === 'pending' ? { finishedAt: new Date().toISOString() } : {}) };
      await this.save(tx, task.id, next); return next;
    });
    if (this.active?.id === id && this.active.taskId === task.id) this.active.controller.abort();
    return { operation };
  }
  private async save(tx: Sql, taskId: string, operation: Operation) {
    await tx.query('UPDATE tasks SET resource_refresh=$2,updated=now() WHERE id=$1', [taskId, JSON.stringify(operation)]);
    await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'resource_refresh',$2)", [taskId, JSON.stringify(operation)]);
  }
  tick() {
    if (this.closing || this.polling) return this.polling || Promise.resolve();
    this.polling = this.poll().finally(() => { this.polling = undefined; }); return this.polling;
  }
  private async poll() {
    const candidates = await this.db.rows("SELECT id,owner_id FROM tasks WHERE resource_refresh->>'status'='pending' ORDER BY resource_refresh->>'requestedAt'");
    for (const candidate of candidates) {
      if (this.closing) return;
      const task = await this.db.transaction(async tx => {
        await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [candidate.owner_id]);
        const row = (await tx.query('SELECT * FROM tasks WHERE id=$1 FOR UPDATE', [candidate.id])).rows[0];
        if (!row || row.resource_refresh?.status !== 'pending' || row.status === 'running' || row.file_checkpoint_operation?.status==='running' || contextBusy(row.agent_state?.contextOperation)) return;
        if (row.workspace_id && (await tx.query("SELECT id FROM tasks WHERE workspace_id=$1 AND id<>$2 AND (status='running' OR resource_refresh->>'status' IN ('running','cancelling') OR file_checkpoint_operation->>'status'='running') LIMIT 1", [row.workspace_id, row.id])).rows.length) return;
        row.resource_refresh = { ...row.resource_refresh, status: 'running', startedAt: new Date().toISOString() };
        await this.save(tx, row.id, row.resource_refresh); return row;
      });
      if (task) { await this.execute(task); return; }
    }
  }
  private async execute(task: any) {
    const operation: Operation = task.resource_refresh, controller = new AbortController();
    this.active = { taskId: task.id, id: operation.id, controller };
    try {
      const prepared = await this.resources.prepare(task, operation.id, controller.signal, true);
      controller.signal.throwIfAborted();
      // The scheduler cannot lease this session while resource_refresh is running.
      // A new lease will reconstruct the SDK runtime from the same JSONL, using
      // fresh host bindings and a new immutable local skill manifest.
      await this.agent.releaseSession(task.id);
      await this.db.transaction(async tx => {
        await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [task.owner_id]);
        controller.signal.throwIfAborted();
        const row = (await tx.query('SELECT resource_refresh FROM tasks WHERE id=$1 FOR UPDATE', [task.id])).rows[0];
        if (row?.resource_refresh?.id !== operation.id || row.resource_refresh.status !== 'running') throw Error('刷新已取消');
        const previous = (await tx.query("SELECT data FROM events WHERE task_id=$1 AND type='resources_ready' ORDER BY id DESC LIMIT 1", [task.id])).rows[0]?.data;
        await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'resources_ready',$2)", [task.id, JSON.stringify({ ...prepared.metadata, refreshId: operation.id })]);
        await this.save(tx, task.id, { ...operation, status: 'completed', finishedAt: new Date().toISOString(),
          changed: previous?.version !== prepared.metadata.version || previous?.skillVersion !== prepared.metadata.skillVersion });
      });
    } catch (error: any) {
      await this.db.transaction(async tx => {
        await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [task.owner_id]);
        const row = (await tx.query('SELECT resource_refresh FROM tasks WHERE id=$1 FOR UPDATE', [task.id])).rows[0];
        if (row?.resource_refresh?.id !== operation.id) return;
        const cancelled = controller.signal.aborted || row.resource_refresh.status === 'cancelling';
        await this.save(tx, task.id, { ...operation, status: this.closing ? 'interrupted' : cancelled ? 'cancelled' : 'failed', finishedAt: new Date().toISOString(),
          error: this.closing ? '服务关闭中断了刷新，请重试' : cancelled ? undefined : String(error?.code?.startsWith?.('E') ? '无法读取资源文件，请检查访问权限和磁盘空间' : error.message || '资源刷新失败，请重试').slice(0, 1200) });
      });
    } finally { this.active = undefined; }
  }
}
