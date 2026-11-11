import { storage } from './storage.js';
import { defaultContextWindow } from "./agent-policy.js";
import { agentPolicy, conversationRuntimeSettings } from './agent-policy.js';
import { AgentRecovery, type RecoveryState } from './agent-recovery.js';
import { BadRequestException, ConflictException, Inject, Injectable, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { open, rename, unlink,stat } from './guarded-fs.mjs';
import { relative, resolve } from 'node:path';
import { createAgentSession, createExtensionRuntime, SessionManager, SettingsManager, parseSessionEntries, type AgentSession, type ResourceLoader } from '@earendil-works/pi-coding-agent';
import { Database, type Sql } from './database.js';
import { Config } from './config.js';
import { ModelsService, type ModelConfig } from './models.js';
import { ProjectsService } from './projects.js';
import { UsageService } from './usage.js';
import { createModelRuntime, recordSessionModelSelection } from './model-runtime.js';
import { streamSummary, runtimeSummaryOptions } from './model-summary.js';
import { modelSecrets, redactModelSecrets } from './model-headers.js';
import { workspacePath } from './workspace.js';
import { requireActiveWorkspace } from './workspace-lifecycle.js';
import { contextBusy, contextBusySql, requireContextIdle } from './agent-context-state.js';
import { contextHash, publicCompaction, readNativeContext } from './agent-context-native.js';
import { pendingInputSql } from './agent-input-state.js';
import { navigationPresentation } from './conversation-presentation.js';
import { conversationTree } from './conversation-tree.js';
import type { ModelPricing } from './model-pricing.js';
import {resolveModelPricing} from './model-pricing.js';
import { AgentService } from './agent.js';
import {harnessVersions} from './harness-diagnostics.js';
import {nativeHarnessSettings} from './harness-settings.js';
import {sessionModelProvider,storedThinkingLevel} from './session-model.js';
import {observeModelUsage} from './model-stream-usage.js';
import {observeModelRequest} from './model-observation.js';
import {executionTiming} from './execution-scheduler.js';
import {taskWorkspaceRoot} from './workspace-catalog.js';
import {summaryPreparation} from './summary-preparation.js';
import {getCurrentTools} from './model-context-guard.js';
import {capacityIdentity,applyReportedCapacity,restoreReportedCapacities} from './provider-capacity.js';

type Request = { idempotencyKey: string; version: string; instructions: string; targetId?: string; summarize?: boolean };
type Operation = {
  selection?:{model:string;provider:string;thinkingLevel:string};
  kind?: 'tree'; targetId?: string; summarize?: boolean; viewId?: string;
  navigationSummary?: { summary: string; summaryTruncated: boolean; usage?: { input: number; output: number; cacheRead: number; cacheWrite: number } };
  id: string; version: string; instructionHash: string; usageId: string; startedAt: string; finishedAt?: string;
  status: 'running' | 'cancelling' | 'prepared' | 'completed' | 'failed' | 'cancelled' | 'interrupted';
  model: string; provider: string; contextWindow: number; error?: string; installedHash?: string; entryId?: string;
  result?: ReturnType<typeof publicCompaction>; context?: Record<string,unknown>;
  recovery?: RecoveryState;
  pricing?: ModelPricing;
  modelCalls?:{id:string;model:string;provider:string;pricing?:ModelPricing;usage:any}[];
  measurement?:{source:'host-monotonic';durationMs:number;tokenSource:'pi-sdk-estimate';settings:ReturnType<SettingsManager['getCompactionSettings']>|ReturnType<SettingsManager['getBranchSummarySettings']>};
};
type Active = { controller: AbortController; done: Promise<void>; canCancel: boolean; reason?: 'user' | 'shutdown' };
function contextError(error: any, secrets: string[]) {
  const fileErrors: Record<string,string> = {ENOENT:'找不到已保存的原生会话，请先继续任务保存会话', EACCES:'无法访问会话记录，请检查文件权限', EPERM:'会话文件被占用或无权访问，请稍后重试', ENOSPC:'磁盘空间不足，未保存会话变更', EISDIR:'原生会话路径不是文件'};
  return fileErrors[error?.code] || redactModelSecrets(String(error?.message || '上下文操作失败'), secrets).slice(0,1200);
}

// Maintenance binds authorized plugin lifecycle hooks against the staged
// session; tools and the agent loop remain unavailable during this transaction.
const emptyResources: ResourceLoader = {
  getExtensions: () => ({ extensions:[], errors:[], runtime:createExtensionRuntime() }),
  getSkills: () => ({ skills:[], diagnostics:[] }), getPrompts: () => ({ prompts:[], diagnostics:[] }),
  getThemes: () => ({ themes:[], diagnostics:[] }), getAgentsFiles: () => ({ agentsFiles:[] }),
  getSystemPrompt: () => '', getSystemPromptSource: () => undefined,
  getAppendSystemPrompt: () => [], getAppendSystemPromptSources: () => [], extendResources: () => {}, reload: async () => {},
};

@Injectable()
export class AgentContext implements OnApplicationBootstrap, OnModuleDestroy {
  private detailCache=new Map<string,{signature:string;value:any}>();
  private active = new Map<string, Active>();
  private closing = false;
  constructor(@Inject(Database) private db: Database, @Inject(Config) private config: Config,
    @Inject(ModelsService) private models: ModelsService, @Inject(ProjectsService) private projects: ProjectsService,
    @Inject(UsageService) private usage: UsageService,
    @Inject(AgentService) private agent: AgentService) {}

  private async paths(task: any, operationId?: string) {
    const directory = storage.session(this.config.dataDir, task);
    if (!task.session_path) throw new BadRequestException('该任务尚无已保存的模型会话');
    const source = await workspacePath(directory, relative(directory, resolve(task.session_path)).replaceAll('\\','/'));
    if (source !== resolve(task.session_path)) throw new BadRequestException('原生会话路径无效');
    if (operationId && !/^[a-f0-9-]{36}$/.test(operationId)) throw Error('上下文操作标识无效');
    const stage = operationId ? await workspacePath(directory, `context-${operationId}.jsonl.tmp`) : undefined;
    return { directory, source, stage };
  }
  private publicOperation(operation?: Operation) {
    if (!operation) return null;
    const { instructionHash, usageId, installedHash, modelCalls, ...publicValue } = operation;
    return publicValue;
  }
  private async compactionSettings(task:any,model:ModelConfig){
    const user=await this.db.one('SELECT settings FROM users WHERE id=$1',[task.owner_id]);
    const harness=await this.agent.effectiveHarness(task,model);
    return SettingsManager.inMemory(conversationRuntimeSettings(agentPolicy(user?.settings?.agent),harness as import('./harness-settings.js').HarnessSettings,model.options?.contextWindow,model.options?.maxOutputTokens))
      .getCompactionSettings({provider:sessionModelProvider(model),id:model.model} as any);
  }
  async detail(task: any) {
    let row = await this.db.one('SELECT status,session_path,agent_state FROM tasks WHERE id=$1', [task.id]);
    if (contextBusy(row?.agent_state?.contextOperation) && !this.active.has(task.id)) {
      await this.recover({...task,...row});
      row = await this.db.one('SELECT status,session_path,agent_state FROM tasks WHERE id=$1', [task.id]);
    }
    const current = { ...task, ...row }, operation: Operation | undefined = row?.agent_state?.contextOperation;
    let model=await this.models.resolveTask(task.owner_id,task.id),modelError='';try{model=await this.models.require(task.owner_id,task.model,task.thinking_level,task.model_provider,task.id);}catch(error){modelError=(error as Error).message;}
    const busy = contextBusy(operation), executing = ['queued','running','waiting'].includes(current.status);
    const savedContext = row?.agent_state?.context;
    // Live runs/maintenance retain their bound model capacity. Idle history
    // follows current model settings rather than a previous fallback snapshot.
    const secrets = modelSecrets(model), window =
      ((executing || busy || modelError) && savedContext?.contextWindow) || model.options?.contextWindow || savedContext?.contextWindow || defaultContextWindow;
    const savedTokens = savedContext?.tokens;
    const value: any = { operation:this.publicOperation(operation), busy, executing, readOnly:task.readOnly,
      model:{ name:task.model || model.model, provider:model.provider, contextWindow:window }, canCompact:false, version:null,
      context:savedContext ? { ...savedContext, contextWindow:window, percent:typeof savedTokens === 'number' ? savedTokens / window * 100 : null } : null,
      history:[], reason:'',runtime:this.agent.runtimeDiagnostics(task.id) };
    value.requests=(await this.db.rows("SELECT data FROM events WHERE task_id=$1 AND type='model_request' ORDER BY id DESC LIMIT 20",[task.id])).map(event=>event.data);
    if (executing) {
      value.reason = '请等待任务结束或先停止，再手动压缩';
      value.history = (await this.db.rows("SELECT data,created FROM events WHERE task_id=$1 AND type='agent_compaction' ORDER BY id DESC LIMIT 10", [task.id])).map(event => ({...event.data, timestamp:event.created}));
      return value;
    }
    try {
      const effective=await this.compactionSettings(current,model);
      value.compactionSettings=effective;
      const paths = await this.paths(current),info=await stat(paths.source,{bigint:true});
      const identity=capacityIdentity(task.id,model);
      const signature=JSON.stringify([String(info.ino),String(info.size),String(info.mtimeNs),String(info.ctimeNs),window,effective,identity]);
      let cached=this.detailCache.get(paths.source);
      if(cached?.signature!==signature){
        const read=await readNativeContext(paths.source,window,effective,identity);
        const after=await stat(paths.source,{bigint:true});if(after.mtimeNs!==info.mtimeNs||after.ctimeNs!==info.ctimeNs||after.size!==info.size)throw Error('原生会话正在变化，请稍后刷新');
        cached={signature,value:{version:read.version,context:read.context,canCompact:read.canCompact,history:read.branch.filter(entry=>entry.type==='compaction').slice(-10).reverse()}};
        this.detailCache.delete(paths.source);this.detailCache.set(paths.source,cached);
        if(this.detailCache.size>24)this.detailCache.delete(this.detailCache.keys().next().value!);
      }
      const snapshot=cached.value;
      value.version = snapshot.version; value.context = snapshot.context;
      value.model.contextWindow=snapshot.context.contextWindow;
      value.history = snapshot.history.map((entry:any) => ({
        ...publicCompaction(entry, secrets), entryId:entry.id, timestamp:entry.timestamp, success:true,
      }));
      value.reason = busy ? operation?.kind === 'tree' ? '正在切换会话节点' : '正在整理对话上下文' : modelError || (!snapshot.canCompact ? '对话尚短或已经压缩，无需再次整理' : task.readOnly ? '仅任务发起人可以压缩' : '');
      if (task.workspace_id) await requireActiveWorkspace(this.db, task.owner_id, task.workspace_id);
      value.canCompact = !value.reason;
    } catch (error) { value.reason = contextError(error,secrets); }
    return value;
  }
  async diagnostics(task:any){
    const [versions,space,plugins,mcp,events,usage,operations,requests,catalog,executions]=await Promise.all([
      harnessVersions(),this.db.one('SELECT w.execution_target,s.operation AS plugin_operation,w.plugin_runtime FROM workspace_catalog w LEFT JOIN pi_package_state s ON s.owner_id=w.owner_id WHERE w.id=$1 AND w.owner_id=$2',[task.workspace_id,task.owner_id]),
      this.db.rows("SELECT id,revision,scope,metadata,enabled FROM pi_packages WHERE owner_id=$1 AND scope='account'",[task.owner_id]),
      this.db.rows('SELECT id,name,target,version,enabled,checked_at,catalog,error FROM mcp_servers WHERE owner_id=$1 AND (workspace_id=$2 OR workspace_id IS NULL)',[task.owner_id,task.workspace_id]),
      this.db.rows('SELECT type,count(*)::int AS count FROM events WHERE task_id=$1 GROUP BY type ORDER BY type',[task.id]),
      this.db.rows("SELECT provider,model,purpose,count(*)::int AS calls,sum(input_tokens)::text AS input,sum(output_tokens)::text AS output,sum(cache_tokens)::text AS cache FROM usage_entries WHERE resource_id=$1 AND owner_id=$2 GROUP BY provider,model,purpose ORDER BY provider,model,purpose",[task.id,task.owner_id]),
      this.db.one('SELECT status,permission_mode,extension_operation,resource_refresh,file_checkpoint_operation,agent_state FROM tasks WHERE id=$1 AND owner_id=$2',[task.id,task.owner_id]),
      this.db.rows("SELECT data FROM events WHERE task_id=$1 AND type='model_request' ORDER BY id DESC LIMIT 100",[task.id]),
      this.db.one("SELECT data FROM events WHERE task_id=$1 AND type='capability_catalog' ORDER BY id DESC LIMIT 1",[task.id]),
      this.db.rows("SELECT id,status,result FROM execution_calls WHERE task_id=$1 AND owner_id=$2 ORDER BY updated DESC LIMIT 100",[task.id,task.owner_id]),
    ]);
    const operation=(value:any)=>value?{id:value.id,status:value.status,startedAt:value.startedAt,finishedAt:value.finishedAt,failed:!!value.error}:undefined;
    const runtime=space?.plugin_runtime,live=this.agent.runtimeDiagnostics(task.id);
    return {format:'zelos-harness-diagnostics',version:1,createdAt:new Date().toISOString(),versions,
      task:{id:task.id,status:operations?.status,permission:operations?.permission_mode,target:space?.execution_target||'cloud'},runtime:live,
      requests:requests.map(row=>row.data),requestLimit:100,
      capabilities:'capabilities' in live?live.capabilities:catalog?.data,
      executions:executions.map(row=>({id:row.id,status:row.status,scheduling:executionTiming(row.result?.scheduling)})),
      operations:{context:operation(operations?.agent_state?.contextOperation),extension:operation(operations?.extension_operation),resources:operation(operations?.resource_refresh),checkpoint:operation(operations?.file_checkpoint_operation),packages:operation(space?.plugin_operation)},
      plugins:{installed:plugins.map(row=>({id:row.id,revision:row.revision,scope:row.scope,enabled:row.enabled,restoreRequired:!!row.metadata?.restoreRequired})),
        lastLoad:runtime?.version?{sdkVersion:runtime.sdkVersion,target:runtime.target,platform:runtime.platform,node:runtime.node,checkedAt:runtime.checkedAt,
          extensions:runtime.extensions.map((entry:any)=>({name:entry.name,tools:entry.tools,commands:entry.commands,flags:entry.flags.map((flag:any)=>({name:flag.name,type:flag.type,configured:flag.configured})),adaptations:entry.adaptations,terminal:entry.terminal,conditions:entry.conditions})),errors:runtime.errors.length}:undefined},
      mcp:mcp.map(row=>({id:row.id,name:row.name,target:row.target,version:row.version,enabled:row.enabled,checkedAt:row.checked_at,tools:row.catalog.length,failed:!!row.error})),events,usage,
      contents:'环境版本、运行状态、配置策略、能力清单与汇总计数；不包含消息正文、工具参数和结果、请求头、认证凭据或本地路径。',
    };
  }
  async start(task: any, request: Request) {
    if (this.closing) throw new ConflictException('服务正在关闭，请稍后再试');
    if (task.project_id) await this.projects.get(task.owner_id, task.project_id, 'write');
    const configured = request.targetId && !request.summarize ? await this.models.resolveTask(task.owner_id,task.id) : await this.models.require(task.owner_id, task.model,task.thinking_level,task.model_provider,task.id);
    const model = { ...configured, model: request.targetId&&!request.summarize?configured.model||'unconfigured':task.model || configured.model || 'unconfigured' }, window = model.options?.contextWindow || defaultContextWindow;
    const effective=await this.compactionSettings(task,model);
    const instructionHash = request.targetId ? contextHash(JSON.stringify([request.instructions, request.targetId, !!request.summarize])) : contextHash(request.instructions);
    const accepted = await this.db.transaction(async tx => {
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [task.owner_id]);
      const duplicate = (await tx.query("SELECT data FROM events WHERE task_id=$1 AND type IN ('context_compaction','context_navigation') AND data->>'id'=$2 ORDER BY id DESC LIMIT 1", [task.id, request.idempotencyKey])).rows[0];
      if (duplicate) {
        if (duplicate.data.version !== request.version || duplicate.data.instructionHash !== instructionHash || (duplicate.data.kind === 'tree') !== !!request.targetId) throw new ConflictException('相同请求标识已用于其他上下文操作，请刷新');
        return { operation:duplicate.data as Operation, duplicate:true };
      }
      const row = (await tx.query('SELECT * FROM tasks WHERE id=$1 FOR UPDATE', [task.id])).rows[0];
      if (!row || ['queued','running','waiting'].includes(row.status)) throw new ConflictException('请先停止任务，等待本轮结束后再整理或切换上下文');
      await requireActiveWorkspace(tx, task.owner_id, row.workspace_id);
      if ((row.model||configured.model) !== (task.model||configured.model) || (row.model_provider||'zelos') !== (task.model_provider||'zelos')) throw new ConflictException('会话模型已变化，请刷新后重试');
      // Read the conversation override under its lock, without issuing a second
      // database connection from inside PGlite's transaction.
      const selectedModel = { ...model, options: { ...model.options!, thinkingLevel: row.thinking_level } };
      await requireContextIdle(tx, task.id);
      if ((await tx.query(`SELECT id FROM tasks WHERE owner_id=$1 AND ${contextBusySql}`, [task.owner_id])).rows.length || this.active.size >= this.config.concurrency)
        throw new ConflictException('已有上下文整理正在处理，请稍后再试');
      const paths = await this.paths(row), snapshot = await readNativeContext(paths.source, window,effective,capacityIdentity(task.id,model));
      selectedModel.options.contextWindow=snapshot.context.contextWindow;
      if (snapshot.version !== request.version) throw new ConflictException('对话已变化，请刷新上下文后重试');
      if (request.targetId) {
        if ((await tx.query(pendingInputSql, [task.id])).rows.length) throw new ConflictException('还有未交付的补充要求，请先处理或撤回，再切换节点');
        const manager = SessionManager.inMemory(paths.directory, undefined, snapshot.entries);
        conversationTree(manager, []);
        if (!manager.getEntry(request.targetId)) throw new BadRequestException('所选会话节点不存在，请刷新会话树');
      } else if (!snapshot.canCompact) throw new BadRequestException('对话尚短或已经压缩，没有可整理的早期内容');
      const operation: Operation = { ...(request.targetId ? { kind: 'tree' as const, targetId: request.targetId, summarize: !!request.summarize } : {}), id:request.idempotencyKey, version:snapshot.version, instructionHash, usageId:randomUUID(), status:'running', startedAt:new Date().toISOString(), model:model.model, provider:model.provider, contextWindow:snapshot.context.contextWindow };
      await this.save(tx, task.id, operation);
      return { operation, duplicate:false, task:row, model:selectedModel };
    });
    if (!accepted.duplicate) {
      const model = accepted.model!;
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
    if (!operation || operation.id !== id) throw new ConflictException('上下文操作已变化，请刷新');
    if (!contextBusy(operation)) return { operation:this.publicOperation(operation) };
    if (!active || !active.canCancel) throw new ConflictException('正在保存会话变更，请等待完成后查看');
    active.reason = 'user'; active.controller.abort(new Error(operation.kind === 'tree' ? '用户取消了节点切换' : '用户取消了压缩'));
    return { operation:{...this.publicOperation(operation), status:'cancelling'} };
  }
  private async save(tx: Sql, taskId: string, operation: Operation) {
    await tx.query("UPDATE tasks SET agent_state=jsonb_set(agent_state,'{contextOperation}',$2::jsonb) || $3::jsonb,updated=now() WHERE id=$1", [taskId, JSON.stringify(operation), JSON.stringify(operation.status === 'completed' && operation.context ? {context:operation.context} : {})]);
    await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,$2,$3)", [taskId, operation.kind === 'tree' ? 'context_navigation' : 'context_compaction', JSON.stringify(operation)]);
  }
  private async finish(task: any, operation: Operation) {
    await this.db.transaction(async tx => {
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [task.owner_id]);
      const row = (await tx.query('SELECT agent_state FROM tasks WHERE id=$1 FOR UPDATE', [task.id])).rows[0];
      if (row?.agent_state?.contextOperation?.id !== operation.id) throw Error('上下文操作的会话锁已变化');
      const usage = operation.navigationSummary?.usage || operation.result?.usage;
      if (usage&&!operation.modelCalls?.length) await this.usage.record(task.owner_id, task.id, usage, {sql:tx, id:operation.usageId,model:operation.model,provider:operation.provider, pricing:operation.pricing, purpose:operation.kind === 'tree' ? 'branch' : 'compaction'});
      if (operation.kind === 'tree' && operation.status === 'completed') {
        if (!(await tx.query('SELECT id FROM conversation_views WHERE id=$1 AND task_id=$2', [operation.viewId, task.id])).rows.length) throw Error('缺少分支展示快照，不能完成切换');
        await tx.query("UPDATE tasks SET conversation_view_id=$2,status='completed',output='',error=NULL,file_ids='[]',agent_state='{}' WHERE id=$1", [task.id, operation.viewId]);
      }
      if(operation.status==='completed'&&operation.selection)await tx.query('UPDATE tasks SET model=$2,model_provider=$3,thinking_level=$4 WHERE id=$1',[task.id,operation.selection.model,operation.selection.provider,operation.selection.thinkingLevel]);
      await this.save(tx, task.id, operation);
    });
  }
  private async execute(task: any, operation: Operation, model: ModelConfig, instructions: string, active: Active) {
    operation.pricing = model.pricing;
    let session: AgentSession | undefined, stage: string | undefined, installed = false;
    let extensions:Awaited<ReturnType<AgentService['maintenanceExtensions']>>|undefined;
    let borrowed:Awaited<ReturnType<AgentService['borrowMaintenance']>>,restoreStream:(()=>void)|undefined,unsubscribe:(()=>void)|undefined;
    const signal = active.controller.signal, secrets = modelSecrets(model);
    let updates = Promise.resolve(), updateError: unknown;
    const recovery = new AgentRecovery(text => redactModelSecrets(text, secrets), value => {
      operation.recovery = value;
      const snapshot = structuredClone(operation);
      updates = updates.then(() => this.db.transaction(tx => this.save(tx, task.id, snapshot))).catch(error => {
        updateError ||= error; active.controller.abort(new Error('操作状态保存失败，已停止本次上下文操作'));
      });
    }, operation.kind === 'tree' ? 'branch' : 'compaction');
    const abort = () => operation.kind === 'tree' ? session?.abortBranchSummary() : session?.abortCompaction(); signal.addEventListener('abort',abort);
    try {
      signal.throwIfAborted();
      const paths = await this.paths(task, operation.id); stage = paths.stage!;
      const before = await readNativeContext(paths.source, operation.contextWindow);
      if (before.version !== operation.version) throw Error('对话内容已变化，未执行本次上下文操作');
      await before.copyTo(stage);
      const cwd=taskWorkspaceRoot(this.config.dataDir,task);
      const manager = SessionManager.open(stage, paths.directory, cwd);
      borrowed=await this.agent.borrowMaintenance(task,manager,model,operation.id,signal);session=borrowed?.session;
      const structural=operation.kind==='tree'&&!operation.summarize;
      const runtime = session?.modelRuntime||await createModelRuntime(model, paths.directory, model.options?.maxOutputTokens || 4096, signal,true,structural,{home:this.config.dataDir,ownerId:task.owner_id,workspaceId:task.workspace_id||undefined,taskId:task.id});
      if(!borrowed)extensions=await this.agent.maintenanceExtensions(task,signal,()=>session!,secrets,model,operation.id,runtime);
      if(!structural&&!runtime.getModel(sessionModelProvider(model),model.model))throw Error('所选模型已移除，请重新选择模型');
      const user = await this.db.one('SELECT settings FROM users WHERE id=$1', [task.owner_id]);
      signal.throwIfAborted();
      if(!session)({session} = await createAgentSession({cwd, agentDir:paths.directory, sessionManager:manager, modelRuntime:runtime,
        model:runtime.getModel(sessionModelProvider(model),model.model)!, thinkingLevel:model.options?.reasoning ? model.options.thinkingLevel : 'off',
        noTools:'all', tools:getCurrentTools(manager.buildSessionContext().messages).map((tool:any)=>tool.name), customTools:getCurrentTools(manager.buildSessionContext().messages).map((tool:any)=>({...tool,label:tool.name,execute:async()=>{throw Error('上下文维护期间不能执行工具');}})),resourceLoader:{...emptyResources,...extensions?.resources,getExtensions:()=>({extensions:[summaryPreparation(this.db,task.id),...(extensions?.extensions||[])],errors:[],runtime:createExtensionRuntime()})},
        settingsManager:SettingsManager.inMemory({...nativeHarnessSettings(extensions?.harness||{}),cacheWarming:'off', ...conversationRuntimeSettings(agentPolicy(user?.settings?.agent), extensions?.harness, operation.contextWindow, runtime.getModel(sessionModelProvider(model),model.model)?.maxTokens)}),
      }));
      const summaryStream=session.agent.streamFunction;
      restoreReportedCapacities(session,task.id,model);
      applyReportedCapacity(session,operation.contextWindow);
      restoreStream=()=>{session!.agent.streamFunction=summaryStream;};
      session.agent.streamFunction=async(selected,context,options)=>{
        operation.model=selected.id;operation.provider=selected.provider==='zelos'?model.provider:selected.provider;
        operation.pricing=selected.provider==='zelos'?model.pricing:resolveModelPricing({model:selected.id},selected);
        return streamSummary(async (target,input,request) => observeModelUsage(observeModelRequest(summaryStream,target,input,request,
          {runId:operation.id,purpose:operation.kind==='tree'?'branch':'compaction'},value=>{
            updates=updates.then(()=>this.db.query("INSERT INTO events(task_id,type,data) VALUES($1,'model_request',$2)",[task.id,JSON.stringify(value)])).then(()=>{});
          }),async message=>{
          const provider=message.provider==='zelos'?model.provider:message.provider||selected.provider,modelId=message.model||selected.id;
          const call={id:operation.usageId+':'+(operation.modelCalls?.length||0),provider,model:modelId,pricing:message.provider==='zelos'?model.pricing:resolveModelPricing({model:modelId},runtime.getModel(message.provider,modelId)||selected),usage:message.usage};
          (operation.modelCalls||=[]).push(call);const snapshot=structuredClone(operation);
          updates=updates.then(()=>this.db.transaction(async tx=>{await this.usage.record(task.owner_id,task.id,call.usage,{...call,sql:tx,purpose:operation.kind==='tree'?'branch':'compaction'});await this.save(tx,task.id,snapshot);}));
          await updates;
        }),selected,context,runtimeSummaryOptions(options),change=>{
          if(change.contextWindow){
            manager.appendCustomEntry('zelos:provider-capacity',{...capacityIdentity(task.id,model),provider:selected.provider,model:selected.id,contextWindow:change.contextWindow});
            applyReportedCapacity(session!,change.contextWindow,selected);
            if(session!.model?.id===selected.id&&session!.model.provider===selected.provider)operation.contextWindow=change.contextWindow;
          }
        });
      };
      if(extensions){
        // A lifecycle hook may customize the staged summary, but may not start
        // a second conversation while the source is locked for maintenance.
        session.sendUserMessage=async()=>{throw Error('请完成上下文维护后再发送消息');};
        session.sendCustomMessage=async()=>{throw Error('请完成上下文维护后再发送消息');};
        const ui=session.extensionRunner.getUIContext();
        await session.bindExtensions({mode:'rpc',abortHandler:()=>active.controller.abort(),shutdownHandler:()=>active.controller.abort(),
          uiContext:{...ui,notify:message=>{updates=updates.then(()=>extensions!.notify(message));}},onError:error=>{updates=updates.then(()=>extensions!.notify(error.error));}});
      }
      if (operation.kind !== 'tree') recordSessionModelSelection(session, manager);
      unsubscribe=session.subscribe(event => {
        if (event.type === 'compaction_start' && signal.aborted) session!.abortCompaction();
        recovery.observe(event, undefined, signal.aborted);
      });
      signal.throwIfAborted();
      const summaryStarted=performance.now();
      operation.measurement={source:'host-monotonic',durationMs:0,tokenSource:'pi-sdk-estimate',settings:operation.kind==='tree'?session.settingsManager.getBranchSummarySettings():session.settingsManager.getCompactionSettings(session.model)};
      try {
      if (operation.kind === 'tree') {
        const result = await session.navigateTree(operation.targetId!, { summarize: operation.summarize, customInstructions: instructions || undefined });
        if (result.cancelled) { signal.throwIfAborted(); throw Error('节点切换已取消'); }
        if (result.summaryEntry) {
          const summary = redactModelSecrets(result.summaryEntry.summary, secrets);
          operation.navigationSummary = { summary: summary.slice(0, 64000), summaryTruncated: summary.length > 64000, usage: result.summaryEntry.usage };
        }
        // Branch summaries have retry events, but no compaction_end event.
        // Settle their recovery state when the native operation resolves.
        recovery.complete();
        signal.throwIfAborted(); if(!structural)recordSessionModelSelection(session, manager);
        // Pi's branch()/resetLeaf() alone changes only the in-memory pointer.
        // A native hidden anchor persists this position without rerunning tools.
        operation.entryId = manager.appendCustomEntry('zelos:branch-position', { operationId: operation.id, targetId: operation.targetId });
        const rows = await this.db.rows('SELECT id,role,content,created FROM messages WHERE task_id=$1 ORDER BY created,id', [task.id]);
        await this.db.transaction(async tx => {
          await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [task.owner_id]);
          const events = (await tx.query('SELECT id,type,data,created FROM events WHERE task_id=$1 ORDER BY id', [task.id])).rows;
          const view = navigationPresentation(task.id, manager, rows, events, operation.targetId!, secrets);
          operation.viewId = operation.id;
          await tx.query('INSERT INTO conversation_views(id,task_id,anchor_id,cutoff,messages,events,draft) VALUES($1,$2,$3,$4,$5,$6,$7)',
            [operation.viewId, task.id, operation.entryId, view.cutoff, JSON.stringify(view.messages), JSON.stringify(view.events), JSON.stringify(view.draft)]);
        });
      } else operation.result = publicCompaction(await session.compact(instructions || undefined), secrets);
      } finally { operation.measurement.durationMs=Math.round(performance.now()-summaryStarted); }
      await updates;
      if (updateError) throw updateError;
      signal.throwIfAborted();
      const after = await readNativeContext(stage,operation.contextWindow);
      if (operation.kind !== 'tree') operation.entryId = after.branch.filter(entry => entry.type === 'compaction').at(-1)?.id;
      if (!operation.entryId) throw Error('上下文操作未生成原生记录');
      operation.context = after.context; operation.installedHash = after.version;
      const original = await readNativeContext(paths.source,operation.contextWindow);
      if (original.version !== operation.version) throw Error('操作期间原会话被修改，未覆盖原记录');
      signal.throwIfAborted(); active.canCancel = false;
      if(!structural&&session.model)operation.selection={model:session.model.id,provider:session.model.provider,thinkingLevel:storedThinkingLevel(session.thinkingLevel,task.thinking_level)};
      // Persist enough to reconcile the file/DB commit window without calling
      // the model again. Once prepared, cancellation cannot undo installation.
      operation.status = 'prepared'; await this.finish(task,operation);
      const flushed = await open(stage,'r+'); try { await flushed.sync(); } finally { await flushed.close(); }
      if ((await readNativeContext(paths.source,operation.contextWindow)).version !== operation.version)
        throw Error('保存时原会话被修改，未覆盖原记录');
      await rename(stage,paths.source); installed = true;
      operation.status = 'completed'; operation.finishedAt = new Date().toISOString();
      await this.finish(task,operation);
    } catch (error) {
      recovery.finish(signal.aborted);
      await updates;
      // A committed native file with failed DB acknowledgement is recovered by
      // its hash on restart. Never report that its compaction was rolled back.
      if (installed) throw error;
      operation.status = signal.aborted ? active.reason === 'user' ? 'cancelled' : 'interrupted' : 'failed';
      operation.error = contextError(signal.aborted ? signal.reason : error,secrets);
      operation.finishedAt = new Date().toISOString();
      await this.finish(task,operation);
    } finally {
      signal.removeEventListener('abort',abort);
      unsubscribe?.();restoreStream?.();
      try{if(session&&extensions)await session.extensionRunner.emit({type:'session_shutdown',reason:'quit'});await updates;}
      finally{try{if(borrowed)await borrowed.release(installed);else session?.dispose();await extensions?.close();}finally{
        // Recovery only reconciles the installed source; it never installs a stage.
        if (stage) await unlink(stage).catch(error => { if(error.code !== 'ENOENT') console.error('Context stage cleanup:',error.code); });
      }}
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
      operation.error = operation.status === 'completed' ? undefined : `服务重启中断了${operation.kind === 'tree' ? '节点切换' : '压缩'}，未自动重试。请检查当前上下文后再操作`;
    } catch {
      operation.status = 'interrupted'; operation.error = '上下文操作恢复核对失败，请检查原生会话记录后刷新';
    }
    operation.finishedAt = new Date().toISOString();
    await this.finish(task,operation);
    if(stage) await unlink(stage).catch(error=>{if(error.code!=='ENOENT')console.error('Context stage cleanup:',error.code);});
  }
  async onModuleDestroy() {
    this.closing = true;
    for (const active of this.active.values()) if (active.canCancel) { active.reason = 'shutdown'; active.controller.abort(new Error('服务正在关闭，上下文操作已中断')); }
    await Promise.allSettled([...this.active.values()].map(active => active.done));
  }
}
