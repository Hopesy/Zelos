import {isDrawingScene} from './scene-workflow.js';
import { storage } from './storage.js';
import {storedThinkingLevel,sessionModelProvider} from './session-model.js';
import {subtaskModel,subtaskModelSchema} from './subtask-model.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { resourceAccess } from "./access.js";
import { Database, type ExecutionFence, type Sql } from "./database.js";
import { TaskAttempts } from './task-attempts.js';
import { Config } from "./config.js";
import { requestStorageMaintenance } from './storage-maintenance-events.mjs';
import { taskStorageAdmission, deferTaskForStorage } from './task-storage-admission.js';
import {reserveWorkspaceWrite} from './storage-workspace.mjs';
import { AgentService } from "./agent.js";
import { ModelsService } from "./models.js";
import { ProjectsService } from "./projects.js";
import { FilesService, fileColumns } from "./files.js";
import {retainTaskFiles} from './task-file-references.js';
import { UsageService } from "./usage.js";
import { ActivityService } from "./activity.js";
import { WorkspacesService } from "./workspaces.js";
import { WorkspaceCatalog, taskWorkspaceRoot } from "./workspace-catalog.js";
import { ensureDefaultWorkspace, requireActiveWorkspace } from "./workspace-lifecycle.js";
import type { PermissionMode } from "./tool-permissions.js";
import { inputStateSql, pendingInputSql, runnableInputSql } from "./agent-input-state.js";
import { persistedInputs } from "./agent-inputs.js";
import { checkAttachmentTarget, inputFile } from './agent-attachments.js';
import { contextBusySql, requireContextIdle } from './agent-context-state.js';
import { resolveScene, availableTaskScenes, type SceneSelection } from './task-scenes.js';
import type { ResourceChoice } from './resource-request.js';
import { defaultModelOptions, type ModelOptions } from './agent-policy.js';
import { appendConversationView } from './conversation-presentation.js';
import { ExtensionHost } from './extension-host.js';
import { userCommand } from './agent-user-command.js';
import { permissionDigest } from './tool-permissions.js';
import { dispatchSpec, type Delegation } from './agent-subtasks.js';
import { subtaskDirectory } from './subtask-workspace.js';
import { recoverSubtask } from './subtask-recovery.js';
import { AgentCoordination } from './agent-coordination.js';
import { invalidateAgentQuestions } from './agent-message-history.js';
import { childQuestionSql, ownQuestionSql } from './task-questions.js';
import { ProjectSources, sourceForDispatch } from './project-sources.js';
import { ProjectDelivery, reconcileProjectDelivery,requiresDigitizationProject } from './project-delivery.js';
import {taskCallerDelivery,callerInventoryProblem,callerDeliveryPrompt} from './caller-delivery.js';
import { ProjectRuns, type ProjectRunIntegration } from './project-runs.js';
import { projectArchive,projectArchiveManifest } from './project-archive.js';
import {buildProjectOutput,projectOutputArchive,projectOutputDocuments,writeProjectOutput,projectOutputNames} from './project-output.js';
import {recordProjectRelations} from './project-relations.js';
import { projectDeliveryEntries, selectedProjectFiles, projectState } from './project-selection.js';
import { subtaskActivityWhere, subtaskActivityJson } from './subtask-activity.js';
import { subtaskExecutionTimingSql } from './subtask-timing.js';
import { ModelRequestFailure, scheduleProjectRecovery, projectResumeBlock, transientModelFailure } from './project-recovery.js';
import type {SessionEntryHost} from './extension-session-replacement.js';
import { AssistantStore, isAssistantMain, requireOrdinaryConversation } from './assistant-store.js';
import { conversationSnapshot } from './conversation-tree.js';
import { recoverNativeTranscript,recoverNativeMedia } from './agent-native-transcript.js';
import {repairSessionTail} from './session-jsonl.js';
import {resolve,sep} from 'node:path';
import { NativeUsageLedger } from './agent-native-usage.js';
import { modelSecrets } from './model-headers.js';
import { initialConversationTitle } from './session-title.js';
import { DeviceExecution } from './device-execution.js';
import {canCompletePublishedProject,publishedExecution} from './project-completion.js';
import { copyTaskModelBinding } from './model-profiles.js';
import { copyTaskResourceBinding } from './service-resources.js';

const columns =
  "id,owner_id,project_id,workspace_id,permission_mode,schedule_id,source,title,prompt,status,output,error,model,model_provider,thinking_level,created,updated,file_ids,agent_state,scene_context,archived_at,pinned_at,conversation_view_id,parent_task_id,parent_tool_call_id,subtask_spec,coordination_id,project_sources,project_delivery,project_run,project_relations,kind,assistant_id,assistant_version";
import {taskChanged} from './a2a-updates.js';

class SuspendForInput extends Error {}

