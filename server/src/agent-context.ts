import { defaultContextWindow } from "./agent-policy.js";
import { BadRequestException, ConflictException, Inject, Injectable, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { open, rename, unlink } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import { createAgentSession, createExtensionRuntime, SessionManager, SettingsManager, type AgentSession, type ResourceLoader } from '@earendil-works/pi-coding-agent';
import { Database, type Sql } from './database.js';
import { Config } from './config.js';
import { ModelsService, type ModelConfig } from './models.js';
import { ProjectsService } from './projects.js';
import { UsageService } from './usage.js';
import { createModelRuntime } from './model-runtime.js';
import { modelSecrets, redactModelSecrets } from './model-headers.js';
import { workspacePath } from './workspace.js';
import { requireActiveWorkspace } from './workspace-lifecycle.js';
import { contextBusy, contextBusySql, requireContextIdle } from './agent-context-state.js';
import { contextHash, contextSettings, publicCompaction, readNativeContext } from './agent-context-native.js';

type Request = { idempotencyKey: string; version: string; instructions: string };
type Operation = {
  id: string; version: string; instructionHash: string; usageId: string; startedAt: string; finishedAt?: string;
  status: 'running' | 'cancelling' | 'prepared' | 'completed' | 'failed' | 'cancelled' | 'interrupted';
  model: string; provider: string; contextWindow: number; error?: string; installedHash?: string; entryId?: string;
  result?: ReturnType<typeof publicCompaction>; context?: Record<string,unknown>;
};
type Active = { controller: AbortController; done: Promise<void>; canCancel: boolean; reason?: 'user' | 'shutdown' | 'timeout' };
function contextError(error: any, secrets: string[]) {
  const fileErrors: Record<string,string> = {ENOENT:'找不到已保存的原生会话，请先继续任务保存会话', EACCES:'无法访问会话记录，请检查文件权限', EPERM:'会话文件被占用或无权访问，请稍后重试', ENOSPC:'磁盘空间不足，未保存压缩结果', EISDIR:'原生会话路径不是文件'};
  return fileErrors[error?.code] || redactModelSecrets(String(error?.message || '上下文压缩失败'), secrets).slice(0,1200);
}

// Maintenance cannot discover resources, run a tool, or resume the agent loop.
const emptyResources: ResourceLoader = {
  getExtensions: () => ({ extensions:[], errors:[], runtime:createExtensionRuntime() }),
  getSkills: () => ({ skills:[], diagnostics:[] }), getPrompts: () => ({ prompts:[], diagnostics:[] }),
  getThemes: () => ({ themes:[], diagnostics:[] }), getAgentsFiles: () => ({ agentsFiles:[] }),
  getSystemPrompt: () => '', getSystemPromptSource: () => undefined,
  getAppendSystemPrompt: () => [], getAppendSystemPromptSources: () => [], extendResources: () => {}, reload: async () => {},
};

@Injectable()
export class AgentContext implements OnApplicationBootstrap, OnModuleDestroy {
  private active = new Map<string, Active>();
  private closing = false;
  constructor(@Inject(Database) private db: Database, @Inject(Config) private config: Config,
    @Inject(ModelsService) private models: ModelsService, @Inject(ProjectsService) private projects: ProjectsService,
    @Inject(UsageService) private usage: UsageService) {}

  private async paths(task: any, operationId?: string) {
    const directory = await workspacePath(this.config.dataDir, `runtime/${task.owner_id}/${task.id}`);
    if (!task.session_path) throw new BadRequestException('该任务尚无已保存的模型会话');
    const source = await workspacePath(directory, relative(directory, resolve(task.session_path)).replaceAll('\\','/'));
    if (source !== resolve(task.session_path)) throw new BadRequestException('原生会话路径无效');
    if (operationId && !/^[a-f0-9-]{36}$/.test(operationId)) throw Error('压缩记录标识无效');
    const stage = operationId ? await workspacePath(directory, `context-${operationId}.jsonl.tmp`) : undefined;
    return { directory, source, stage };
  }
  private publicOperation(operation?: Operation) {
    if (!operation) return null;
    const { instructionHash, usageId, installedHash, ...publicValue } = operation;
    return publicValue;
  }
  async detail(task: any) {
    let row = await this.db.one('SELECT status,session_path,agent_state FROM tasks WHERE id=$1', [task.id]);
    if (contextBusy(row?.agent_state?.contextOperation) && !this.active.has(task.id)) {
      await this.recover({...task,...row});
      row = await this.db.one('SELECT status,session_path,agent_state FROM tasks WHERE id=$1', [task.id]);
    }
    const current = { ...task, ...row }, operation: Operation | undefined = row?.agent_state?.contextOperation;
    const model = await this.models.resolve(task.owner_id), secrets = modelSecrets(model), window = row?.agent_state?.context?.contextWindow || model.options?.contextWindow || defaultContextWindow;
    const busy = contextBusy(operation), executing = ['queued','running'].includes(current.status);
    const value: any = { operation:this.publicOperation(operation), busy, executing, readOnly:task.readOnly,
      model:{ name:task.model || model.model, provider:model.provider, contextWindow:window }, canCompact:false, version:null,
      context:row?.agent_state?.context || null, history:[], reason:'' };
    if (executing) {
      value.reason = '请等待任务结束或先停止，再手动压缩';
      value.history = (await this.db.rows("SELECT data,created FROM events WHERE task_id=$1 AND type='agent_compaction' ORDER BY id DESC LIMIT 10", [task.id])).map(event => ({...event.data, timestamp:event.created}));
      return value;
    }
    try {
      const paths = await this.paths(current), snapshot = await readNativeContext(paths.source, window);
      value.version = snapshot.version; value.context = snapshot.context;
      value.history = snapshot.branch.filter(entry => entry.type === 'compaction').slice(-10).reverse().map(entry => ({
        ...publicCompaction(entry, secrets), entryId:entry.id, timestamp:entry.timestamp, success:true,
      }));
      value.reason = busy ? '正在整理对话上下文' : !model.apiKey || !model.model ? '请先配置模型服务' : !snapshot.canCompact ? '对话尚短或已经压缩，无需再次整理' : task.readOnly ? '仅任务发起人可以压缩' : '';
      if (task.workspace_id) await requireActiveWorkspace(this.db, task.owner_id, task.workspace_id);
      value.canCompact = !value.reason;
    } catch (error) { value.reason = contextError(error,secrets); }
    return value;
  }
  async start(task: any, request: Request) {
    if (this.closing) throw new ConflictException('服务正在关闭，请稍后再试');
    if (task.project_id) await this.projects.get(task.owner_id, task.project_id, 'write');
    const model = await this.models.require(task.owner_id, task.model), window = model.options?.contextWindow || defaultContextWindow;
    const accepted = await this.db.transaction(async tx => {
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [task.owner_id]);
      const duplicate = (await tx.query("SELECT data FROM events WHERE task_id=$1 AND type='context_compaction' AND data->>'id'=$2 ORDER BY id DESC LIMIT 1", [task.id, request.idempotencyKey])).rows[0];
      if (duplicate) {
        if (duplicate.data.version !== request.version || duplicate.data.instructionHash !== contextHash(request.instructions)) throw new ConflictException('相同请求标识已用于其他压缩内容，请刷新');
        return { operation:duplicate.data as Operation, duplicate:true };
      }
      await requireActiveWorkspace(tx, task.owner_id, task.workspace_id);
      const row = (await tx.query('SELECT * FROM tasks WHERE id=$1 FOR UPDATE', [task.id])).rows[0];
      if (!row || ['queued','running'].includes(row.status)) throw new ConflictException('请先停止任务，等待本轮结束后再压缩');
      await requireContextIdle(tx, task.id);
      if ((await tx.query(`SELECT id FROM tasks WHERE owner_id=$1 AND ${contextBusySql}`, [task.owner_id])).rows.length || this.active.size >= this.config.concurrency)
        throw new ConflictException('已有上下文整理正在处理，请稍后再试');
      const paths = await this.paths(row), snapshot = await readNativeContext(paths.source, window);
      if (snapshot.version !== request.version) throw new ConflictException('对话已变化，请刷新上下文后重新压缩');
      if (!snapshot.canCompact) throw new BadRequestException('对话尚短或已经压缩，没有可整理的早期内容');
      const operation: Operation = { id:request.idempotencyKey, version:snapshot.version, instructionHash:contextHash(request.instructions), usageId:randomUUID(), status:'running', startedAt:new Date().toISOString(), model:model.model, provider:model.provider, contextWindow:window };
      await this.save(tx, task.id, operation);
      return { operation, duplicate:false, task:row };
    });
    if (!accepted.duplicate) {
      const active: Active = { controller:new AbortController(), done:Promise.resolve(), canCancel:true };
      this.active.set(task.id, active);
      active.done = this.execute(accepted.task, accepted.operation, model, request.instructions, active)
        .catch(error => console.error('Context maintenance persistence:', redactModelSecrets((error as Error).message, modelSecrets(model))))
        .finally(() => this.active.delete(task.id));
    }
    return { operation:this.publicOperation(accepted.operation), duplicate:accepted.duplicate };
  }
  async cancel(task: any, id: string) {
    const active = this.active.get(task.id);
    const row = await this.db.one('SELECT agent_state FROM tasks WHERE id=$1', [task.id]), operation: Operation | undefined = row?.agent_state?.contextOperation;
    if (!operation || operation.id !== id) throw new ConflictException('压缩记录已变化，请刷新');
    if (!contextBusy(operation)) return { operation:this.publicOperation(operation) };
    if (!active || !active.canCancel) throw new ConflictException('正在保存压缩结果，请等待完成后查看');
    active.reason = 'user'; active.controller.abort(new Error('用户取消了压缩'));
    return { operation:{...this.publicOperation(operation), status:'cancelling'} };
  }
  private async save(tx: Sql, taskId: string, operation: Operation) {
    await tx.query("UPDATE tasks SET agent_state=jsonb_set(agent_state,'{contextOperation}',$2::jsonb) || $3::jsonb,updated=now() WHERE id=$1", [taskId, JSON.stringify(operation), JSON.stringify(operation.status === 'completed' && operation.context ? {context:operation.context} : {})]);
    await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'context_compaction',$2)", [taskId, JSON.stringify(operation)]);
  }
  private async finish(task: any, operation: Operation) {
    await this.db.transaction(async tx => {
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [task.owner_id]);
      const row = (await tx.query('SELECT agent_state FROM tasks WHERE id=$1 FOR UPDATE', [task.id])).rows[0];
      if (row?.agent_state?.contextOperation?.id !== operation.id) throw Error('压缩操作的会话锁已变化');
      if (operation.result?.usage) await this.usage.record(task.owner_id, task.id, operation.result.usage, {sql:tx, id:operation.usageId,model:operation.model,provider:operation.provider});
      await this.save(tx, task.id, operation);
    });
  }
  private async execute(task: any, operation: Operation, model: ModelConfig, instructions: string, active: Active) {
    let session: AgentSession | undefined, stage: string | undefined, installed = false;
    const signal = active.controller.signal, secrets = modelSecrets(model);
    const timer = setTimeout(() => { if (active.canCancel) { active.reason = 'timeout'; active.controller.abort(new Error('上下文压缩超时，请稍后重试')); } }, Math.min(this.config.timeout,180000)); timer.unref();
    const abort = () => session?.abortCompaction(); signal.addEventListener('abort',abort);
    try {
      signal.throwIfAborted();
      const paths = await this.paths(task, operation.id); stage = paths.stage!;
      const before = await readNativeContext(paths.source, operation.contextWindow);
      if (before.version !== operation.version) throw Error('对话内容已变化，未执行压缩');
      const handle = await open(stage,'wx',0o600);
      try { await handle.writeFile(before.bytes); await handle.sync(); } finally { await handle.close(); }
      const manager = SessionManager.open(stage, paths.directory, paths.directory);
      const runtime = await createModelRuntime(model, paths.directory, model.options?.maxOutputTokens || 4096, signal);
      signal.throwIfAborted();
      ({session} = await createAgentSession({cwd:paths.directory, agentDir:paths.directory, sessionManager:manager, modelRuntime:runtime,
        model:runtime.getModel('zelos',model.model)!, thinkingLevel:model.options?.reasoning ? model.options.thinkingLevel : 'off',
        noTools:'all', tools:[], resourceLoader:emptyResources,
        settingsManager:SettingsManager.inMemory({compaction:contextSettings(operation.contextWindow), retry:{enabled:false, maxRetries:0, provider:{maxRetries:0,timeoutMs:120000,maxRetryDelayMs:0}}}),
      }));
      session.subscribe(event => { if (event.type === 'compaction_start' && signal.aborted) session!.abortCompaction(); });
      signal.throwIfAborted();
      const result = await session.compact(instructions || undefined);
      operation.result = publicCompaction(result,secrets);
      signal.throwIfAborted();
      const after = await readNativeContext(stage,operation.contextWindow);
      operation.entryId = after.branch.filter(entry => entry.type === 'compaction').at(-1)?.id;
      if (!operation.entryId) throw Error('压缩完成但未生成原生摘要条目');
      operation.context = after.context; operation.installedHash = after.version;
      const original = await readNativeContext(paths.source,operation.contextWindow);
      if (original.version !== operation.version) throw Error('原会话在压缩时被修改，未覆盖原记录');
      signal.throwIfAborted(); active.canCancel = false;
      // Persist enough to reconcile the file/DB commit window without calling
      // the model again. Once prepared, cancellation cannot undo installation.
      operation.status = 'prepared'; await this.finish(task,operation);
      const flushed = await open(stage,'r+'); try { await flushed.sync(); } finally { await flushed.close(); }
      if ((await readNativeContext(paths.source,operation.contextWindow)).version !== operation.version)
        throw Error('原会话在保存摘要时被修改，未覆盖原记录');
      await rename(stage,paths.source); installed = true;
      operation.status = 'completed'; operation.finishedAt = new Date().toISOString();
      await this.finish(task,operation);
    } catch (error) {
      // A committed native file with failed DB acknowledgement is recovered by
      // its hash on restart. Never report that its compaction was rolled back.
      if (installed) throw error;
      operation.status = signal.aborted ? active.reason === 'user' ? 'cancelled' : 'interrupted' : 'failed';
      operation.error = contextError(signal.aborted ? signal.reason : error,secrets);
      operation.finishedAt = new Date().toISOString();
      await this.finish(task,operation);
    } finally {
      clearTimeout(timer); signal.removeEventListener('abort',abort); session?.dispose();
      // Recovery only reconciles the installed source; it never installs a stage.
      if (stage) await unlink(stage).catch(error => { if(error.code !== 'ENOENT') console.error('Context stage cleanup:',error.code); });
    }
  }
  async onApplicationBootstrap() {
    const tasks = await this.db.rows(`SELECT * FROM tasks WHERE ${contextBusySql}`);
    for (const task of tasks) await this.recover(task);
  }
  private async recover(task: any) {
    const operation = task.agent_state.contextOperation as Operation;
    let stage: string | undefined;
    try {
      const paths = await this.paths(task,operation.id), current = await readNativeContext(paths.source,operation.contextWindow); stage=paths.stage;
      operation.status = operation.installedHash && current.version === operation.installedHash ? 'completed' : 'interrupted';
      operation.error = operation.status === 'completed' ? undefined : '服务重启中断了压缩，未自动重试。请检查当前上下文后再操作';
    } catch {
      operation.status = 'interrupted'; operation.error = '压缩恢复核对失败，请检查原生会话记录后刷新';
    }
    operation.finishedAt = new Date().toISOString();
    await this.finish(task,operation);
    if(stage) await unlink(stage).catch(error=>{if(error.code!=='ENOENT')console.error('Context stage cleanup:',error.code);});
  }
  async onModuleDestroy() {
    this.closing = true;
    for (const active of this.active.values()) if (active.canCancel) { active.reason = 'shutdown'; active.controller.abort(new Error('服务正在关闭，压缩已中断')); }
    await Promise.allSettled([...this.active.values()].map(active => active.done));
  }
}