@Injectable()
export class TasksService implements OnApplicationBootstrap, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private active = new Map<
    string,
    { controller: AbortController; done: Promise<void>; epoch?:number; delegation?: { callId:string; resume:()=>void } }
  >();
  private pollTask?: Promise<void>;
  private closing = false;
  private recoveryAt = 0;
  private deferredQueue = process.env.NODE_ENV === 'cli';
  deferQueueStart() { this.deferredQueue = true; }
  constructor(
    @Inject(Database) private db: Database,
    @Inject(Config) private config: Config,
    @Inject(AgentService) private agent: AgentService,
    @Inject(ModelsService) private models: ModelsService,
    @Inject(ProjectsService) private projects: ProjectsService,
    @Inject(FilesService) private files: FilesService,
    @Inject(UsageService) private usage: UsageService,
    @Inject(ActivityService) private activity: ActivityService,
    @Inject(WorkspacesService) private workspaces: WorkspacesService,
    @Inject(WorkspaceCatalog) private catalog: WorkspaceCatalog,
    @Inject(ExtensionHost) private extensionHost: ExtensionHost,
    @Inject(AssistantStore) private assistants: AssistantStore,
    @Inject(TaskAttempts) private attempts: TaskAttempts,
    @Inject(DeviceExecution) private devices: DeviceExecution,
  ) {}
  async onApplicationBootstrap() {
    await this.db.query("UPDATE tasks SET agent_state=agent_state-'publicationPending' WHERE status='blocked' AND agent_state->>'publicationPending'='true'");
    const recoveryTasks=await this.db.rows("SELECT id,owner_id,session_path FROM tasks WHERE session_path IS NOT NULL AND status IN ('running','interrupted')");
    const bootstrap=await this.db.rows("UPDATE tasks SET status=plugin_bootstrap->'previous'->>'status',error=plugin_bootstrap->'previous'->>'error',agent_state=plugin_bootstrap->'previous'->'agentState',plugin_bootstrap=(plugin_bootstrap-'previous')||'{\"status\":\"interrupted\",\"error\":\"插件加载因服务重启中断，请重新加载\"}'::jsonb WHERE plugin_bootstrap->>'status' IN ('queued','running') RETURNING id,status");
    for(const task of bootstrap)await this.event(task.id,'state',{status:task.status});
    // Children which were not dispatched belong to the interrupted delegation,
    // not the ordinary queue. A restart must not launch their side effects.
    const queuedChildren=await this.db.transaction(async tx=>{
      const rows=(await tx.query(`UPDATE tasks SET status='interrupted',error='父任务中断，子任务尚未执行；请核对后继续',updated=now()
        WHERE parent_task_id IS NOT NULL AND status='queued' AND coordination_id IS NULL
        AND NOT EXISTS(SELECT 1 FROM tasks p WHERE p.id=tasks.parent_task_id AND p.status='waiting'
          AND p.agent_state->>'waitingDelegation'=tasks.parent_tool_call_id) RETURNING id,owner_id,workspace_id,agent_state`)).rows;
      for(const task of rows)if(task.workspace_id&&task.agent_state?.runId)await this.devices.enqueueRunRelease(task.owner_id,task.workspace_id,task.id,task.agent_state.runId,tx);
      return rows;
    });
    for(const child of queuedChildren)await this.event(child.id,'state',{status:'interrupted'});
    await this.attempts.recover(new Set(),true);
    const interrupted = await this.db.transaction(async tx=>{
      const rows=(await tx.query("UPDATE tasks SET status='interrupted',error='服务重启导致任务中断，可从已有会话继续',updated=now() WHERE status='running' AND assistant_id IS NULL RETURNING id,owner_id,title,workspace_id,agent_state,source")).rows;
      for(const task of rows)if(task.workspace_id&&task.agent_state?.runId)await this.devices.enqueueRunRelease(task.owner_id,task.workspace_id,task.id,task.agent_state.runId,tx);
      return rows;
    });
    for (const task of interrupted) {
      const event=await this.event(task.id, "state", { status: "interrupted" });
      if(task.source!=='a2a')await this.db.transaction(tx=>this.activity.notify(tx,{owner:task.owner_id,key:`restart:${event.id}`,title:task.title,
        status:task.agent_state?.question?'waiting':'interrupted',taskId:task.id}));
    }
    for(const task of recoveryTasks){
      try{
        const directory=storage.session(this.config.dataDir, task);
        if(task.session_path&&resolve(task.session_path).startsWith(directory+sep)){
          const repaired=await repairSessionTail(task.session_path);if(repaired)await this.event(task.id,'extension_notice',{level:'warning',message:'已恢复写入中断前的完整会话记录，原文件已备份。',removedBytes:repaired.removedBytes});
        }
        const snapshot=await conversationSnapshot(this.config.dataDir,task);if(!snapshot)continue;
        await recoverNativeTranscript(this.db,task.id,snapshot.manager,modelSecrets(await this.models.resolveTask(task.owner_id,task.id)));
        await recoverNativeMedia(this.db,this.files,task,snapshot.manager,modelSecrets(await this.models.resolveTask(task.owner_id,task.id)));
        await new NativeUsageLedger(this.usage,task.owner_id,task.id).recover(snapshot.manager);
      }catch{
        await this.event(task.id,'extension_notice',{level:'warning',message:'原生会话恢复核对未完成，已有记录已保留；继续前请检查会话文件和存储状态。'});
      }
    }
    if (!this.deferredQueue) this.startQueue();
  }
  startQueue() {
    if (this.timer || this.closing) return;
    this.timer = setInterval(() => {
      void this.tick().catch((error) =>
        console.error("Task queue:", error.message),
      );
    }, 300);
    this.timer.unref();
  }
  list(owner: string) {
    return this.db.rows(
      `SELECT ${columns.split(',').map(column => 'tasks.' + column).join(',')},
        CASE WHEN w.id IS NULL THEN NULL ELSE jsonb_build_object(
          'id',w.id,'name',w.name,'created',w.created,'is_default',w.is_default,
          'execution_target',w.execution_target,'device_id',w.device_id,
          'archived_at',w.archived_at,'deleted_at',w.deleted_at
        ) END AS workspace
        FROM tasks LEFT JOIN workspace_catalog w ON w.id=tasks.workspace_id AND w.owner_id=tasks.owner_id
        WHERE tasks.parent_task_id IS NULL AND tasks.kind='task' AND ${resourceAccess("tasks", "$1")} ORDER BY tasks.pinned_at DESC NULLS LAST,tasks.updated DESC,tasks.created DESC,tasks.id DESC LIMIT 500`,
      [owner],
    );
  }
  async get(owner: string, id: string, write = false) {
    const task = await this.db.one(
      `SELECT ${columns} FROM tasks WHERE id=$1 AND ${resourceAccess("tasks", "$2")}`,
      [id, owner],
    );
    if (!task) throw new NotFoundException("任务不存在");
    if (write && task.owner_id !== owner)
      throw new ForbiddenException(
        "仅任务发起人可以操作任务；可在共享项目中新建自己的任务",
      );
    return { ...task, readOnly: task.owner_id !== owner };
  }
  async detail(owner: string, id: string) {
    const task = await this.get(owner, id);
    const [messages, events, files] = await Promise.all([
      this.db.rows(
        "SELECT id,role,content,created FROM messages WHERE task_id=$1 ORDER BY created,id",
        [id],
      ),
      this.db.rows(
        "SELECT id,type,created,CASE WHEN type='tool_receipt' THEN data-'result' ELSE data END AS data FROM events WHERE task_id=$1 ORDER BY id",
        [id],
      ),
      this.db.rows(
          `SELECT ${fileColumns},(SELECT title FROM tasks WHERE id=files.task_id) AS task_title FROM files WHERE task_id=$1 OR kind='artifact' AND task_id IN
            (SELECT c.id FROM tasks c JOIN tasks p ON p.id=c.parent_task_id AND p.coordination_id=c.coordination_id WHERE p.id=$1 AND c.status='completed'
              AND (p.project_sources IS NULL OR c.project_delivery->>'deliveryStatus'='verified'
                AND c.project_delivery->>'executionEpoch'=c.execution_epoch::text
                AND EXISTS(SELECT 1 FROM jsonb_array_elements(c.project_delivery->'files') selected(file)
                  WHERE selected.file->>'id'=files.id AND selected.file->>'sha256'=files.content_hash
                    AND selected.file->>'version'=files.version::text))) ORDER BY created,version`,
        [id],
      ),
    ]);
    if(task.project_sources&&!task.parent_task_id){
      const selected=await selectedProjectFiles(this.db,task);
      files.splice(0,files.length,...files.filter(file=>file.task_id===id),...selected);
    }
    // Task access was checked above, including shared project conversations.
    const workspace = task.workspace_id ? await this.catalog.get(task.owner_id, task.workspace_id) : null;
    if (task.conversation_view_id) {
      const view = await this.db.one('SELECT * FROM conversation_views WHERE id=$1 AND task_id=$2', [task.conversation_view_id, id]);
      if (!view) throw new ConflictException('会话分支展示记录缺失，请先核对记录');
      const visible = appendConversationView(view, messages, events);
      return { ...task, ...visible, files, workspace, branchDraft: visible.messages.some(message => message.role === 'user' && !view.messages.some((old: any) => old.id === message.id)) ? null : view.draft };
    }
    return { ...task, messages, events, files, workspace };
  }
  async projectDelivery(owner:string,id:string) {
    const task=await this.get(owner,id);
    const receipt=await this.db.one("SELECT data,created FROM events WHERE task_id=$1 AND type='project_output' ORDER BY id DESC LIMIT 1",[id]);
    const publishing=this.outputExports.has(owner+':'+id)||this.active.has(id);
    let output=receipt?.data||{status:publishing?'publishing':'not_exported'};
    if(output.status==='ready'&&output.output?.version!==task.project_delivery?.version)output={status:publishing?'publishing':'not_exported'};
    if(output.status==='publishing'&&!publishing)output={status:'failed',error:'上次发布已中断，请重新生成标准目录'};
    return {taskId:id,status:task.status,sources:task.project_sources,run:task.project_run,
      output:{...output,updatedAt:receipt?.created,manifestPath:`deliverables/${id}/manifest.json`},
      summary:task.project_delivery,relations:task.project_relations,entries:await projectDeliveryEntries(this.db,task)};
  }
  async projectManifest(owner:string,id:string) {return projectArchiveManifest(this.db,await this.get(owner,id));}
  async projectArchive(owner:string,id:string,signal?:AbortSignal) {return projectArchive(this.db,this.files,owner,await this.get(owner,id),signal);}
  async projectOutput(owner:string,id:string) {
    const task=await this.get(owner,id);
    return buildProjectOutput(await projectArchiveManifest(this.db,task),task.project_delivery?.version||1);
  }
  async projectOutputDocument(owner:string,id:string,name:string,signal?:AbortSignal) {
    const manifest=await this.projectOutput(owner,id);
    if(name==='archive.zip')return projectOutputArchive(manifest,file=>this.files.bytes(owner,file.fileId,signal),signal);
    if(!projectOutputNames.some(item=>item===name))throw new NotFoundException('标准交付文件不存在');
    return projectOutputDocuments(manifest).get(name)!;
  }
  private outputExports=new Map<string,Promise<unknown>>();
  private outputShutdown=new AbortController();
  async exportProjectOutput(owner:string,id:string,signal?:AbortSignal):Promise<unknown> {
    const task=await this.get(owner,id,true),key=owner+':'+id;
    const pending=this.outputExports.get(key);if(pending)return pending;
    signal=AbortSignal.any([this.outputShutdown.signal,...signal?[signal]:[]]);
    const operation=(async()=>{
      const archive=await projectArchiveManifest(this.db,task);
      const complete=await canCompletePublishedProject(this.db,task,archive.deliveryStatus);
      // Publish the final revision first; a failed write leaves the task/checks
      // intact. Commit its execution state only after the host acknowledges it.
      const manifest=buildProjectOutput(complete?{...archive,executionStatus:'completed'}:archive,(task.project_delivery?.version||0)+(complete?1:0)||1);
      await this.event(id,'project_output',{status:'publishing',revision:manifest.revision,version:manifest.version});
      const workspace=task.workspace_id?await this.db.one('SELECT execution_target FROM workspace_catalog WHERE id=$1',[task.workspace_id]):null;
      if(workspace?.execution_target==='desktop'){
        const sources=[];
        for(const file of manifest.files){
          const registered=await this.files.get(owner,file.fileId);
          if(!registered.device_id||registered.execution_workspace_id!==task.workspace_id)throw new ConflictException('跨工作空间成果请使用标准清单与逐文件下载');
          const child=await this.db.one('SELECT id,workspace_id,subtask_spec FROM tasks WHERE id=$1 AND owner_id=$2',[file.taskId,owner]);
          if(!child)throw new ConflictException('交付文件的子任务记录缺失');
          sources.push({fileId:file.fileId,taskId:child.id,workspaceId:child.workspace_id,subtaskInputs:child.subtask_spec?.inputFiles||[],
            subtaskRetryOf:child.subtask_spec?.retryOf,subtaskSource:child.subtask_spec?.source,subtaskLayout:child.subtask_spec?.workspaceLayout,path:file.originalPath});
        }
        const output=await this.devices.call(owner,{id:randomUUID(),taskId:id,runId:'project-output',workspaceId:task.workspace_id,tool:'project_output',authorized:true,args:{manifest,sources}},signal);
        return {output,manifest,complete};
      }
      const root=taskWorkspaceRoot(this.config.dataDir,task);
      const output=await writeProjectOutput(root,manifest,file=>this.files.bytes(owner,file.fileId,signal),signal,
        request=>reserveWorkspaceWrite(this.config.dataDir,{ownerId:owner,workspaceId:task.workspace_id||task.id,taskId:id},{...request,taskRoot:root}));
      return {output,manifest,complete};
    })().then(async ({output,manifest,complete})=>{
      if(complete)await this.db.transaction(async tx=>{
        await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[owner]);
        const latest=(await tx.query('SELECT * FROM tasks WHERE id=$1',[id])).rows[0];
        const current=await projectArchiveManifest(tx,latest);
        if(new Date(latest.updated).getTime()!==new Date(task.updated).getTime()||
          !await canCompletePublishedProject(tx,latest,current.deliveryStatus)||
          buildProjectOutput({...current,executionStatus:'completed'},(latest.project_delivery?.version||0)+1).revision!==manifest.revision)
          throw new ConflictException('发布期间任务状态已变化，请刷新后重新发布');
        const state=publishedExecution(latest.agent_state,manifest);
        const summary=await reconcileProjectDelivery(tx,latest,'completed');
        if(summary?.version!==manifest.version)throw new ConflictException('交付汇总版本已变化，请重新发布');
        await tx.query("UPDATE tasks SET status='completed',error=NULL,agent_state=$2,updated=now() WHERE id=$1",[id,JSON.stringify(state)]);
        await tx.query('UPDATE a2a_tasks SET final_snapshot=NULL WHERE task_id=$1',[id]);
        await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'project_completion',$2),($1,'execution',$3),($1,'project_output',$4),($1,'state',$5)",
          [id,JSON.stringify({source:'project_output',previousStatus:latest.status,previousSummary:latest.agent_state.summary,previousChecks:latest.agent_state.checks,revision:manifest.revision}),JSON.stringify(state),JSON.stringify({status:'ready',output}),JSON.stringify({status:'completed',error:null,source:'project_output'})]);
        await tx.query("UPDATE notifications SET resolved_at=now(),read_at=COALESCE(read_at,now()) WHERE owner_id=$1 AND task_id=$2 AND kind='failure' AND resolved_at IS NULL",[owner,id]);
        await this.assistants.taskResult(tx,latest,`project-output:${manifest.revision}`,'completed');
      });
      else await this.event(id,'project_output',{status:'ready',output});
      return output;
    }).catch(async error=>{
      await this.event(id,'project_output',{status:'failed',error:(error as Error).message,retry:'POST /api/tasks/'+id+'/project-output'});throw error;
    });
    this.outputExports.set(key,operation);
    try{return await operation;}finally{if(this.outputExports.get(key)===operation)this.outputExports.delete(key);}
  }
  private async publishProjectOutput(owner:string,id:string) {
    const finished=await this.db.one('SELECT status,project_sources,parent_task_id FROM tasks WHERE id=$1',[id]);
    if(!finished?.project_sources||finished.parent_task_id||!['completed','failed','blocked','cancelled','interrupted'].includes(finished.status))return;
    try {
      await this.exportProjectOutput(owner,id);
    } catch {
      // exportProjectOutput has persisted the retryable publication error.
    } finally {
      if(finished.status==='blocked'){
        await this.db.query("UPDATE tasks SET agent_state=agent_state-'publicationPending' WHERE id=$1 AND agent_state->>'publicationPending'='true'",[id]);
        taskChanged(id);
      }
    }
  }
  async rerunProject(owner:string,id:string,raw:unknown,integration?:ProjectRunIntegration) {
    const prior=await this.get(owner,id,true);
    return new ProjectRuns(this.db,this.config,this.files,this.devices).create(owner,prior,raw,integration,async()=>{
      await this.models.require(owner,prior.model,prior.thinking_level,prior.model_provider||undefined,id);
      if(prior.workspace_id){
        const space=await this.catalog.get(owner,prior.workspace_id);
        if(space.execution_target==='desktop'&&(!space.device_id||!space.online))throw new ConflictException('原工作空间的本机执行器未连接，请连接后补跑');
      }
    });
  }
  async create(
    owner: string,
    value: {
      prompt: string;
      model?: string;
      thinkingLevel?: ModelOptions['thinkingLevel'];
      modelProfile?:string;
      modelConfiguration?:{revision:number;digest:string};
      projectId?: string;
      fileIds?: string[];
      idempotencyKey?: string;
      scheduleId?: string;
      workspaceId?: string;
      executionTarget?: 'cloud';
      permissionMode?: PermissionMode;
      scene?: SceneSelection;
      resourceChoices?: ResourceChoice[];
    },
    allowUnconfigured = false,
    coalesceScheduled = false,
    integration?: { source:'a2a'; created:(tx:Sql, task:any)=>Promise<void> },
    localTaskId?: string,
  ) {
    let sceneContext;
    try { sceneContext = resolveScene(value.scene, value.resourceChoices,value.scene?await availableTaskScenes(this.db,owner):undefined); }
    catch (error) { throw new BadRequestException((error as Error).message); }
    const selected = allowUnconfigured
      ? await this.models.resolve(owner)
      : await this.models.require(owner, value.model, value.thinkingLevel,undefined,undefined,value.modelProfile??null);
    if(value.modelConfiguration&&(selected.binding?.metadata.profileRevision!==value.modelConfiguration.revision
      ||selected.binding.metadata.effectiveDigest!==value.modelConfiguration.digest))
      throw new ConflictException('任务模型配置版本与提交绑定不一致，请重新读取配置');
    const model = selected.model, thinkingLevel = value.thinkingLevel || selected.options?.thinkingLevel || defaultModelOptions.thinkingLevel;
    const selectedWorkspace = value.workspaceId ? await this.catalog.get(owner, value.workspaceId) : null;
    if (value.executionTarget === 'cloud' && selectedWorkspace?.execution_target === 'desktop')
      throw new BadRequestException('云端助手只能在云端工作空间执行任务');
    if (value.projectId)
      await this.projects.get(owner, value.projectId, "write");
    const attachedFiles = await Promise.all((value.fileIds || []).map(async id => inputFile(await this.files.get(owner, id))));
    return this.db.transaction(async (tx) => {
      await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
      const existing = value.idempotencyKey
        ? (
            await tx.query(
              `SELECT ${columns} FROM tasks WHERE owner_id=$1 AND idempotency_key=$2`,
              [owner, value.idempotencyKey],
            )
          ).rows[0]
        : null;
      if (existing) { await integration?.created(tx,existing); return existing; }
      if (selectedWorkspace?.execution_target === "desktop" && !selectedWorkspace.device_id)
        throw new BadRequestException("本机目录授权已撤销，请重新授权或选择其他工作空间");
      if (selectedWorkspace?.execution_target === "desktop" && !selectedWorkspace.online)
        throw new BadRequestException("本地执行环境未就绪，请在桌面版中检查本地文件夹后再开始任务");
      // Service invocations default to independent roots; an authorized resource
      // profile can select an existing cloud workspace and its normal scheduling.
      const workspaceId = value.workspaceId || (integration ? null : (await ensureDefaultWorkspace(tx, owner)).id);
      const activeWorkspace = await requireActiveWorkspace(tx, owner, workspaceId);
      if (value.executionTarget === 'cloud' && activeWorkspace?.execution_target === 'desktop')
        throw new BadRequestException('云端助手只能在云端工作空间执行任务');
      if (coalesceScheduled && value.scheduleId) {
        const active = (
          await tx.query(
            `SELECT ${columns} FROM tasks WHERE owner_id=$1 AND schedule_id=$2 AND status IN ('queued','running') ORDER BY created LIMIT 1`,
            [owner, value.scheduleId],
          )
        ).rows[0];
        if (active) return active;
      }
      const task = (
        await tx.query(
          `INSERT INTO tasks(id,owner_id,project_id,schedule_id,title,prompt,idempotency_key,file_ids,source,workspace_id,permission_mode,scene_context,model,thinking_level,agent_state) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) ON CONFLICT(owner_id,idempotency_key) DO NOTHING RETURNING ${columns}`,
          [
            localTaskId || randomUUID(),
            owner,
            value.projectId || null,
            value.scheduleId || null,
            initialConversationTitle(value.prompt, sceneContext),
            value.prompt,
            value.idempotencyKey || null,
            JSON.stringify(value.fileIds || []),
            integration?.source || (value.scheduleId ? "schedule" : "manual"),
            workspaceId,
            value.permissionMode || "full",
            sceneContext ? JSON.stringify(sceneContext) : null,
            model,
            thinkingLevel,
            JSON.stringify({ resourceChoices: value.resourceChoices || [],permissionModeSource:value.permissionMode?'session':'default' }),
          ],
        )
      ).rows[0];
      if (task) {
        await tx.query("UPDATE tasks SET title_source='initial',model_provider=$2 WHERE id=$1", [task.id,sessionModelProvider(selected)]);
        task.model_provider=sessionModelProvider(selected);
        if(integration||selected.binding) {
          const preferences=(await tx.query('SELECT settings FROM users WHERE id=$1',[owner])).rows[0],child=subtaskModelSchema.safeParse(preferences?.settings?.subtaskModel);
          await this.models.profiles.bind(tx,owner,task.id,selected,child.success?child.data:null);
        }
      }
      if (!task)
        return (
          await tx.query(
            `SELECT ${columns} FROM tasks WHERE owner_id=$1 AND idempotency_key=$2`,
            [owner, value.idempotencyKey],
          )
        ).rows[0];
      const messageId = randomUUID();
      await tx.query(
        "INSERT INTO messages(id,task_id,role,content) VALUES($1,$2,$3,$4)",
        [messageId, task.id, "user", value.prompt],
      );
      await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'message_attachments',$2)",
        [task.id, JSON.stringify({ messageId, fileIds: attachedFiles.map(file => file.id), files: attachedFiles })]);
      await retainTaskFiles(tx,task.id,attachedFiles.map(file=>file.id));
      await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,$2,$3)", [
        task.id,
        "state",
        JSON.stringify({ status: "queued" }),
      ]);
      await integration?.created(tx,task);
      return task;
    });
  }
  async followup(
    owner: string,
    id: string,
    prompt: string,
    fileIds: string[] = [],
    permissionMode?: PermissionMode,
    model?: string,
    thinkingLevel?: ModelOptions['thinkingLevel'],
    extensionCommand?: string,
    scene?: SceneSelection,
    resourceChoices?: ResourceChoice[],
  ) {
    const previous = await this.get(owner, id, true);
    const projectConversation=!!previous.project_sources&&!previous.parent_task_id;
    if(previous.coordination_id&&previous.parent_task_id)throw new ConflictException('项目子任务请由主任务用 retryOf 继续原任务，保留输入、会话和成果');
    if(previous.source==='a2a')throw new ConflictException('服务任务请通过 A2A 新建关联任务，保留本次执行结果');
    let sceneContext;
    try {
      const selection=scene||previous.scene_context||undefined;
      const catalog=!scene&&previous.scene_context?.definition?[previous.scene_context.definition]:selection?await availableTaskScenes(this.db,owner):undefined;
      sceneContext = !scene&&resourceChoices===undefined&&previous.scene_context?structuredClone(previous.scene_context):resolveScene(selection, resourceChoices,catalog);
    }
    catch (error) { throw new BadRequestException((error as Error).message); }
    if (isAssistantMain(previous)) throw new BadRequestException('请通过云端助手入口发送消息');
    const invocation=/^\/([^\s/]+)/.exec(prompt)?.[1];
    const cached=invocation?await this.db.one("SELECT data FROM events WHERE task_id=$1 AND type='extension_commands' ORDER BY id DESC LIMIT 1",[id]):undefined;
    const pureCommand=!!extensionCommand||this.extensionHost.catalog(id).commands.some(command=>command.name===invocation)||cached?.data?.commands?.some((command:any)=>command.name===invocation);
    const selected = await this.models.require(owner, model || previous.model, thinkingLevel || previous.thinking_level,!model||model===previous.model?previous.model_provider:undefined,id,undefined,!thinkingLevel&&(!model||model===previous.model))
      .catch(async error=>{if(!pureCommand)throw error;return {...await this.models.resolveTask(owner,id),model:previous.model||'unconfigured',selectedProvider:previous.model_provider};});
    if (previous.project_id)
      await this.projects.get(owner, previous.project_id, "write");
    const attachedFiles = await Promise.all(fileIds.map(async fileId => inputFile(await this.files.get(owner, fileId))));
    return this.db.transaction(async (tx) => {
      await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
      await requireActiveWorkspace(tx, owner, previous.workspace_id);
      await this.assistants.assertActive(tx, previous);
      await requireContextIdle(tx, id);
      if(projectConversation&&(await tx.query("SELECT id FROM tasks WHERE owner_id=$1 AND project_run->>'previousTaskId'=$2 LIMIT 1",[owner,id])).rows.length)
        throw new ConflictException('该项目已有后续运行，请在最新项目对话中发送消息');
      if ((await tx.query("SELECT id FROM tasks WHERE (id=$1 OR parent_task_id=$1) AND coordination_id IS NOT NULL AND status IN ('queued','running','waiting') LIMIT 1",[id])).rows.length)
        throw new ConflictException('项目仍在协调或执行，请补充指令或先停止项目');
      const commandName = /^\/([^\s/]+)/.exec(prompt)?.[1];
      if (extensionCommand && extensionCommand !== commandName) throw new BadRequestException('插件指令与输入内容不一致');
      const catalog = this.extensionHost.catalog(id);
      const cached = (await tx.query("SELECT data FROM events WHERE task_id=$1 AND type='extension_commands' ORDER BY id DESC LIMIT 1", [id])).rows[0]?.data;
      const expected = extensionCommand || ((catalog.commands.some(command => command.name === commandName) || cached?.commands?.some((command: { name: string }) => command.name === commandName)) ? commandName : undefined);
      const task = (
        await tx.query(
          `UPDATE tasks SET prompt=$3,status='queued',output='',error=NULL,coordination_id=CASE WHEN $11 THEN coordination_id ELSE NULL END,project_sources=CASE WHEN $11 THEN project_sources ELSE NULL END,project_delivery=CASE WHEN $11 THEN project_delivery ELSE NULL END,file_ids=$4,permission_mode=COALESCE($5,permission_mode),agent_state=$8,model=$6,model_provider=$9,thinking_level=COALESCE($7,thinking_level),scene_context=COALESCE($10,scene_context),updated=now() WHERE id=$1 AND owner_id=$2 AND status NOT IN ('queued','running') RETURNING ${columns}`,
          [id, owner, prompt, JSON.stringify(fileIds), permissionMode || null, selected.model, thinkingLevel || null, JSON.stringify({ extensionCommand: expected, resourceChoices: resourceChoices || [], permissionModeSource:permissionMode?"session":previous.agent_state?.permissionModeSource }),selected.selectedProvider||selected.accountProvider||'zelos', sceneContext ? JSON.stringify(sceneContext) : null,projectConversation],
        )
      ).rows[0];
      if (!task)
        throw new ConflictException("任务正在运行，请等待完成或先停止");
      await tx.query(`INSERT INTO events(task_id,type,data) SELECT $1,'input_cancelled',jsonb_build_object('key',data->>'key','reason','项目轮次已结束') FROM (${pendingInputSql}) pending WHERE data->>'source'='agent'`,[id]);
      await tx.query("DELETE FROM task_tool_permissions WHERE task_id=$1 AND digest NOT LIKE 'always:%'", [id]);
      const messageId = randomUUID();
      await tx.query(
        "INSERT INTO messages(id,task_id,role,content) VALUES($1,$2,$3,$4)",
        [messageId, id, "user", prompt],
      );
      await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'message_attachments',$2)",
        [id, JSON.stringify({ messageId, fileIds: attachedFiles.map(file => file.id), files: attachedFiles })]);
      await retainTaskFiles(tx,id,attachedFiles.map(file=>file.id));
      await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,$2,$3)", [
        id,
        "state",
        JSON.stringify({ status: "queued" }),
      ]);
      await tx.query('UPDATE tasks SET stop_requested_at=NULL,instruction_version=instruction_version+1 WHERE id=$1',[id]);
      await this.assistants.taskChanged(tx,task,`message:${messageId}`,'用户追加了要求',prompt);
      return task;
    });
  }
  async setThinking(owner: string, id: string, thinkingLevel: ModelOptions['thinkingLevel']) {
    const task=await this.get(owner,id,true);
    return this.selectModel(owner,id,task.model_provider||'zelos',task.model,thinkingLevel);
  }
  async selectModel(owner:string,id:string,provider:string,model:string,thinkingLevel?:ModelOptions['thinkingLevel']){
    await this.get(owner,id,true);
    const selected=await this.models.require(owner,model,thinkingLevel,provider,id),operationId=randomUUID();
    const previous=await this.db.transaction(async tx=>{
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[owner]);await requireContextIdle(tx,id);
      const task=(await tx.query('SELECT * FROM tasks WHERE id=$1 AND owner_id=$2 FOR UPDATE',[id,owner])).rows[0];
      if(!task||['queued','running','waiting'].includes(task.status))throw new ConflictException('请等待本轮结束后调整模型');
      await tx.query('UPDATE tasks SET extension_operation=$2 WHERE id=$1',[id,JSON.stringify({id:operationId,kind:'model',status:'running',model:selected.model,provider,thinkingLevel:selected.options?.thinkingLevel||defaultModelOptions.thinkingLevel})]);return task;
    });
    try{
      let choice=await this.agent.selectIdle(id,provider,selected.model,selected.options?.thinkingLevel||defaultModelOptions.thinkingLevel);
      if(!choice){choice={provider,model:selected.model,thinkingLevel:selected.options?.thinkingLevel||defaultModelOptions.thinkingLevel};
        if(previous.session_path){const {SessionManager}=await import('@earendil-works/pi-coding-agent'),manager=SessionManager.open(previous.session_path);
          manager.appendModelChange(choice.provider,choice.model);manager.appendThinkingLevelChange(choice.thinkingLevel as any);}
      }
      choice.thinkingLevel=storedThinkingLevel(choice.thinkingLevel,selected.options?.thinkingLevel) as typeof choice.thinkingLevel;
      await this.db.transaction(async tx=>{await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[owner]);
        await tx.query("UPDATE tasks SET model=$2,model_provider=$3,thinking_level=$4,extension_operation='{}',updated=now() WHERE id=$1 AND extension_operation->>'id'=$5",[id,choice.model,choice.provider,choice.thinkingLevel,operationId]);
        await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'model_selection',$2)",[id,JSON.stringify(choice)]);
      });
      return this.get(owner,id,true);
    }catch(error){
      // Keep the native selection as the recovery receipt if acknowledgement
      // fails; do not overwrite it with a competing SQL-only rollback.
      try{
        const snapshot=previous.session_path?await conversationSnapshot(this.config.dataDir,previous):undefined;
        const actual=snapshot?.manager.buildSessionContext();
        await this.db.transaction(async tx=>{await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[owner]);
          const choice={model:actual?.model?.modelId||previous.model,provider:actual?.model?.provider||previous.model_provider,thinkingLevel:storedThinkingLevel(actual?.thinkingLevel,previous.thinking_level)};
          const changed=await tx.query("UPDATE tasks SET model=$2,model_provider=$3,thinking_level=$4,extension_operation='{}' WHERE id=$1 AND extension_operation->>'id'=$5 RETURNING id",[id,choice.model,choice.provider,choice.thinkingLevel,operationId]);
          if(changed.rows.length)await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'model_selection',$2)",[id,JSON.stringify({...choice,recovered:true})]);
        });
      }catch{/* Keep the running recovery marker if reconciliation is unavailable. */}throw error;
    }
  }
  async preparePlugins(owner:string,id:string){
    await this.get(owner,id,true);
    await this.db.transaction(async tx=>{await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[owner]);await requireContextIdle(tx,id);
      const current=(await tx.query('SELECT * FROM tasks WHERE id=$1 AND owner_id=$2',[id,owner])).rows[0];await requireActiveWorkspace(tx,owner,current.workspace_id);
      await this.assistants.assertActive(tx,current);
      requireOrdinaryConversation(current);
      if(['running','queued','waiting'].includes(current.status))throw new ConflictException('请等待当前执行结束后加载插件');
      const operation={id:randomUUID(),status:'queued',startedAt:new Date().toISOString(),previous:{status:current.status,error:current.error,agentState:current.agent_state}};
      await tx.query("UPDATE tasks SET status='queued',plugin_bootstrap=$2 WHERE id=$1",[id,JSON.stringify(operation)]);
      await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'state',$2)",[id,JSON.stringify({status:'queued',purpose:'plugin-readiness'})]);
    });return this.get(owner,id,true);
  }
  async prepareWorkspacePlugins(owner:string,workspace:string,key:string){
    const config=await this.models.resolve(owner);
    const id=await this.db.transaction(async tx=>{await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[owner]);await requireActiveWorkspace(tx,owner,workspace);
      const existing=(await tx.query('SELECT id,workspace_id FROM tasks WHERE owner_id=$1 AND idempotency_key=$2',[owner,'plugin-ready:'+key])).rows[0];if(existing){if(existing.workspace_id!==workspace)throw new ConflictException('加载请求已用于其他工作空间');return existing.id;}
      const id=randomUUID();await tx.query("INSERT INTO tasks(id,owner_id,workspace_id,title,prompt,status,model,model_provider,thinking_level,idempotency_key) VALUES($1,$2,$3,'新会话','','completed',$4,$5,$6,$7)",[id,owner,workspace,config.model,config.accountProvider||'zelos',config.options?.thinkingLevel||defaultModelOptions.thinkingLevel,'plugin-ready:'+key]);return id;});
    const row=await this.db.one('SELECT plugin_bootstrap FROM tasks WHERE id=$1',[id]);return row.plugin_bootstrap?.id?this.get(owner,id,true):this.preparePlugins(owner,id);
  }
  async resume(owner: string, id: string, key: string, permissionMode?: PermissionMode) {
    const current = await this.get(owner, id, true);
    if(current.coordination_id&&current.parent_task_id)throw new ConflictException('项目子任务请由主任务用 retryOf 继续原任务，保留输入、会话和成果');
    if(current.source==='a2a')throw new ConflictException('服务任务请通过 A2A 新建关联任务重试');
    await this.models.require(owner, current.model,current.thinking_level,current.model_provider,id);
    if (current.project_id)
      await this.projects.get(owner, current.project_id, "write");
    return this.db.transaction(async (tx) => {
      await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
      await requireActiveWorkspace(tx, owner, current.workspace_id);
      await this.assistants.assertActive(tx,current);
      const duplicate = await tx.query(
        "SELECT id FROM events WHERE task_id=$1 AND type='resume' AND data->>'key'=$2",
        [id, key],
      );
      if (duplicate.rows.length)
        return (
          await tx.query(`SELECT ${columns} FROM tasks WHERE id=$1`, [id])
        ).rows[0];
      const successor = (await tx.query("SELECT id FROM tasks WHERE owner_id=$1 AND project_run->>'previousTaskId'=$2 LIMIT 1", [owner,id])).rows[0];
      if(successor)throw new ConflictException('该项目已创建关联补跑，旧运行保持不变；请继续最新运行');
      // Resuming the coordinator must not require cancelling its own queued
      // children. Each owns a separate native session and execution directory.
      await requireContextIdle(tx, id, false, !current.parent_task_id ? current.coordination_id : undefined);
      const task = (
        await tx.query(
          `UPDATE tasks SET status='queued',error=NULL,output='',permission_mode=COALESCE($2,permission_mode),agent_state=(agent_state-'projectRecovery') || '{"resume":true}'::jsonb || CASE WHEN $2::text IS NOT NULL THEN '{"permissionModeSource":"session"}'::jsonb ELSE '{}'::jsonb END,updated=now() WHERE id=$1 AND status IN ('failed','cancelled','interrupted','blocked') RETURNING ${columns}`,
          [id, permissionMode ?? null],
        )
      ).rows[0];
      if (!task)
        throw new ConflictException(
          "只有失败、停止、中断或待处理的任务可以继续",
        );
      await tx.query(
        "INSERT INTO events(task_id,type,data) VALUES($1,'resume',$2)",
        [id, JSON.stringify({ key })],
      );
      await tx.query(
        "INSERT INTO events(task_id,type,data) VALUES($1,'state',$2)",
        [id, JSON.stringify({ status: "queued" })],
      );
      await tx.query('UPDATE tasks SET stop_requested_at=NULL WHERE id=$1',[id]);
      if (task.coordination_id && !task.parent_task_id) {
        const children = (await tx.query(`SELECT c.* FROM tasks c WHERE c.parent_task_id=$1 AND c.coordination_id=$2
          AND c.status='failed' AND c.stop_requested_at IS NULL
          AND NOT EXISTS(SELECT 1 FROM tasks r WHERE r.coordination_id=c.coordination_id AND r.subtask_spec->>'retryOf'=c.id)`, [id, task.coordination_id])).rows;
        for (const child of children) {
          if (!transientModelFailure(child.error || '') || await projectResumeBlock(tx, child)) continue;
          // User resumes the project, preserving each safe child's session and directory.
          await tx.query(`UPDATE tasks SET status='queued',error=NULL,agent_state=(agent_state-'projectRecovery')||'{"resume":true}'::jsonb,updated=now() WHERE id=$1`, [child.id]);
          await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'resume',$2),($1,'state',$3)", [child.id, JSON.stringify({key:`project:${key}`,parentId:id}), JSON.stringify({status:'queued',source:'project-resume'})]);
        }
      }
      await this.assistants.taskChanged(tx,task,`resume:${key}`,'用户继续执行任务');
      return task;
    });
  }
  /** Persist the wait as the run's actual outcome, before notifying a parent. */
  async suspendInput(owner: string, id: string) {
    const task = await this.get(owner,id,true);
    if (!task.agent_state?.question?.id) throw new ConflictException('当前任务没有待答复的问题');
    const active = this.active.get(id);
    if (active) {
      active.controller.abort(new SuspendForInput('CLI 等待用户答复'));
      await active.done;
    }
  }
  /** A headless session may close only between claims, with no live tools.
   * Queued siblings remain durable until the next answer starts the queue. */
  async pauseForInput() {
    if (this.active.size) return false;
    clearInterval(this.timer);
    this.timer=undefined;
    await this.pollTask;
    if (!this.active.size) return true;
    this.startQueue();
    return false;
  }
  async answer(owner: string, id: string, questionId: string, answer: string, accepted?:(tx:Sql)=>Promise<void>) {
    const current = await this.get(owner, id, true);
    if(!(await this.db.one("SELECT id FROM tasks WHERE id=$1 AND plugin_bootstrap->>'status'='running'",[id])))await this.models.require(owner, current.model,current.thinking_level,current.model_provider,id);
    if (current.project_id)
      await this.projects.get(owner, current.project_id, "write");
    const result = await this.db.transaction(async (tx) => {
      await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
      await accepted?.(tx);
      await requireActiveWorkspace(tx, owner, current.workspace_id);
      await requireContextIdle(tx, id, true);
      await this.assistants.assertActive(tx,current);
      const answered=(await tx.query(
        "SELECT id,data FROM events WHERE task_id=$1 AND type='question_answer' AND data->>'questionId'=$2",[id,questionId]
      )).rows[0];
      if(answered){
        if(accepted&&answered.data.answer!==answer)throw new ConflictException('该问题已用不同内容答复');
        return (
          await tx.query(`SELECT ${columns} FROM tasks WHERE id=$1`, [id])
        ).rows[0];
      }
      const latest = (await tx.query(`SELECT ${columns} FROM tasks WHERE id=$1 FOR UPDATE`, [id])).rows[0];
      const question = latest?.agent_state?.question;
      const live = ["permission", "extension"].includes(question?.kind) && latest.status === "running" && this.agent.hasPendingPermission(id, questionId);
      if (question?.id !== questionId || (!live && !["waiting", "interrupted"].includes(latest.status)))
        throw new ConflictException("问题已回答或任务状态已变化，请刷新后重试");
      const prompt = `用户对问题「${question.title || ""}」的答复：\n${answer}`;
      if (question.kind === 'extension' && ['select', 'confirm'].includes(question.input) && !question.options.includes(answer))
        throw new BadRequestException('请选择插件提供的选项');
      const task = (
        await tx.query(
          `UPDATE tasks SET prompt=CASE WHEN $4 THEN prompt ELSE $3 END,status=CASE WHEN $4 THEN 'running' ELSE 'queued' END,
           output=CASE WHEN $4 THEN output ELSE '' END,error=NULL,
           agent_state=(agent_state-'question') || CASE WHEN $4 THEN '{"phase":"running"}'::jsonb ELSE '{"resume":true,"resumeInput":true}'::jsonb END,
           updated=now() WHERE id=$1 AND agent_state->'question'->>'id'=$2 RETURNING ${columns}`,
          [id, questionId, prompt, live],
        )
      ).rows[0];
      if (!task)
        throw new ConflictException("问题已回答或任务状态已变化，请刷新后重试");
      if (question?.kind === "permission") {
        if (!["允许本次操作", "总是允许", "拒绝本次操作"].includes(answer))
          throw new BadRequestException("请选择允许或拒绝本次操作");
        if (answer === "总是允许" && !question.scope)
          throw new BadRequestException("请先允许本次操作；后续授权可选择总是允许");
        await tx.query(
          "INSERT INTO task_tool_permissions(task_id,name,digest,allowed) VALUES($1,$2,$3,$4) ON CONFLICT(task_id,name,digest) DO UPDATE SET allowed=EXCLUDED.allowed",
          [id, question.tool, answer === "总是允许" ? question.scope : question.digest, answer !== "拒绝本次操作"],
        );
      }
      if (!["permission", "extension"].includes(question?.kind)) await tx.query(
        "INSERT INTO messages(id,task_id,role,content) VALUES($1,$2,'user',$3)",
        [randomUUID(), id, answer],
      );
      await tx.query(
        "INSERT INTO events(task_id,type,data) VALUES($1,'question_answer',$2),($1,'state',$3)",
        [
          id,
          JSON.stringify({ questionId, answer, live }),
          JSON.stringify({ status: live ? "running" : "queued" }),
        ],
      );
      await tx.query('UPDATE tasks SET stop_requested_at=NULL WHERE id=$1',[id]);
      await this.assistants.taskChanged(tx,task,`answer:${questionId}`,'用户已处理原任务问题');
      await this.activity.resolveQuestion(tx, owner, id, questionId);
      return task;
    });
    // Never release a waiting tool before its decision has committed. Repeated
    // answers also wake a live waiter after a lost HTTP response.
    this.agent.answerPermission(id, questionId);
    return result;
  }
  async steer(
    owner: string,
    id: string,
    prompt: string,
    mode: "steer" | "followUp",
    key: string,
    fileIds: string[] = [],
    resourceChoices: ResourceChoice[] = [],
  ) {
    const current = await this.get(owner, id, true);
    if (current.project_id)
      await this.projects.get(owner, current.project_id, "write");
    const commandName = /^\/([^\s/]+)/.exec(prompt)?.[1];
    const activeCommand=/^\/([^\s/]+)/.exec(current.prompt)?.[1];
    if(current.agent_state?.extensionCommand||this.extensionHost.catalog(id).commands.some(command=>command.name===activeCommand))throw new ConflictException('请等待插件指令结束后再发送补充要求');
    if (userCommand(prompt) || userCommand(current.prompt)) throw new ConflictException('请等待当前执行结束后再发送消息或直接命令');
    if (this.extensionHost.catalog(id).commands.some(command => command.name === commandName)) throw new ConflictException('请等待当前回答结束后再执行插件指令');
    await this.db.transaction(async (tx) => {
      await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
      const existing = await tx.query(
        "SELECT id,data FROM events WHERE task_id=$1 AND type='agent_input' AND data->>'key'=$2",
        [id, key],
      );
      if (existing.rows.length) {
        if (JSON.stringify(existing.rows[0].data.resourceChoices || []) !== JSON.stringify(resourceChoices)) throw new ConflictException('相同提交标识已用于另一组技能或连接器');
        if (existing.rows[0].data.prompt !== prompt || existing.rows[0].data.mode !== mode || JSON.stringify(existing.rows[0].data.fileIds || []) !== JSON.stringify([...new Set(fileIds)])) throw new ConflictException("相同提交标识已用于另一条指令，请使用新的提交标识");
        return { ok: true };
      }
      const running = (await tx.query("SELECT status,stop_requested_at,coordination_id,parent_task_id,agent_state FROM tasks WHERE id=$1", [id])).rows[0];
      await this.assistants.assertActive(tx,current);
      const coordinating = running?.coordination_id && !running.parent_task_id && !running.agent_state?.question &&
        running.agent_state?.phase === 'coordinating' && ['waiting','queued'].includes(running.status);
      if (running?.stop_requested_at || !coordinating && (!this.active.has(id) || running?.status !== "running"))
        throw new ConflictException("任务未运行，请刷新后发送追问");
      const files = [];
      if (fileIds.length) {
        const workspace = await requireActiveWorkspace(tx, owner, current.workspace_id);
        for (const fileId of new Set(fileIds)) {
          const file = (await tx.query(`SELECT * FROM files WHERE id=$1 AND ${resourceAccess('files', '$2')}`, [fileId, owner])).rows[0];
          if (!file) throw new NotFoundException('文件不存在');
          try { checkAttachmentTarget(file, current.workspace_id, workspace?.execution_target === 'desktop'); }
          catch (error) { throw new BadRequestException((error as Error).message); }
          files.push(inputFile(file));
        }
      }
      const messageId = randomUUID();
      await tx.query(
        "INSERT INTO messages(id,task_id,role,content) VALUES($1,$2,'user',$3)",
        [messageId, id, prompt],
      );
      await tx.query(
        "INSERT INTO events(task_id,type,data) VALUES($1,'agent_input',$2)",
        [id, JSON.stringify({ key, prompt, mode, messageId, version: 1, fileIds: files.map(file => file.id), files, resourceChoices })],
      );
      await retainTaskFiles(tx,id,files.map(file=>file.id));
      await tx.query('UPDATE tasks SET instruction_version=instruction_version+1,updated=now() WHERE id=$1',[id]);
      if (coordinating && running.status === 'waiting') {
        await tx.query(`UPDATE tasks SET status='queued',error=NULL,agent_state=agent_state || '{"resume":true,"backgroundInput":true}'::jsonb,updated=now() WHERE id=$1`, [id]);
        await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'state',$2)", [id, JSON.stringify({ status: 'queued', source: 'user_input' })]);
      }
      await this.assistants.taskChanged(tx,current,`input:${key}`,'用户追加了要求',prompt);
      return { ok: true };
    });
    // A failed commit never reaches Pi. Once committed, keep the instruction
    // recoverable even if the model settles or the process exits before enqueue.
    const dispatched = await this.agent.dispatchInputs(id).catch(() => false);
    return { ok: true, pending: !dispatched };
  }
  async cancel(owner: string, id: string) {
    const task = await this.get(owner, id, true);
    const pending=await this.db.one("UPDATE tasks SET status=plugin_bootstrap->'previous'->>'status',error=plugin_bootstrap->'previous'->>'error',agent_state=plugin_bootstrap->'previous'->'agentState',plugin_bootstrap=(plugin_bootstrap-'previous')||'{\"status\":\"cancelled\"}'::jsonb WHERE id=$1 AND owner_id=$2 AND status='queued' AND plugin_bootstrap->>'status'='queued' RETURNING status,plugin_bootstrap",[id,owner]);
    if(pending){await this.event(id,'extension_ready',pending.plugin_bootstrap);await this.event(id,'state',{status:pending.status});return this.get(owner,id);}
    // Close dispatch before cancelling children: their completion events must
    // not revive the coordinator while a project cancellation is in progress.
    await this.db.transaction(async tx=>{
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[owner]);
      await invalidateAgentQuestions(tx, id);
      // A recovered question has no live run to abort. Put its owner on the
      // waiting cancellation path before closing children and publishing a result.
      if(task.status==='interrupted'){
        await tx.query(`UPDATE tasks SET status='waiting' WHERE id IN (
          SELECT t.id FROM tasks t WHERE t.id=$1 AND t.owner_id=$2 AND t.status='interrupted'
          AND ((${ownQuestionSql}) OR ${childQuestionSql}))`,[id,owner]);
      }
      await tx.query("UPDATE tasks SET stop_requested_at=now() WHERE id=$1 AND owner_id=$2 AND status IN ('queued','running','waiting')",[id,owner]);
    });
    this.active.get(id)?.controller.abort(new Error('任务已停止'));
    for (const child of await this.db.rows('SELECT id FROM tasks WHERE parent_task_id=$1 AND owner_id=$2', [id,owner]))
      await this.cancel(owner,child.id);
    await this.db.transaction(async tx=>{
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[owner]);
      await tx.query("UPDATE tasks SET stop_requested_at=now() WHERE id=$1 AND owner_id=$2 AND status IN ('queued','running','waiting')",[id,owner]);
      if (task.agent_state?.question) await this.activity.resolveQuestion(tx,owner,id,task.agent_state.question.id);
      const cancelled=(await tx.query("UPDATE tasks SET status='cancelled',agent_state=(agent_state-'question') || '{\"phase\":\"cancelled\"}'::jsonb,updated=now() WHERE id=$1 AND owner_id=$2 AND status IN ('queued','waiting') RETURNING id,workspace_id,agent_state",[id,owner])).rows[0];
      if(cancelled){
        if(cancelled.workspace_id&&cancelled.agent_state?.runId)await this.devices.enqueueRunRelease(owner,cancelled.workspace_id,id,cancelled.agent_state.runId,tx);
        const event=(await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'state','{\"status\":\"cancelled\"}') RETURNING id",[id])).rows[0];
        if(task.assistant_id)await this.assistants.taskResult(tx,task,`state:${event.id}`,'cancelled');
      }
    });
    this.active.get(id)?.controller.abort(new Error("任务已停止"));
    if(task.workspace_id)void this.devices.flushExecutionReleases().catch(error=>console.error('执行释放待重试：',error.message));
    if(!this.active.has(id))await this.publishProjectOutput(owner,id);
    return this.get(owner, id);
  }
  async inputs(owner: string, id: string) {
    const task = await this.get(owner, id);
    const rows = await this.db.rows(`WITH inputs AS (${inputStateSql}) SELECT * FROM inputs
      WHERE (NOT delivered AND NOT cancelled) OR id IN (SELECT id FROM inputs WHERE delivered OR cancelled ORDER BY id DESC LIMIT 30)
      ORDER BY (NOT delivered AND NOT cancelled) DESC,
      CASE WHEN NOT delivered AND NOT cancelled THEN accepted_id END ASC, id DESC`, [id]);
    const errors = await this.db.rows("SELECT DISTINCT ON(data->>'key') data FROM events WHERE task_id=$1 AND type='input_delivery_error' ORDER BY data->>'key',id DESC", [id]);
    return { readOnly: task.readOnly, items: rows.filter(row=>row.data.native?.content?.display!==false).map(row => ({ ...row.data, version: row.data.version || 1,
      error: !row.cancelled && !row.delivered ? errors.find(error => error.data.key === row.data.key && error.data.version === (row.data.version || 1))?.data.message : undefined,
      status: row.cancelled ? "cancelled" : row.delivered ? "delivered" : "pending" })) };
  }
  async changeInput(owner: string, id: string, key: string, version: number, value?: { prompt: string; mode: "steer" | "followUp" }) {
    const task = await this.get(owner, id, true);
    if (task.project_id) await this.projects.get(owner, task.project_id, "write");
    return this.agent.editInput(id, key, live => this.db.transaction(async tx => {
      await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
      const current = (await tx.query("SELECT status,session_path FROM tasks WHERE id=$1 FOR UPDATE", [id])).rows[0];
      if (!current || (live ? current.status !== "running" : ["queued", "running"].includes(current.status))) throw new ConflictException("任务正在切换执行状态，请稍后刷新队列再试");
      if (!live && (await persistedInputs(current.session_path, [key])).has(key)) throw new ConflictException("原生会话已收到该指令，不能再修改或撤回");
      const row = (await tx.query(`SELECT * FROM (${inputStateSql}) inputs WHERE data->>'key'=$2`, [id, key])).rows[0];
      if (!row || row.delivered || row.cancelled) throw new ConflictException("指令已交付、已撤回或不存在，请刷新队列");
      if(row.data.native?.content?.display===false)throw new ConflictException('后台事件由助手活动管理，不能作为用户消息编辑');
      if ((row.data.version || 1) !== version) throw new ConflictException("指令已被修改，请刷新后重试");
      const updated = { ...row.data, ...value, version: version + 1 };
      if(value&&updated.native){
        const replaceText=(content:any)=>typeof content==='string'?value.prompt:[{type:'text',text:value.prompt},...(content||[]).filter((part:any)=>part.type!=='text')];
        updated.native={...updated.native,content:updated.native.kind==='custom'?{...updated.native.content,content:replaceText(updated.native.content.content)}:replaceText(updated.native.content),
          options:{...updated.native.options,...(updated.native.options?.deliverAs==='nextTurn'?{}:{deliverAs:value.mode})}};
      }
      await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,$2,$3)", [id, value ? "input_updated" : "input_cancelled", JSON.stringify(updated)]);
      if (value && row.data.messageId) await tx.query("UPDATE messages SET content=$3 WHERE id=$1 AND task_id=$2 AND role='user'", [row.data.messageId, id, value.prompt]);
      await tx.query('UPDATE tasks SET instruction_version=instruction_version+1,updated=now() WHERE id=$1',[id]);
      await this.assistants.taskChanged(tx,task,`input-edit:${key}:${version+1}`,value?'用户修改了未处理的要求':'用户撤回了未处理的要求',value?.prompt);
      return { ok: true };
    }));
  }
  async update(owner: string, id: string, value: { title?: string; archived?: boolean; pinned?: boolean }) {
    const current=await this.get(owner,id,true);requireOrdinaryConversation(current);
    return this.db.transaction(async tx=>{
    await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[owner]);
    if(value.title!==undefined){await requireContextIdle(tx,id);
      const row=(await tx.query('SELECT session_path FROM tasks WHERE id=$1 AND owner_id=$2',[id,owner])).rows[0];
      if(!this.agent.renameSession(id,value.title)&&row?.session_path){const {SessionManager}=await import('@earendil-works/pi-coding-agent');SessionManager.open(row.session_path).appendSessionInfo(value.title);}
    }
    // Archiving only organizes the owner's list. Execution and saved context
    // remain intact, and restoring a task does not create another conversation.
    const task = (await tx.query(
      `UPDATE tasks SET title=COALESCE($3,title),title_source=CASE WHEN $3::text IS NULL THEN title_source ELSE 'manual' END,
       archived_at=CASE WHEN $4::boolean IS NULL THEN archived_at
         WHEN $4 THEN COALESCE(archived_at,now()) ELSE NULL END,
       pinned_at=CASE WHEN $5::boolean IS NULL THEN pinned_at
         WHEN $5 THEN COALESCE(pinned_at,now()) ELSE NULL END,
       updated=now() WHERE id=$1 AND owner_id=$2 RETURNING ${columns}`,
      [id, owner, value.title ?? null, value.archived ?? null, value.pinned ?? null],
    )).rows[0];
    if (!task) throw new NotFoundException('任务不存在');
    return { ...task, readOnly: false };
    });
  }
  async remove(owner: string, id: string) {
    const task = await this.get(owner, id, true);
    requireOrdinaryConversation(task);
    const descendants=await this.db.rows(`WITH RECURSIVE descendants AS (
      SELECT id FROM tasks WHERE id=$1
      UNION ALL
      SELECT child.id FROM tasks child JOIN descendants parent ON child.parent_task_id=parent.id
    ) SELECT id FROM descendants WHERE id<>$1`,[id]);
    if (["queued", "running"].includes(task.status))
      throw new BadRequestException("请先停止任务再删除");
    await this.db.transaction(async tx => {
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [owner]);
      const tree = (await tx.query(`WITH RECURSIVE tree AS (
        SELECT * FROM tasks WHERE id=$1 AND owner_id=$2
        UNION ALL
        SELECT child.* FROM tasks child JOIN tree parent ON child.parent_task_id=parent.id
      ) SELECT id,owner_id,workspace_id,status,file_checkpoint_operation,agent_state FROM tree`, [id,owner])).rows;
      const current = tree.find(row => row.id === id);
      if (!current || ['queued','running'].includes(current.status)) throw new ConflictException('任务状态已变化，请先停止任务再删除');
      const active = tree.find(row => ['queued','running'].includes(row.status)
        || row.file_checkpoint_operation?.status === 'running'
        || ['running','cancelling','prepared'].includes(row.agent_state?.contextOperation?.status || ''));
      if (active) throw new BadRequestException('请先停止任务及其子智能体任务，再永久删除');
      for (const row of tree) await requireContextIdle(tx,row.id);
      const job = await tx.query(`WITH RECURSIVE tree AS (
        SELECT id FROM tasks WHERE id=$1 AND owner_id=$2
        UNION ALL
        SELECT child.id FROM tasks child JOIN tree parent ON child.parent_task_id=parent.id
      ) SELECT j.id FROM integration_jobs j JOIN tree ON tree.id=j.task_id WHERE j.status IN ('queued','running') LIMIT 1`, [id,owner]);
      if (job.rows.length) throw new BadRequestException('请先停止任务及其子智能体任务中的后台作业再永久删除');
      for(const row of tree)if(row.workspace_id&&row.agent_state?.runId)await this.devices.enqueueRunRelease(row.owner_id,row.workspace_id,row.id,row.agent_state.runId,tx);
      const removed = await tx.query("DELETE FROM tasks WHERE id=$1 AND owner_id=$2 AND status NOT IN ('queued','running') RETURNING id", [id,owner]);
      if (!removed.rows.length) throw new ConflictException('任务状态已变化，请先停止任务再删除');
    });
    if (!task.workspace_id) await this.workspaces.stopTask(task);
    else void this.devices.flushExecutionReleases().catch(error=>console.error('执行释放待重试：',error.message));
    await this.agent.releaseSession(id);
    for(const child of descendants)await this.agent.releaseSession(child.id);
    return { ok: true };
  }
  async event(id: string, type: string, data: any) {
    const event=await this.db.one(
      "INSERT INTO events(task_id,type,data) VALUES($1,$2,$3) RETURNING id,type,data,created",
      [id, type, JSON.stringify(data)],
    );
    if(['state','question','artifact','artifact_present','agent_retry','model_request','tool_start','tool_end'].includes(type))taskChanged(id);
    return event;
  }
  async events(owner: string, id: string, after: number) {
    await this.get(owner, id);
    return this.db.rows(
      "SELECT id,type,created,CASE WHEN type='tool_receipt' THEN data-'result' ELSE data END AS data FROM events WHERE task_id=$1 AND id>$2 ORDER BY id LIMIT 500",
      [id, after],
    );
  }
  async subtasks(owner: string, id: string) {
    await this.get(owner,id);
    return this.db.rows(`SELECT id,title,parent_tool_call_id,status,error,model,model_provider,thinking_level,permission_mode,created,updated,
      coordination_id,subtask_spec->>'retryOf' AS retry_of,subtask_spec->>'sourceId' AS source_id,
      project_delivery->>'deliveryStatus' AS delivery_status,project_delivery->>'reviewStatus' AS review_status,
      (SELECT r.id FROM tasks r WHERE r.coordination_id=tasks.coordination_id AND r.subtask_spec->>'retryOf'=tasks.id) AS superseded_by,
      right(output,1200) AS output,length(output)>1200 AS output_truncated,agent_state->'question' AS question,
      agent_state->>'phase' AS phase,agent_state->'tools' AS tools,agent_state->'steps' AS steps,
      agent_state->'projectRecovery' AS project_recovery,
      (${subtaskExecutionTimingSql}) AS execution_timing,
      (SELECT ${subtaskActivityJson} FROM events WHERE task_id=tasks.id AND ${subtaskActivityWhere} ORDER BY id DESC LIMIT 1) AS activity,
      (SELECT COALESCE(sum(input_tokens+output_tokens+cache_tokens),0)::text FROM usage_entries WHERE resource_id=tasks.id AND kind='tokens') AS tokens
      FROM tasks WHERE parent_task_id=$1 ORDER BY created,subtask_index`, [id]);
  }
  async agentMessages(owner: string, id: string, query: import('./agent-message-history.js').AgentMessageQuery) {
    await this.get(owner, id);
    return new AgentCoordination(this.db).messages(owner, id, query);
  }
  async subtaskActivity(owner: string, parentId: string, childId: string, after: number) {
    await this.get(owner, parentId);
    if (!await this.db.one('SELECT id FROM tasks WHERE id=$1 AND parent_task_id=$2 AND owner_id=$3', [childId, parentId, owner]))
      throw new NotFoundException('子任务不存在');
    const rows = await this.db.rows(`SELECT ${subtaskActivityJson} AS activity FROM events
      WHERE task_id=$1 AND id>$2 AND ${subtaskActivityWhere} ORDER BY id LIMIT 201`, [childId, after]);
    const events = rows.slice(0, 200).map(row => row.activity);
    return { events, cursor: events.at(-1)?.id || String(after), hasMore: rows.length > 200 };
  }
  private async delegate(parent: any, callId: string, request: Delegation, signal: AbortSignal) {
    // Layout and ancestry belong to the host. Keep the replay digest limited
    // to the original request, including for callers replaying persisted rows.
    request={...request,tasks:request.tasks.map(dispatchSpec)};
    await this.config.agentLimits.refresh();
    if (!parent.workspace_id && !parent.project_run && !isDrawingScene(parent.scene_context) && parent.source!=='a2a' && !parent.coordination_id)
      throw Error('当前会话缺少执行工作区');
    if (parent.parent_task_id && (!parent.coordination_id || !request.background)) throw Error('子任务仅支持异步隔离委派');
    if (!request.tasks.length || request.tasks.length>100) throw Error('每次派发需要 1–100 个子任务');
    if (request.background && request.tasks.some(task=>task.workspace!=='isolated')) throw Error('异步子任务必须使用 workspace=isolated');
    if (request.mode === 'parallel' && parent.permission_mode !== 'plan' && request.tasks.some(task=>!task.readOnly && task.workspace!=='isolated'))
      throw Error('并行写入需要 workspace=isolated；共享目录写入请使用 sequential');
    const preferences=await this.db.one('SELECT settings FROM users WHERE id=$1',[parent.owner_id]);
    const binding=await this.models.profiles.task(parent.owner_id,parent.id);
    const defaults=subtaskModelSchema.safeParse(binding?binding.subtaskModel:preferences?.settings?.subtaskModel);
    const selections=new Map<Delegation['tasks'][number],{model:string;provider:string;thinkingLevel:ModelOptions['thinkingLevel']|null|undefined}>();
    for (const spec of request.tasks) {
      if(!spec.retryOf){
        const choice=subtaskModel(parent,spec,defaults.success?defaults.data:undefined),selected=await this.models.require(parent.owner_id,choice.model,parent.thinking_level,choice.provider,parent.id);
        selections.set(spec,{model:selected.model,provider:sessionModelProvider(selected),thinkingLevel:selected.options?.thinkingLevel||parent.thinking_level});
      }
      if (spec.replaceFailedStartup && !spec.retryOf) throw Error('替换启动失败任务必须提供 retryOf');
      if ((spec.inputFileIds||[]).some(id=>!(parent.file_ids||[]).includes(id))) throw Error('子任务附件必须来自父任务显式附件清单');
      for (const id of spec.inputFileIds||[]) await this.files.get(parent.owner_id,id);
      if (spec.inputFiles?.length && spec.workspace!=='isolated') throw Error('inputFiles 仅用于独立子任务目录');
      for (const path of spec.inputFiles||[]) if (path.replaceAll('\\','/').split('/').some(part=>!part||part==='.'||part==='..'||/[:\x00-\x1f]/.test(part)) || path.replaceAll('\\','/').startsWith('.zelos-tasks/')) throw Error('子任务输入必须是父工作空间内的普通文件路径');
    }
    signal.throwIfAborted();
    let committedScope:string|null=null;
    const children = await this.db.transaction(async tx=>{
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[parent.owner_id]);
      const current=(await tx.query('SELECT status,stop_requested_at,coordination_id,project_sources,project_run,scene_context,parent_task_id,subtask_spec FROM tasks WHERE id=$1',[parent.id])).rows[0];
      signal.throwIfAborted();
      if (current?.status!=='running' || current.stop_requested_at || this.closing) throw Error('父任务已停止');
      if (!request.background && current.coordination_id) throw Error('项目协作执行请使用 spawn_agents，不能混用共享目录的同步委派');
      const scope = request.background ? current.coordination_id || randomUUID() : null;
      if(scope && !current.coordination_id)await tx.query('UPDATE tasks SET coordination_id=$2 WHERE id=$1',[parent.id,scope]);
      committedScope=scope;
      const digest=permissionDigest(request);
      const receipt=(await tx.query("SELECT data FROM events WHERE task_id=$1 AND type='subtask_dispatch' AND data->>'callId'=$2 ORDER BY id DESC LIMIT 1",[parent.id,callId])).rows[0]?.data;
      if(receipt){
        if(receipt.digest!==digest)throw Error('子任务调用标识与参数冲突');
        return (receipt.taskIds as string[]).map(id=>({id,existing:true}));
      }
      const existing=(await tx.query('SELECT * FROM tasks WHERE parent_task_id=$1 AND parent_tool_call_id=$2 ORDER BY subtask_index',[parent.id,callId])).rows;
      if (existing.length) {
        if (existing.length!==request.tasks.length || existing.some((task,index)=>{return permissionDigest(dispatchSpec(task.subtask_spec))!==permissionDigest({mode:request.mode,...(request.background?{background:true}:{}),...request.tasks[index]});}))
          throw Error('子任务调用标识与参数冲突');
        return existing.map(task=>({...task,existing:true}));
      }
      const limits=this.config.agentLimits;
      const additions=request.tasks.filter(item=>!item.retryOf).length;
      if (additions) {
        if (!limits.canDelegate(current)) throw Error('已关闭子任务创建或已达到最大委派深度');
        if (parent.source==='a2a' && (await tx.query("SELECT task_id FROM a2a_tasks WHERE task_id=$1 AND request->>'executionMode'='observation'",[parent.id])).rows.length)
          throw Error('观察节点只执行模型推理');
        const {total}=(await tx.query('SELECT count(*) AS total FROM tasks WHERE parent_task_id=$1',[parent.id])).rows[0];
        if (Number(total)+additions>limits.maxChildren)
          throw Error(`子任务总数上限 ${limits.maxChildren}，已创建 ${total}，本次新增 ${additions}。请减少派发数量或恢复原任务。`);
      }
      const depth=limits.depth(current)+1;
      const rows=[],caller=current.parent_task_id?undefined:await taskCallerDelivery(tx,{...parent,...current});
      if(caller&&!current.project_sources)throw Error('调用方项目请先登记完整原件及辅助附件，再按 sourceId 派发');
      for (const [index,requested] of request.tasks.entries()) {
        let spec={...requested},replacedId:string|undefined,selection=selections.get(requested);
        delete spec.source;
        const source=await sourceForDispatch(tx,{...parent,...current},spec);
        if(source)spec.source=source;
        // A file-producing source assignment claims the original until completion.
        // Catch an incompatible plan before creating that immutable child snapshot.
        if(!spec.retryOf && source && (caller || isDrawingScene(current.scene_context)) &&
          (parent.permission_mode==='plan' || spec.readOnly || spec.agentDefinition?.permissionMode==='plan'))
          throw Error('原图交付需要写入成果；请在可执行的父任务下使用 workspace=isolated、readOnly=false（或省略），并选择可执行的 Agent 角色。输入和环境检查可先在主任务完成；本次派发已回滚，原图仍可重新派发。');
        if(spec.retryOf){
          if(!request.background)throw Error('retryOf 仅用于异步子任务恢复');
          const recovered=await recoverSubtask(tx,parent,scope!,spec,`${callId}:${index}`);
          if(recovered.child){rows.push(recovered.child);continue;}
          spec=recovered.replacement!;replacedId=recovered.replacedId;
          selection=recovered.modelSelection;
        }
        if(!selection)throw Error('子任务模型配置缺失，请重新派发');
        const declared=caller?.sources.filter(item=>`sha256:${item.sha256}`===source?.sourceId)||[];
        if(caller&&!declared.length)throw Error('子任务原件需要属于调用方固定来源清单');
        const attached=declared.filter(item=>item.fileId?(spec.inputFileIds||[]).includes(item.fileId):(spec.inputFiles||[]).includes(item.path||''));
        const prompt=spec.prompt+(caller?callerDeliveryPrompt({...caller,sources:attached.length?attached:declared}):'');
        if(prompt.length>256000)throw Error('子任务与固定成果合同合并后超过提示词容量');
        const id=randomUUID(),mode=parent.permission_mode==='plan'||spec.readOnly?'plan':spec.agentDefinition?.permissionMode==='default'?'default':parent.permission_mode;
        spec.workspaceLayout=3;
        const child=(await tx.query(`INSERT INTO tasks(id,owner_id,project_id,workspace_id,title,prompt,model,thinking_level,permission_mode,
          file_ids,source,parent_task_id,parent_tool_call_id,subtask_index,subtask_spec,model_provider,model_catalog,scene_context)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'subtask',$11,$12,$13,$14,$15,(SELECT model_catalog FROM tasks WHERE id=$11),(SELECT scene_context FROM tasks WHERE id=$11)) RETURNING *`,
          [id,parent.owner_id,parent.project_id,parent.workspace_id,spec.title,prompt,selection.model,selection.thinkingLevel,mode,
            JSON.stringify(spec.inputFileIds||[]),parent.id,callId,index,JSON.stringify({mode:request.mode,...(request.background?{background:true}:{}),...spec,...(depth>1?{depth,rootTaskId:current.subtask_spec?.rootTaskId||current.parent_task_id}:{})}),selection.provider])).rows[0];
        await copyTaskModelBinding(tx,parent.owner_id,replacedId||parent.id,id);
        await retainTaskFiles(tx,id,spec.inputFileIds||[]);
        await copyTaskResourceBinding(tx,parent.owner_id,replacedId||parent.id,id);
        if(replacedId)await tx.query('DELETE FROM tasks WHERE id=$1',[replacedId]);
        if (scope) await tx.query('UPDATE tasks SET coordination_id=$2 WHERE id=$1',[id,scope]);
        await tx.query("INSERT INTO messages(id,task_id,role,content) VALUES($1,$2,'user',$3)",[randomUUID(),id,prompt]);
        await tx.query("UPDATE tasks SET agent_state=jsonb_build_object('resourceChoices',COALESCE((SELECT agent_state->'resourceChoices' FROM tasks WHERE id=$2),'[]'::jsonb)) WHERE id=$1",[id,parent.id]);
        await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'subtask',$2),($3,'state',$4)",
          [parent.id,JSON.stringify({taskId:id,callId,title:spec.title,status:'queued',replacedTaskId:replacedId}),id,JSON.stringify({status:'queued'})]);
        // Keep prior dispatch receipts usable after replacement, so replaying
        // an older call cannot resurrect its removed startup failure.
        if(replacedId)await tx.query(`UPDATE events SET data=jsonb_set(data,'{taskIds}',
          (SELECT jsonb_agg(CASE WHEN value=$2 THEN to_jsonb($3::text) ELSE to_jsonb(value) END ORDER BY ordinal)
           FROM jsonb_array_elements_text(data->'taskIds') WITH ORDINALITY AS ids(value,ordinal)))
          WHERE task_id=$1 AND type='subtask_dispatch' AND data->'taskIds' ? $2`,[parent.id,replacedId,id]);
        rows.push(child);
      }
      await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'subtask_dispatch',$2)",[parent.id,JSON.stringify({callId,digest,taskIds:rows.map(row=>row.id)})]);
      return rows;
    });
    if (request.background) {
      parent.coordination_id=committedScope;
      const ids=new Set(children.map(child=>child.id));
      return (await new AgentCoordination(this.db).list(parent.id)).filter(child=>ids.has(child.id));
    }
    // The compatibility tool waits inline, while poll() owns every start and
    // hands the worker slot back to the parent once the batch settles.
    const active=this.active.get(parent.id);
    try {
      if(children.some(child=>!child.existing)) {
        if(!active)throw Error('同步委派的父任务已退出');
        await new Promise<void>(resolve=>{
          const resume=()=>{signal.removeEventListener('abort',resume);resolve();};
          active.delegation={callId,resume};
          signal.addEventListener('abort',resume,{once:true});
          if(signal.aborted)resume();
        });
        if (active.delegation) delete active.delegation;
      }
      signal.throwIfAborted();
      return await this.delegationResults(parent.id,callId);
    } finally {
      if(signal.aborted || this.closing || !active) for(const child of children)if(!child.existing)await this.cancel(parent.owner_id,child.id);
    }
  }
  private async delegationResults(parentId:string,callId:string) {
    const rows = await this.db.rows(`SELECT id,title,status,error,model,model_provider,thinking_level,output,subtask_spec,agent_state->'checks' AS checks,
      (SELECT jsonb_agg(jsonb_build_object('id',f.id,'name',f.name)) FROM files f WHERE f.task_id=tasks.id AND f.kind='artifact') AS files
      FROM tasks WHERE parent_task_id=$1 AND parent_tool_call_id=$2 ORDER BY subtask_index`,[parentId,callId]);
    return rows.map(({subtask_spec,...child})=>({...child,...(subtask_spec?.workspace==='isolated'?{directory:subtaskDirectory(child.id,subtask_spec)}:{})}));
  }
  /** A CLI process can exit while a synchronous batch is waiting for human input.
   * Deliver its settled results exactly once through the existing durable input queue. */
  async resumeWaitingDelegation(owner:string,id:string,callId:string) {
    if(await this.db.one(`SELECT id FROM tasks WHERE owner_id=$1 AND parent_task_id=$2 AND parent_tool_call_id=$3
      AND status IN ('queued','running','waiting') LIMIT 1`,[owner,id,callId]))return false;
    const children=await this.delegationResults(id,callId);
    return this.db.transaction(async tx=>{
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[owner]);
      const changed=await tx.query(`UPDATE tasks SET status='queued',updated=now(),
        agent_state=(agent_state-'waitingDelegation')||'{"resume":true,"backgroundInput":true}'::jsonb
        WHERE owner_id=$1 AND id=$2 AND status='waiting' AND stop_requested_at IS NULL
        AND agent_state->>'waitingDelegation'=$3 RETURNING id`,[owner,id,callId]);
      if(!changed.rows.length)return false;
      const prompt='用户已处理子任务问题，原委派批次的最终结果如下。请核对结果并继续原任务。\n'+JSON.stringify(children);
      const input={key:randomUUID(),version:1,mode:'followUp',source:'agent',prompt,native:{kind:'custom',
        content:{customType:'agent-message',content:prompt,display:false,details:{callId}},options:{triggerTurn:true,deliverAs:'followUp'}}};
      await tx.query(`INSERT INTO events(task_id,type,data) VALUES($1,'agent_input',$2),($1,'state','{"status":"queued","source":"delegation"}')`,[id,JSON.stringify(input)]);
      return true;
    });
  }
  tick() {
    if (this.pollTask || this.closing)
      return this.pollTask || Promise.resolve();
    this.pollTask = this.poll().finally(() => {
      this.pollTask = undefined;
    });
    return this.pollTask;
  }
  async dispatchAssistantInput(id:string) {
    return this.agent.dispatchInputs(id).catch(() => false);
  }
  private async assistantControl(owner:string,id:string,action:'steer'|'stop') {
    if(action==='steer')return this.dispatchAssistantInput(id);
    const task=await this.db.one('SELECT execution_epoch,stop_requested_at FROM tasks WHERE id=$1 AND owner_id=$2',[id,owner]);
    const active=this.active.get(id);
    // A retried stop result must not cancel a newer run explicitly resumed by
    // the user. The transaction already persisted cancellation for queued work.
    if(task?.stop_requested_at&&active&&active.epoch===task.execution_epoch)active.controller.abort(new Error('任务已停止'));
  }
  async serviceRuntime(owner:string) {
    const rows=await this.db.rows("SELECT status,count(*) AS n FROM tasks WHERE owner_id=$1 AND source='a2a' AND status IN ('queued','running','waiting') GROUP BY status",[owner]);
    const counts={queued:0,running:0,waiting:0,...Object.fromEntries(rows.map(row=>[row.status,Number(row.n)]))};
    const {maxChildren,maxDepth}=this.config.agentLimits;
    return {ownerId:owner,limit:this.config.concurrency,globalLimit:this.config.concurrency,maxChildren,maxDepth,
      ...counts,model:this.agent.serviceMetrics.snapshot(owner)};
  }
  private async poll() {
    await this.config.agentLimits.refresh();
    if(Date.now()>=this.recoveryAt){await this.attempts.recover(new Set(this.active.keys()));await new AgentCoordination(this.db).reconcile();this.recoveryAt=Date.now()+1000;}
    const storageRefusals = new Map<string, NonNullable<Awaited<ReturnType<typeof taskStorageAdmission>>>>();
    let examined = 0;
    // A full-volume backlog must yield to cancellation, recovery and the next
    // poll even when its first retry deadlines expire while checking the tail.
    while (!this.closing && examined++ < 32) {
      // Reserve a coordinator slot so a long background task cannot prevent
      // the user from talking to the assistant, including concurrency=1.
      const running = await this.db.rows("SELECT id,owner_id,kind,coordination_id,parent_task_id,agent_state->'question' AS question FROM tasks WHERE status='running'");
      const busy = running.filter(task=>!task.question && this.active.has(task.id) && !this.active.get(task.id)?.delegation);
      const isCoordinator=(task:any)=>task.kind==='assistant_main'||!!task.coordination_id&&!task.parent_task_id;
      // Only one reservation is shared across coordinators. Multiple active
      // roots can become coordinators concurrently on their first dispatch.
      const coordinatorAvailable = !busy.some(isCoordinator);
      const available = busy.length - Number(!coordinatorAvailable) < this.config.concurrency;
      if(available) {
        let resumed=false;
        for (const parent of running) {
          const active=this.active.get(parent.id);
          const batch=active?.delegation;
          if(!active||!batch)continue;
          const unfinished=await this.db.one(`SELECT status FROM tasks WHERE parent_task_id=$1 AND parent_tool_call_id=$2
            AND status IN ('queued','waiting','running') ORDER BY (status='waiting') DESC LIMIT 1`,[parent.id,batch.callId]);
          if((!unfinished || process.env.NODE_ENV==='cli' && unfinished.status==='waiting') && active.delegation===batch){
            delete active.delegation;
            batch.resume();
            resumed=true;
            break;
          }
        }
        if(resumed)continue;
      }
      if (!available && !coordinatorAvailable) break;
      const runnable = `q.status='queued' AND q.stop_requested_at IS NULL AND NOT (${contextBusySql})
        AND (q.agent_state->'storageWait'->>'status' IS DISTINCT FROM 'waiting' OR (q.agent_state->'storageWait'->>'retryAt')::numeric <= extract(epoch from clock_timestamp())*1000)
        AND (q.agent_state->'projectRecovery'->>'status' IS DISTINCT FROM 'waiting' OR (q.agent_state->'projectRecovery'->>'retryAt')::numeric <= extract(epoch from clock_timestamp())*1000)
        AND (q.assistant_id IS NULL OR EXISTS(SELECT 1 FROM assistants a WHERE a.id=q.assistant_id AND a.owner_id=q.owner_id AND a.state='active' AND a.authorization_version=q.assistant_version))
        AND (CASE WHEN q.kind='assistant_main' OR q.coordination_id IS NOT NULL AND q.parent_task_id IS NULL THEN ${coordinatorAvailable} ELSE ${available} END)
        AND (q.parent_task_id IS NULL OR EXISTS(
          SELECT 1 FROM tasks parent WHERE parent.id=q.parent_task_id AND parent.stop_requested_at IS NULL
            AND (q.subtask_spec->>'background'='true' AND parent.coordination_id=q.coordination_id
              AND parent.status IN ('queued','running','waiting')
              OR q.coordination_id IS NULL AND (parent.status='running' OR parent.status='waiting'
                AND parent.agent_state->>'waitingDelegation'=q.parent_tool_call_id))))
        AND (q.subtask_spec->>'mode' IS DISTINCT FROM 'sequential' OR NOT EXISTS(
          SELECT 1 FROM tasks sibling WHERE sibling.parent_task_id=q.parent_task_id
            AND sibling.parent_tool_call_id=q.parent_tool_call_id AND sibling.subtask_index<q.subtask_index
            AND sibling.status IN ('queued','running','waiting')))
        AND COALESCE(q.resource_refresh->>'status','') NOT IN ('pending','running','cancelling')
        AND COALESCE(q.file_checkpoint_operation->>'status','')<>'running'
        AND (q.workspace_id IS NULL OR NOT EXISTS(SELECT 1 FROM tasks active WHERE active.workspace_id=q.workspace_id
          AND ((active.status='running' OR active.status='waiting' AND active.coordination_id IS NOT NULL)
            AND (q.coordination_id IS NULL OR active.coordination_id IS DISTINCT FROM q.coordination_id)
            AND (q.parent_task_id IS NULL OR q.coordination_id IS NOT NULL OR
              (active.id<>q.parent_task_id AND (active.parent_task_id IS DISTINCT FROM q.parent_task_id
                OR active.parent_tool_call_id IS DISTINCT FROM q.parent_tool_call_id)))
            OR active.resource_refresh->>'status' IN ('pending','running','cancelling') OR active.file_checkpoint_operation->>'status'='running')))`;
      const candidate = await this.db.one(`SELECT q.id,q.owner_id FROM tasks q WHERE ${runnable}
        ORDER BY (q.kind='assistant_main' OR q.coordination_id IS NOT NULL AND q.parent_task_id IS NULL) DESC,
        (SELECT count(*) FROM tasks active WHERE active.owner_id=q.owner_id AND active.status='running' AND active.agent_state->'question' IS NULL),
        (SELECT max(a.started) FROM task_attempts a JOIN tasks recent ON recent.id=a.task_id WHERE recent.owner_id=q.owner_id) NULLS FIRST,
        q.created,q.id LIMIT 1`);
      if (!candidate) break;
      if (this.active.has(candidate.id)) break;
      const storageRefusal = storageRefusals.get(candidate.owner_id) || await taskStorageAdmission(this.config.dataDir, candidate.owner_id);
      if (storageRefusal) {
        storageRefusals.set(candidate.owner_id, storageRefusal);
        await this.db.transaction(async tx => {
          await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [candidate.owner_id]);
          await deferTaskForStorage(tx, candidate, storageRefusal);
        });
        continue;
      }
      const claimed = await this.db.transaction(async tx => {
        // Resource maintenance uses the same owner lock, including another
        // conversation in the same workspace. Recheck eligibility under it.
        await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [candidate.owner_id]);
        const task=(await tx.query(`UPDATE tasks q SET status='running',error=NULL,agent_state=agent_state-'storageWait',updated=now() WHERE q.id=$1 AND ${runnable} RETURNING q.*`, [candidate.id])).rows[0];
        return task?{task,fence:await this.attempts.claim(tx,task)}:undefined;
      });
      if (!claimed) continue;
      const {task,fence}=claimed;
      const controller = new AbortController();
      const stopHeartbeat=fence?this.attempts.heartbeat(fence,controller):undefined;
      const run=()=>this.execute(task,controller,undefined,fence);
      const done = (fence?this.db.withExecution(fence,run):run())
        .catch((error) => console.error("Task persistence:", error.message))
        .finally(async () => {await stopHeartbeat?.();this.active.delete(task.id);taskChanged(task.id);});
      this.active.set(task.id, { controller, done, epoch:fence?.epoch });
    }
  }
  private async enterSession(task:any,entry:SessionEntryHost,parentSignal:AbortSignal){
    if(this.closing||this.active.has(task.id))throw Error('目标会话仍在执行');
    await this.agent.releaseSession(task.id);
    const controller=new AbortController(),abort=()=>controller.abort(parentSignal.reason);
    parentSignal.addEventListener('abort',abort,{once:true});if(parentSignal.aborted)abort();
    const done=this.execute(task,controller,entry);this.active.set(task.id,{controller,done});
    try{await done;if(entry.failure)throw Error(entry.failure);}
    finally{parentSignal.removeEventListener('abort',abort);this.active.delete(task.id);}
  }
  private async execute(task: any, controller: AbortController,entry?:SessionEntryHost,fence?:ExecutionFence) {
    const bootstrap=task.plugin_bootstrap?.status==='queued'?task.plugin_bootstrap:undefined;
    let interacted=false;
    let modelFailure: ModelRequestFailure | undefined;
    let output = "",
      status = "completed",
      failure: string | null = null;
    try {
      if(bootstrap)await this.db.query("UPDATE tasks SET plugin_bootstrap=plugin_bootstrap||'{\"status\":\"running\"}'::jsonb WHERE id=$1",[task.id]);
      await this.event(task.id, "state", { status: "running" });
      const result = await this.agent.run(
        task,
        controller.signal,
        async (type, data) => {
          if(['user','assistant','tool_start'].includes(type))interacted=true;
          if (type === "usage")
            await this.usage.record(task.owner_id, task.id, data);
          if (type === "delta") {
            output += data.text;
            await this.db.query(
              "UPDATE tasks SET output=$2,updated=now() WHERE id=$1",
              [task.id, output],
            );
          }
          if (type === "response_reset") {
            output = "";
            await this.db.query("UPDATE tasks SET output='',updated=now() WHERE id=$1", [task.id]);
          }
          if (type === "assistant"||type==='user') {
            const messageId = data.messageId || randomUUID();
            await this.db.transaction(async tx => {
              await tx.query("INSERT INTO messages(id,task_id,role,content) VALUES($1,$2,$3,$4)", [messageId, task.id, type, data.text]);
              await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,$2,$3)", [task.id, type, JSON.stringify({ ...data, messageId })]);
            });
            return;
          }
          if(type==='question') {
            await this.db.transaction(async tx=>{
              await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[task.owner_id]);
              const event=(await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,$2,$3) RETURNING id",[task.id,type,JSON.stringify(data)])).rows[0];
              await this.assistants.taskResult(tx,task,`question:${event.id}`,'waiting');
              if(task.source!=='a2a')await this.activity.notify(tx,{owner:task.owner_id,key:`question:${event.id}`,title:task.title,status:'waiting',taskId:task.id,question:data});
            });
          } else if (type === 'question_dismissed') {
            await this.db.transaction(async tx => {
              await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[task.owner_id]);
              await tx.query('INSERT INTO events(task_id,type,data) VALUES($1,$2,$3)',[task.id,type,JSON.stringify(data)]);
              await this.activity.resolveQuestion(tx,task.owner_id,task.id,data.questionId);
            });
          } else await this.event(task.id, type, data);
        },
        { entry,delegate: (callId,request,signal)=>this.delegate(task,callId,request,signal),replace:(target,next)=>this.enterSession(target,next,controller.signal),
          coordination: {
            list:()=>new AgentCoordination(this.db).list(task.id),
            messages:query=>new AgentCoordination(this.db).messages(task.owner_id,task.id,query),
            registerSources:(input,signal)=>new ProjectSources(this.db,this.config,this.files,this.devices).register(task,input,signal),
            verifyDelivery:(input,signal)=>new ProjectDelivery(this.db,this.config,this.files,this.devices,this.workspaces).verify(task,input,signal),
            recordRelations:(input,signal)=>recordProjectRelations(this.db,task.owner_id,task.id,input,signal),
            projectState:input=>projectState(this.db,task.owner_id,task.id,input),
            send:async(key,input)=>{
              const result=await new AgentCoordination(this.db).send(task.owner_id,task.id,key,input);
              const target=input.to==='parent'?task.parent_task_id:input.to;
              if(target)await this.agent.dispatchInputs(target).catch(()=>false);
              return result;
            },
            acknowledge:id=>new AgentCoordination(this.db).acknowledge(task.owner_id,task.id,id),
          },
          assistantControl:(id,action)=>this.assistantControl(task.owner_id,id,action) },
      );
      if (result.outcome === "blocked") {
        status = "blocked";
        failure = result.summary || "任务仍有未完成事项";
      }
      if (result.outcome === "waiting") status = "waiting";
    } catch (error) {
      if (error instanceof ModelRequestFailure && !controller.signal.aborted && !this.closing) modelFailure = error;
      status = controller.signal.aborted ? "cancelled" : "failed";
      if(this.closing&&(task.assistant_id||task.source==='a2a'||task.coordination_id))status='interrupted';
      failure = String(
        controller.signal.aborted
          ? controller.signal.reason?.message || "任务已停止"
          : (error as Error).message || "任务执行失败",
      ).slice(0, 1200);
      if(entry)entry.failure=failure;
    } finally {
      const descendantsToAbort: AbortController[] = [];
      await this.db.transaction(async (tx) => {
        // Share the input acceptance lock so a late committed input either gets
        // a new run or is rejected before acceptance. It cannot silently vanish.
        await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [task.owner_id]);
        const latest=(await tx.query('SELECT * FROM tasks WHERE id=$1',[task.id])).rows[0];
        // A first-run spawn can establish the scope after execute() was entered.
        task.coordination_id = latest?.coordination_id;
        const stopped=latest?.stop_requested_at;
        if(stopped){status='cancelled';failure='任务已停止';}
        else if(controller.signal.reason instanceof SuspendForInput && latest?.agent_state?.question?.id) {
          // A paused permission must never publish a cancelled result to its parent.
          status='waiting';failure=null;
          await tx.query(`UPDATE tasks SET agent_state=agent_state||'{"phase":"waiting","outcome":"waiting"}'::jsonb WHERE id=$1`,[task.id]);
        }
        if (modelFailure && !stopped && !bootstrap && !entry && await scheduleProjectRecovery(tx, latest, modelFailure)) {
          status='queued'; failure=null;
        }
        if(status==='interrupted'&&task.assistant_id)await tx.query(`UPDATE tasks SET agent_state=agent_state||'{"restartPending":true}'::jsonb WHERE id=$1`,[task.id]);
        if(bootstrap){const operation={id:bootstrap.id,status:status==='completed'?'completed':status==='cancelled'?'cancelled':'failed',error:failure,startedAt:bootstrap.startedAt,finishedAt:new Date().toISOString()};
          status=bootstrap.previous.status;failure=bootstrap.previous.error;
          await tx.query('UPDATE tasks SET agent_state=$2,plugin_bootstrap=$3,output=$4 WHERE id=$1',[task.id,JSON.stringify(bootstrap.previous.agentState),JSON.stringify(operation),task.output]);
          await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'execution',$2),($1,'extension_ready',$3)",[task.id,JSON.stringify(bootstrap.previous.agentState),JSON.stringify(operation)]);
        }
        if(entry?.preserve&&!interacted&&status==='completed'){
          status=entry.preserve.status;failure=entry.preserve.error;
          await tx.query('UPDATE tasks SET agent_state=$2,output=$3 WHERE id=$1',[task.id,JSON.stringify(entry.preserve.agent_state),entry.preserve.output]);
        }
        const terminalState=(await tx.query('SELECT agent_state FROM tasks WHERE id=$1',[task.id])).rows[0]?.agent_state;
        if(task.coordination_id&&['completed','blocked'].includes(status)&&!terminalState?.responseIncomplete&&!terminalState?.contextRecoveryFailed){
          const unfinished=(await tx.query(`SELECT c.status FROM tasks c WHERE c.parent_task_id=$1 AND c.coordination_id=$2 AND c.status<>'completed'
            AND NOT EXISTS(SELECT 1 FROM tasks r WHERE r.coordination_id=c.coordination_id AND r.subtask_spec->>'retryOf'=c.id)`,[task.id,task.coordination_id])).rows;
          if(unfinished.some(child=>['queued','running','waiting'].includes(child.status))){
            status='waiting';failure=null;
            if(terminalState){terminalState.phase='coordinating';terminalState.outcome='waiting';}
            await tx.query("UPDATE tasks SET agent_state=agent_state||'{\"phase\":\"coordinating\",\"outcome\":\"waiting\"}'::jsonb WHERE id=$1",[task.id]);
          } else if(unfinished.length&&status==='completed'){status='blocked';failure='仍有图纸子任务未完成，请核对结果并继续原子任务';}
        }
        if (!modelFailure && (["completed", "blocked"].includes(status) || status==='waiting'&&terminalState?.phase==='coordinating') && !terminalState?.responseIncomplete && !terminalState?.contextRecoveryFailed) {
          const pending = await tx.query(`SELECT id FROM (${runnableInputSql}) pending LIMIT 1`, [task.id]);
          if (pending.rows.length) {
            status = "queued";
            failure = null;
            await tx.query("UPDATE tasks SET agent_state=agent_state || '{\"resume\":true,\"backgroundInput\":true}'::jsonb WHERE id=$1", [task.id]);
          }
        }
        if(status==='completed'&&requiresDigitizationProject(latest)&&!latest.project_sources){
          status='blocked';failure='完整数字化须登记全部原件（含单图），完成子任务和宿主交付核验';
        }
        if(status==='completed'&&latest&&!latest.parent_task_id&&!bootstrap&&!entry?.preserve){
          const caller=await taskCallerDelivery(tx,latest),problem=caller&&callerInventoryProblem(caller,latest);
          if(problem){status='blocked';failure=problem;}
        }
        let delivery;
        if(latest?.project_sources&&!latest.parent_task_id&&!bootstrap&&!entry?.preserve){
          delivery=await reconcileProjectDelivery(tx,latest,status);
          if(status==='completed'&&delivery?.deliveryStatus!=='complete'){
            status='blocked';failure='项目仍有待分类、漏交或未通过宿主校验的原图，请核对原图清单并逐图 verify_project_delivery';
            await reconcileProjectDelivery(tx,{...latest,project_delivery:delivery},status);
          }
        }
        await tx.query(
          "UPDATE tasks SET status=$2,error=$3,updated=now() WHERE id=$1",
          [task.id, status, failure],
        );
        if (!modelFailure && ['completed','waiting'].includes(status)) await tx.query("UPDATE tasks SET agent_state=agent_state-'projectRecovery' WHERE id=$1", [task.id]);
        // A blocked coordinator can still pass its last check when the host
        // publishes the manifest. Keep the external result provisional until then.
        if(status==='blocked' && delivery && task.source==='a2a' &&
           await canCompletePublishedProject(tx,{...latest,status,agent_state:terminalState},delivery.deliveryStatus)) {
          await tx.query(`UPDATE tasks SET agent_state=agent_state||'{"publicationPending":true}'::jsonb WHERE id=$1`,[task.id]);
        }
        const event = await tx.query(
          "INSERT INTO events(task_id,type,data) VALUES($1,$2,$3) RETURNING id",
          [task.id, "state", JSON.stringify({ status, error: failure, ...(task.coordination_id?{source:'coordination'}:{}) })],
        );
        await new AgentCoordination(this.db).publishResult(tx,task,`result:${event.rows[0].id}`,status);
        const relevant = !bootstrap && await this.assistants.taskResult(tx,task,`state:${event.rows[0].id}`,status,failure);
        if(!bootstrap&&task.source!=='a2a')await this.activity.notify(tx, {
          owner: task.owner_id,
          key: `task:${task.id}:${event.rows[0].id}`,
          title: task.title,
          status,
          taskId: task.id,
          unchanged: relevant === false,
        });
        if (task.coordination_id && ['failed','cancelled','blocked'].includes(status)) {
          // Close the child queue while the coordinator still owns its attempt
          // and the owner lock. A finished attempt cannot write cancellation,
          // and a later project resume must not race with this cleanup.
          const descendants=(await tx.query(`WITH RECURSIVE tree AS (
            SELECT id FROM tasks WHERE parent_task_id=$1 AND coordination_id=$2 AND owner_id=$3
            UNION ALL SELECT t.id FROM tasks t JOIN tree p ON t.parent_task_id=p.id
              WHERE t.coordination_id=$2 AND t.owner_id=$3
          ) SELECT * FROM tasks WHERE id IN (SELECT id FROM tree) AND status IN ('queued','running','waiting')`,
            [task.id,task.coordination_id,task.owner_id])).rows;
          await invalidateAgentQuestions(tx,task.id);
          for (const child of descendants) {
            await invalidateAgentQuestions(tx,child.id);
            await tx.query('UPDATE tasks SET stop_requested_at=now() WHERE id=$1',[child.id]);
            if(child.agent_state?.question)await this.activity.resolveQuestion(tx,task.owner_id,child.id,child.agent_state.question.id);
            if(child.status!=='running'){
              await tx.query(`UPDATE tasks SET status='cancelled',agent_state=(agent_state-'question')||'{"phase":"cancelled"}'::jsonb,updated=now() WHERE id=$1`,[child.id]);
              if(child.workspace_id&&child.agent_state?.runId)await this.devices.enqueueRunRelease(child.owner_id,child.workspace_id,child.id,child.agent_state.runId,tx);
              const event=(await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'state','{\"status\":\"cancelled\"}') RETURNING id",[child.id])).rows[0];
              if(child.assistant_id)await this.assistants.taskResult(tx,child,`state:${event.id}`,'cancelled');
            }
            const active=this.active.get(child.id);
            if(active && (active.epoch===undefined || active.epoch===child.execution_epoch))descendantsToAbort.push(active.controller);
          }
        }
        if(!bootstrap&&task.workspace_id&&latest?.agent_state?.runId&&['completed','blocked','failed','cancelled','interrupted'].includes(status))
          await this.devices.enqueueRunRelease(task.owner_id,task.workspace_id,task.id,latest.agent_state.runId,tx);
        await this.attempts.finish(tx,fence);
      });
      taskChanged(task.id);
      if(task.parent_task_id)taskChanged(task.parent_task_id);
      if(task.subtask_spec?.rootTaskId)taskChanged(task.subtask_spec.rootTaskId);
      // Abort only the captured executions, only after commit. A rollback must
      // leave them running; a newly resumed execution has a different controller.
      for(const child of descendantsToAbort)child.abort(new Error('任务已停止'));
      if(task.workspace_id)void this.db.withoutExecution(()=>this.devices.flushExecutionReleases()).catch(error=>console.error('执行释放待重试：',error.message));
      // The agent attempt is finished. Publishing is a host operation with its
      // own immutable revision and must not inherit the closed execution lease.
      await this.db.withoutExecution(()=>this.publishProjectOutput(task.owner_id,task.id));
      requestStorageMaintenance({path:this.config.dataDir,reason:'task-ended'});
    }
  }
  async onModuleDestroy() {
    this.closing = true;
    this.outputShutdown.abort(new Error('服务正在关闭，交付目录可重试导出'));
    clearInterval(this.timer);
    await this.pollTask;
    for (const entry of this.active.values())
      entry.controller.abort(new Error("服务正在关闭"));
    await Promise.allSettled([...this.active.values()].map((e) => e.done));
    await Promise.allSettled(this.outputExports.values());
  }
}
