import { isReviewArtifact } from './workspace-internals.js';
import { hookEvaluation } from './pi-code-hooks.js';
import {agentToolAllowed} from './workspace-agent-definitions.js';
import { createHash, randomUUID } from "node:crypto";
import { lstat } from "./guarded-fs.mjs";
import { Type } from "typebox";
import {
  defineTool,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import type { Database } from "./database.js";
import type { AgentPolicy } from "./agent-policy.js";
import type { ContextBreakdown } from './context-breakdown.js';
import type { RecoveryState } from './agent-recovery.js';
import { permissionTools, permissionDigest, permissionScope, type PermissionMode } from "./tool-permissions.js";
import {browserReadActions} from './browser-tools.js';
import { isReadOnlyTool, ToolScheduler } from './tool-scheduler.js';
import type { ResourceChoice } from './resource-request.js';
import { projectCompletionProblem } from './project-delivery.js';
import { projectState } from './project-selection.js';
import { Check } from 'typebox/value';
import { configuredPermission, emptyExecutionSettings, executionContext, executionSettingsVersion, hasExecutionSettings, toolNames, type ExecutionSettings, type HookEvent } from './workspace-execution-settings.js';
import type { HookResult } from './workspace-hooks.js';

type Step = {
  id: string;
  title: string;
  status: "pending" | "running" | "completed";
  evidence?: string;
};
export type ExecutionState = {
  runId: string;
  permissionModeSource?:'default'|'session';
  startedAt: number;
  phase: string;
  policy: AgentPolicy;
  turns: number;
  tools: number;
  tokens: number;
  retryCount: number;
  compactions: number;
  recovery?: RecoveryState;
  toolRecovery?: import('./agent-tool-recovery.js').ToolRecoveryState;
  projectRecovery?: import('./project-recovery.js').ProjectRecoveryState;
  steps: Step[];
  outcome?: "completed" | "blocked" | "waiting";
  question?: { id: string; title: string; options: string[]; kind?: "permission" | "extension"; tool?: string; digest?: string; scope?: string; callId?: string;
    input?: 'select' | 'confirm' | 'text' | 'editor'; placeholder?: string; prefill?: string; expiresAt?: number };
  summary?: string;
  checks?: { label: string; passed: boolean; evidence: string; scope?: 'project_output' }[];
  verifiedFiles?: { id: string; name: string; size: number }[];
  context?: {
    tokens: number | null;
    contextWindow: number;
    percent: number | null;
    estimatedTokens?: number;
    estimated?: boolean;
    breakdown?: ContextBreakdown;
  };
  resume?: boolean;
  resumeInput?:boolean;
  extensionCommand?: string;
  resourceChoices?: ResourceChoice[];
  goal?: string;
  request?: string;
  responseStopReason?: string;
  responseIncomplete?: boolean;
  observationFailure?: {code:'invalid_observation';message:string};
  observationOptions?: {maxOutputTokens:number;thinkingLevel:string};
  contextRecoveryFailed?: boolean;
  termination?: { kind: 'tool'; name: string; callId: string };
  inputHandled?: boolean;
  verificationNeeded?: boolean;
  completionReview?: { attempt: number; status: 'requested' | 'exhausted' };
  delegationRuns?: string[];
  coordinationWait?: boolean;
  waitingDelegation?: string;
};

export class ToolExecutionUncertainError extends Error {
  readonly code = "EXECUTION_UNCERTAIN";
}
const text = (value: unknown) => ({
  content: [
    {
      type: "text" as const,
      text: typeof value === "string" ? value : JSON.stringify(value),
    },
  ],
  details: {},
});
const mutations = new Set([
  "delegate_tasks",
  "spawn_agents", "register_project_sources", "verify_project_delivery", "send_agent_message", "ack_agent_message",
  "mcp_call",
  "write_file",
  "write", "edit", "bash", "powershell", "publish_file",
  "create_document",
  "create_spreadsheet",
  "create_presentation",
  "create_pdf",
  "ocr_file",
  "convert_document",
  "run_code",
  "browse_url",
  "create_media",
  "suggest_memory",
  "workspace_exec",
  "install_dependencies",
  "import_repository",
  "start_preview",
  "stop_preview",
]);

/** Host-side persistence and checks. Pi retains ownership of its agent loop and transcript. */
export class AgentExecution {
  readonly toolIdentities=new Map<string,string>();
  readonly toolOperations=new Map<string,string>();
  readonly state: ExecutionState;
  permissionContext?: (name:string,args:any)=>{args:any;description?:string};
  workspaceSettings:ExecutionSettings=emptyExecutionSettings();
  workspaceCwd='.';
  workspacePolicyArgs?:(name:string,args:any)=>any;
  workspaceHooks?: (event:HookEvent,input:any,id:string,signal?:AbortSignal)=>Promise<HookResult>;
  drainWorkspaceHooks?:()=>Promise<void>;
  assertAuthorized?: () => Promise<void>;
  private saving = Promise.resolve();
  private halted = "";
  private scheduler = new ToolScheduler();
  constructor(
    private db: Database,
    private task: {
      id: string;
      kind?: string;
      owner_id: string;
      permission_mode?: PermissionMode;
      prompt?: string;
      agent_state?: Partial<ExecutionState>;
    },
    policy: AgentPolicy,
    private emit: (type: string, data: unknown) => Promise<void>,
    private abort: () => void,
    private verifyFile?: (file: any) => Promise<number>,
    private waitForPermission?: (questionId: string, signal: AbortSignal | undefined, publish: () => Promise<void>) => Promise<void>,
  ) {
    const previous = task.agent_state;
    this.state = {
      runId: randomUUID(),
      permissionModeSource:previous?.permissionModeSource,
      startedAt: Date.now(),
      phase: "preparing",
      policy,
      turns: 0,
      tools: 0,
      tokens: 0,
      retryCount: 0,
      compactions: 0,
      projectRecovery: previous?.resume && previous.projectRecovery ? { ...previous.projectRecovery, status: 'running', retryAt: undefined } : undefined,
      steps: previous?.resume ? previous.steps || [] : [],
      goal: previous?.resume && previous.goal ? previous.goal : task.prompt,
      request: task.prompt,
      extensionCommand: previous?.extensionCommand,
      resourceChoices: previous?.resourceChoices,
      verificationNeeded: previous?.resume ? previous.verificationNeeded ?? Boolean(previous.tools) : false,
      delegationRuns: previous?.resume ? previous.delegationRuns : undefined,
    };
  }
  save() {
    const snapshot = JSON.stringify(this.state);
    const operation = this.saving.then(async () => {
      await this.db.query("UPDATE tasks SET agent_state=$2 WHERE id=$1", [
        this.task.id,
        snapshot,
      ]);
      await this.emit("execution", JSON.parse(snapshot));
    });
    // Let later terminal-state writes run, but never resume side effects after a
    // persistence failure. Return the rejecting operation to the current caller.
    this.saving = operation.catch(() => {
      this.halt("任务状态保存失败，执行已停止；请核对已有成果后继续");
    });
    return operation;
  }
  private halt(reason: string) {
    this.halted ||= reason;
    this.state.phase = "halted";
    this.state.summary = this.halted;
    this.state.outcome = undefined;
    this.state.checks = undefined;
    this.state.verifiedFiles = undefined;
    this.abort();
  }
  invalidateVerification() {
    this.state.coordinationWait = undefined;
    this.state.waitingDelegation = undefined;
    this.state.inputHandled = undefined;
    this.state.termination = undefined;
    this.state.outcome = undefined;
    this.state.summary = undefined;
    this.state.checks = undefined;
    this.state.verifiedFiles = undefined;
  }
  stop(reason: string): never {
    this.halt(reason);
    throw Error(reason);
  }
  get failure() {
    return this.halted;
  }
  get needsVerification() { return Boolean(this.state.verificationNeeded || this.task.kind !== 'assistant_main' && this.state.steps.some(step => step.status !== "completed")); }
  /** Re-enter the existing Pi session only for an omitted or invalidated verdict.
   * Active children settle through coordination; uncertain effects require the
   * existing receipt-resolution flow, never an automatic operation replay. */
  async requestCompletionReview(signal?: AbortSignal): Promise<string | undefined> {
    signal?.throwIfAborted();
    if (this.halted || this.state.outcome || !this.needsVerification || this.state.termination || this.state.inputHandled ||
      this.state.responseIncomplete || this.state.contextRecoveryFailed || this.task.permission_mode === 'plan' || this.state.completionReview?.status === 'exhausted') return;
    if ((await this.coordinatingChildren()).some(child => ['queued','running','waiting'].includes(child.status))) return;
    if ((await this.unresolvedReceipts()).length) return;
    await this.assertAuthorized?.();
    signal?.throwIfAborted();
    const previous=this.state.completionReview?.attempt || 0;
    const review={attempt:Math.min(previous+1,2),status:previous>=2?'exhausted' as const:'requested' as const};
    this.state.completionReview=review;
    if(review.status==='requested')this.state.phase='verifying';
    await this.save();
    await this.emit('completion_review',{runId:this.state.runId,...review,source:'pi:agent_before_settle'});
    if(review.status==='requested')return '本轮操作或计划仍待最终核验。沿用已有成功操作和已发布成果，先核对最新文件、子任务状态及回执；在最后一次命令或协作消息处理后调用 finish_task，再回复结果。有实际缺项时使用 blocked 并说明证据。';
  }
  private unresolvedReceipts() {
    return this.db.rows("SELECT data FROM (SELECT DISTINCT ON(data->>'key') data FROM events WHERE task_id=$1 AND type='tool_receipt' ORDER BY data->>'key',id DESC) latest WHERE data->>'status'='started' LIMIT 1", [this.task.id]);
  }
  async waitForCoordination(summary: string, delegation?: string) {
    this.invalidateVerification();
    this.state.outcome='waiting';
    this.state.coordinationWait=true;
    this.state.waitingDelegation=delegation;
    this.state.phase='coordinating';
    this.state.summary=summary;
    await this.save();
  }
  async coordinatingChildren() {
    return this.db.rows(`SELECT c.id,c.status FROM tasks c JOIN tasks p ON p.id=c.parent_task_id AND p.coordination_id=c.coordination_id
      WHERE p.id=$1 AND c.subtask_spec->>'background'='true' AND c.status<>'completed'
      AND NOT EXISTS(SELECT 1 FROM tasks r WHERE r.coordination_id=c.coordination_id AND r.subtask_spec->>'retryOf'=c.id)`,[this.task.id]);
  }
  async requestExtensionInput(question: Omit<NonNullable<ExecutionState['question']>, 'id' | 'kind'>, signal: AbortSignal) {
    signal.throwIfAborted();
    if (!this.waitForPermission) throw Error('当前运行环境不支持插件交互');
    if (this.state.question) throw Error('请先处理当前待回答的问题');
    const pending = { ...question, id: randomUUID(), kind: 'extension' as const };
    this.state.question = pending;
    this.state.outcome = 'waiting'; this.state.phase = 'waiting'; this.state.summary = '等待插件交互';
    await this.waitForPermission(pending.id, signal, async () => { await this.save(); await this.emit('question', pending); });
    signal.throwIfAborted();
    const decision = await this.db.one("SELECT data FROM events WHERE task_id=$1 AND type='question_answer' AND data->>'questionId'=$2 ORDER BY id DESC LIMIT 1", [this.task.id, pending.id]);
    if (typeof decision?.data.answer !== 'string') return this.stop('插件答复尚未保存，请稍后继续');
    this.state.question = undefined; this.invalidateVerification(); this.state.phase = 'running'; await this.save();
    return decision.data.answer as string;
  }
  async dismissExtensionInput() {
    if (this.state.question?.kind !== 'extension') return;
    const questionId = this.state.question.id;
    this.state.question = undefined; this.invalidateVerification(); this.state.phase = 'running';
    await this.save(); await this.emit('question_dismissed', { questionId });
  }
  turn() {
    this.state.turns++;
    this.state.phase = "running";
  }
  usage(tokens: number) {
    this.state.tokens += Math.max(0, tokens || 0);
  }
  controls() {
    return [
      defineTool({
        name: "ask_user",
        label: "等待用户补充",
        description:
          "仅在缺少必要信息而无法继续时提问。提出一个清楚的问题，可提供 2–4 个互斥选项。调用后本轮暂停，等待用户选择或填写答复，不要猜测答案。",
        parameters: Type.Object({
          title: Type.String({ minLength: 1, maxLength: 1200 }),
          options: Type.Optional(
            Type.Array(Type.String({ minLength: 1, maxLength: 200 }), {
              minItems: 2,
              maxItems: 4,
            }),
          ),
        }),
        execute: async (_id, args) => {
          this.state.question = {
            id: randomUUID(),
            title: args.title,
            options: args.options || [],
          };
          this.state.outcome = "waiting";
          this.state.phase = "waiting";
          this.state.summary = "等待补充信息";
          await this.save();
          await this.emit("question", this.state.question);
          return text({
            waiting: true,
            question: this.state.question,
            notice: "已暂停，等待用户答复后继续。",
          });
        },
      }),
      defineTool({
        name: "update_plan",
        label: "更新执行计划",
        description:
          "为复杂任务记录 1–12 个可核验步骤，执行中提交完整步骤列表。步骤 ID 必须唯一，同时最多一个步骤为 running，其他未完成步骤用 pending；completed 步骤必须填写实际证据。不要把计划当作完成结果。",
        parameters: Type.Object({
          steps: Type.Array(
            Type.Object({
              id: Type.String({ minLength: 1, maxLength: 50 }),
              title: Type.String({ minLength: 1, maxLength: 200 }),
              status: Type.Union([
                Type.Literal("pending"),
                Type.Literal("running"),
                Type.Literal("completed"),
              ]),
              evidence: Type.Optional(Type.String({ maxLength: 1000 })),
            }),
            { minItems: 1, maxItems: 12 },
          ),
        }),
        execute: async (_id, args) => {
          if (new Set(args.steps.map((s) => s.id)).size !== args.steps.length)
            throw Error("步骤 ID 不能重复");
          if (args.steps.filter((s) => s.status === "running").length > 1)
            throw Error("同时只能有一个正在执行的步骤");
          if (
            args.steps.some(
              (s) => s.status === "completed" && !s.evidence?.trim(),
            )
          )
            throw Error("完成步骤需要实际证据");
          this.state.steps = args.steps;
          this.invalidateVerification();
          await this.save();
          return text({ steps: this.state.steps });
        },
      }),
      defineTool({
        name: "finish_task",
        label: "核验任务结果",
        description:
          this.task.kind === 'assistant_main'
            ? "核验云端助手本轮已经完成的安排或结果查询，随后直接向用户回复并结束本轮。后台执行与后续汇报步骤可以保持待办；本轮完成不表示后台任务完成。仅核对已经发生的操作，提供真实证据；派发后不要轮询等待，后台事件会自动唤醒后续回合。"
            : "修改文件、执行命令或完成多步计划后调用；普通问答和只读查询无需调用。报告实际检查及证据；文件会由服务端检查存在性和大小，未完成计划、失败检查或未结束媒体作业不能标记完成。无法继续时使用 blocked 并说明缺少的信息。",
        parameters: Type.Object({
          outcome: Type.Union([
            Type.Literal("completed"),
            Type.Literal("blocked"),
          ]),
          summary: Type.String({ minLength: 1, maxLength: 2000 }),
          checks: Type.Array(
            Type.Object({
              label: Type.String({ minLength: 1, maxLength: 200 }),
              scope: Type.Optional(Type.Literal('project_output',{description:'仅用于宿主标准交付目录发布检查'})),
              passed: Type.Boolean(),
              evidence: Type.String({ minLength: 1, maxLength: 1000 }),
            }),
            { minItems: 1, maxItems: 12 },
          ),
        }),
        execute: async (_id, args) => {
          // A new verification attempt supersedes the old verdict even when
          // validation fails before a replacement verdict can be saved.
          this.state.verificationNeeded = true;
          this.invalidateVerification();
          if (args.outcome === "completed") {
            const projectProblem=await projectCompletionProblem(this.db,this.task.id);
            if(projectProblem)throw Error(projectProblem);
            const unfinishedChildren=await this.unfinishedSubtasks();
            if(unfinishedChildren.length)throw Error('本次委派的子任务尚未全部完成，请核对子任务结果；不能将失败、中断或停止的子任务标记为完成');
            const uncertain = await this.unresolvedReceipts();
            if (uncertain.length)
              throw Error("仍有结果不确定的工具回执，请先核对已有成果；回执未确认前只能报告 blocked");
            const reviews = await this.db.rows(
              "SELECT DISTINCT ON(data->>'source') data FROM events WHERE task_id=$1 AND type='artifact_review' ORDER BY data->>'source',id DESC",
              [this.task.id],
            );
            if (reviews.some((r) => r.data.passed === false))
              throw Error(
                "实际渲染检查发现溢出或脚本异常，请修复并重新检查，或报告 blocked",
              );
            if (this.task.kind !== 'assistant_main' && this.state.steps.some((s) => s.status !== "completed"))
              throw Error("计划还有未完成步骤，请继续执行或报告 blocked");
            if (args.checks.some((c) => !c.passed))
              throw Error("仍有检查未通过，请修复或报告 blocked");
            const jobs = await this.db.rows(
              "SELECT id,status FROM integration_jobs WHERE task_id=$1 AND status IN ('queued','running','failed','interrupted')",
              [this.task.id],
            );
            if (jobs.length)
              throw Error(
                "后台作业尚未成功完成，请用 get_media_job 核对，或报告 blocked 并说明作业状态",
              );
          }
          const files = await this.db.rows(
            "SELECT * FROM files WHERE task_id=$1 AND kind='artifact' ORDER BY created DESC,version DESC",
            [this.task.id],
          );
          const verified: { id: string; name: string; size: number }[] = [];
          const localVersions = new Set<string>();
          for (const file of files) {
            if (isReviewArtifact(file.relative_path || file.path || "")) continue;
            if (file.device_id && localVersions.has(file.artifact_key)) continue;
            if (file.device_id) localVersions.add(file.artifact_key);
            try {
              if (this.verifyFile) {
                const size = await this.verifyFile(file);
                verified.push({ id: file.id, name: file.name, size });
                continue;
              }
              const stat = await lstat(file.path);
              if (
                !stat.isFile() ||
                stat.isSymbolicLink() ||
                stat.size !== Number(file.size)
              )
                throw Error("invalid");
              verified.push({ id: file.id, name: file.name, size: stat.size });
            } catch {
              if (args.outcome === "completed")
                throw Error(`成果文件校验失败：${file.name}`);
            }
          }
          this.state.outcome = args.outcome;
          if (args.outcome === "completed") this.state.verificationNeeded = false;
          this.state.summary = args.summary;
          this.state.checks = args.checks;
          this.state.verifiedFiles = verified;
          this.state.phase = "verified";
          await this.save();
          const delivered = [...new Map(files.filter(file => new Date(file.created).getTime() >= this.state.startedAt && verified.some(v => v.id === file.id)).reverse().map(file => [file.artifact_key || file.id, file])).values()].slice(0, 20);
          if (delivered.length) await this.emit("artifact_present", { fileIds: delivered.map(file => file.id), runId: this.state.runId });
          const project=(await this.db.one('SELECT project_sources,parent_task_id FROM tasks WHERE id=$1',[this.task.id]));
          const delivery=project?.project_sources&&!project.parent_task_id?await projectState(this.db,this.task.owner_id,this.task.id,{limit:100}):undefined;
          return text({ ...args, verifiedFiles: verified, ...(delivery?{projectDelivery:delivery}:{} ) });
        },
      }),
    ];
  }
  wrap(tool: ToolDefinition, parallelReads = true, effectful = mutations.has(tool.name), fileLock = true,hostIdentity=false): ToolDefinition {
    // SDK-sequential plugin tools may orchestrate executeTool() calls. Keep
    // their approvals/receipts here, but let each nested host tool take the file
    // lock; holding it in the parent would deadlock the child read/write.
    const readOnly = parallelReads && isReadOnlyTool(tool.name);
    return {
      ...tool,
      executionMode: !fileLock ? (tool.executionMode || 'sequential') : readOnly ? "parallel" : "sequential",
      execute: (id, args, signal, update, ctx) => (fileLock ? (run:()=>Promise<any>)=>this.scheduler.run(readOnly,run,signal) : (run:()=>Promise<any>)=>run())(async () => {
        await this.assertAuthorized?.();
        signal?.throwIfAborted();
        if(tool.name!=='run_workspace_hook'&&!agentToolAllowed((this.task as any).subtask_spec?.agentDefinition,tool.name))throw Error('当前 Agent 定义不允许此工具，请通过主任务调整工作分配');
        if (this.task.permission_mode === 'plan' && !(tool.name==='browser'&&browserReadActions.has((args as any)?.action)) && !isReadOnlyTool(tool.name) && !['ask_user', 'update_plan', 'finish_task', 'present_files', 'delegate_tasks','spawn_agents','register_project_sources','wait_for_agents','send_agent_message','ack_agent_message','start_background_task','steer_background_task','stop_background_task','record_work_observation','cancel_followup'].includes(tool.name))
          throw Error('当前为只读计划模式，仅允许读取、检索和分析。请先向用户说明方案，由用户退出计划模式后再修改文件、运行命令或调用外部服务。');
        if (this.state.outcome === "waiting")
          return text(this.state.coordinationWait ? "已保存协作问题，等待主任务消息后继续。" : "已保存待回答的问题，暂停执行直到用户答复。");
        if (this.halted) throw Error(this.halted);
        this.state.tools++;
        let digest = createHash("sha256")
          .update(JSON.stringify(args))
          .digest("hex");
        const assistant=ctx?.sessionManager?.getBranch().findLast(entry=>entry.type==='message'&&entry.message.role==='assistant');
        const scope=tool.name==='run_workspace_hook'?'workspace-hooks':assistant?.id||this.state.runId;
        const rawId=id.startsWith(scope+':')?id.slice(scope.length+1):id;
        const operationId=`${scope}:${rawId}`;
        const publicId=assistant?.type==='message'&&(assistant.message as any).zelosPresentation?.messageId?`${(assistant.message as any).zelosPresentation.messageId}:${rawId}`:id;
        const policyArgs=()=>this.workspacePolicyArgs?.(tool.name,args)||args;
        const hookInput=()=>({tool_name:toolNames(tool.name,policyArgs()).at(-1)||tool.name,zelos_tool_name:tool.name,tool_input:policyArgs(),tool_use_id:publicId});
        const hooks=tool.name==='run_workspace_hook'||hookEvaluation.getStore()?undefined:this.workspaceHooks;
        const before=await hooks?.('PreToolUse',hookInput(),operationId,signal);
        if(before?.stop)this.halt(before.reason||'Hook 请求停止');
        if(before?.decision==='deny')throw Error(before.reason||'PreToolUse hook 阻止了操作');
        if(before?.updatedInput){
          if(!Check(tool.parameters,before.updatedInput))throw Error('PreToolUse 修改后的参数不符合工具 schema');
          args=before.updatedInput as any;
          digest=createHash('sha256').update(JSON.stringify(args)).digest('hex');
        }
        const configured=configuredPermission(this.workspaceSettings,tool.name,policyArgs(),this.workspaceCwd);
        if(this.task.permission_mode==='plan'&&tool.name==='browser'&&!browserReadActions.has((args as any)?.action))throw Error('计划模式仅提供浏览器观察操作');
        if(configured==='deny')throw Error('工作空间 permissions.deny 禁止此操作，不能通过其他调用绕过');
        this.toolIdentities.set(operationId,publicId);
        this.toolOperations.set(publicId,operationId);
        const key = `${tool.name}:${operationId}`;
        const permissionContext=this.permissionContext?.(tool.name,args);
        const permissionArgs=hasExecutionSettings(this.workspaceSettings)?{...(permissionContext?.args||args),policyVersion:executionSettingsVersion(this.workspaceSettings)}:permissionContext?.args||args;
        const intentDigest = permissionDigest(permissionArgs);
        const permissionLabel = permissionTools[tool.name] || (configured==='ask'||before?.decision==='ask'?tool.label||tool.name:undefined);
        if (permissionLabel) {
          const digest = permissionDigest(permissionArgs);
          const scope = permissionScope(tool.name, permissionArgs);
          const forceAsk=configured==='ask'||before?.decision==='ask';
          let decision = await this.db.one("SELECT allowed,digest FROM task_tool_permissions WHERE task_id=$1 AND name=$2 AND digest IN ($3,$4) ORDER BY (digest=$3) DESC LIMIT 1", [this.task.id, tool.name, digest, scope]);
          if (decision?.allowed === false) throw Error("用户拒绝了这次操作，请调整方案，不要重试或绕过许可。");
          if(forceAsk&&decision?.digest===scope)decision=null;
          let permitted=configured==='allow'||before?.decision==='allow'||this.task.permission_mode==='full';
          if(forceAsk)permitted=false;
          if(!decision&&!permitted){
            const requested=await hooks?.('PermissionRequest',hookInput(),operationId,signal);
            if(requested?.decision==='deny')throw Error(requested.reason||'PermissionRequest hook 拒绝了操作');
            if(requested?.decision==='allow'&&!forceAsk)permitted=true;
          }
          if (!decision && !permitted) {
            if(this.task.agent_state?.permissionModeSource==='default'&&this.workspaceSettings.permissions.defaultMode==='dontAsk')throw Error('permissions.defaultMode=dontAsk：此操作没有 allow 规则，已拒绝');
            const previousState={outcome:this.state.outcome,phase:this.state.phase,summary:this.state.summary};
            this.state.question = { id: randomUUID(), kind: "permission", tool: tool.name, digest, scope, callId: publicId, title: "需要你的允许：" + permissionLabel+(permissionContext?.description?'\n'+permissionContext.description:'')+(before?.updatedInput?'\nHook 调整后的实际参数：'+JSON.stringify(args):''), options: ["允许本次操作", "总是允许", "拒绝本次操作"] };
            this.state.outcome = "waiting";
            this.state.phase = "waiting";
            this.state.summary = "等待操作许可";
            const publish = async () => {
              await this.save();
              await this.emit("question", this.state.question);
            };
            if (!this.waitForPermission) {
              await publish();
              return text({ waiting: true, notice: "尚未执行，已请求用户确认。收到明确答复前暂停。" });
            }
            await this.waitForPermission(this.state.question.id, signal, publish);
            signal?.throwIfAborted();
            await this.assertAuthorized?.();
            const accepted = await this.db.one("SELECT allowed FROM task_tool_permissions WHERE task_id=$1 AND name=$2 AND digest IN ($3,$4) ORDER BY (digest=$3) DESC LIMIT 1", [this.task.id, tool.name, digest, scope]);
            if (!accepted) return this.stop("授权决定尚未保存，操作未执行，请稍后继续");
            this.state.question = undefined;
            if(tool.name==='run_workspace_hook'||hookEvaluation.getStore())Object.assign(this.state,previousState);
            else{this.invalidateVerification();this.state.phase = "running";}
            await this.save();
            signal?.throwIfAborted();
            if (!accepted.allowed) throw Error("用户拒绝了这次操作，请调整方案，不要重试或绕过许可。");
          }
        }
        if (tool.name === "create_media") {
          const same = await this.db.one(
            "SELECT data FROM events WHERE task_id=$1 AND type='tool_receipt' AND data->>'name'='create_media' AND data->>'digest'=$2 ORDER BY id DESC LIMIT 1",
            [this.task.id, digest],
          );
          if (same?.data.status === "completed") return same.data.result;
          if (same)
            throw Error(
              "相同媒体请求已有执行记录，请查询现有作业或通过作业卡片处理，不能自动重新提交",
            );
        }
        let previous = effectful
          ? await this.db.one(
              "SELECT data FROM events WHERE task_id=$1 AND type='tool_receipt' AND data->>'key'=$2 ORDER BY id DESC LIMIT 1",
              [this.task.id, key],
            )
          : null;
        // Calls outside a native assistant entry may still carry legacy host
        // IDs (for example a manually reconciled pre-migration operation).
        if(effectful&&!assistant&&!previous)previous=await this.db.one("SELECT data FROM events WHERE task_id=$1 AND type='tool_receipt' AND data->>'key'=$2 AND NOT(data ? 'entryId') ORDER BY id DESC LIMIT 1",[this.task.id,`${tool.name}:${id}`]);
        if (previous?.data.intentDigest ? previous.data.intentDigest !== intentDigest : previous?.data.digest && previous.data.digest !== digest)
          return this.stop("工具调用标识与参数冲突，已停止执行");
        // Pi 1.x can return an error result instead of throwing (e.g. a nonzero
        // shell exit). Its recorded result is still final for this call ID.
        if (previous?.data.status === "completed" ||
          (previous?.data.status === "failed" && previous.data.result))
          return previous.data.result;
        if (previous?.data.status === "resolved") {
          const resolution = previous.data.resolution;
          if (resolution?.outcome === "not_applied") throw Error("用户已核对旧调用未生效；旧调用 ID 不能复用。如任务仍需要此操作，请创建新调用，原有操作许可仍需遵守。");
          return text({ source: "用户人工核对记录", applied: true, complete: resolution?.outcome !== 'partially_applied', evidence: resolution?.note,
            notice: resolution?.outcome === 'partially_applied' ? '已确认部分生效，本次未重放原调用。先检查现有结果，仅为剩余工作创建明确的新操作。' : '这次调用未重新执行。先读取实际成果再核验，已完成的操作保持原结果。' });
        }
        if (previous?.data.status === "started")
          return this.stop(
            "该工具上次执行结果不确定，请先检查已有成果，不能自动重复提交",
          );
        if (effectful) {
          const alias = tool.name === 'write' ? 'write_file' : tool.name === 'write_file' ? 'write' : tool.name;
          const unresolved = await this.db.one("SELECT data FROM (SELECT DISTINCT ON(data->>'key') data FROM events WHERE task_id=$1 AND type='tool_receipt' AND data->>'name' IN ($2,$5) ORDER BY data->>'key',id DESC) latest WHERE data->>'status'='started' AND (data->>'intentDigest'=$3 OR data->>'digest'=$4) LIMIT 1", [this.task.id, tool.name, intentDigest, digest, alias]);
          if (unresolved?.data.status === "started") return this.stop("相同操作仍有未确认回执，不能更换调用 ID 重复执行；请在操作核对中处理已有记录");
          if(this.task.agent_state?.resume&&!this.task.agent_state?.resumeInput){
            const resolved=await this.db.one("SELECT data FROM (SELECT DISTINCT ON(data->>'key') data,id FROM events WHERE task_id=$1 AND type='tool_receipt' AND data->>'name' IN ($2,$5) ORDER BY data->>'key',id DESC) latest WHERE data->>'status'='resolved' AND data->'resolution'->>'outcome' IN ('applied','partially_applied') AND (data->>'intentDigest'=$3 OR data->>'digest'=$4) ORDER BY id DESC LIMIT 1",[this.task.id,tool.name,intentDigest,digest,alias]);
            if(resolved)return text({source:'用户人工核对记录',applied:true,complete:resolved.data.resolution.outcome!=='partially_applied',evidence:resolved.data.resolution.note,
              notice:resolved.data.resolution.outcome==='partially_applied'?'已确认部分生效，本次未重放原调用。先检查现有结果，仅为剩余工作创建明确的新操作。':'恢复本轮时保留已人工确认完成的操作，请读取已有成果。'});
          }
        }
        const receipt = {
          key,
          callId:operationId,providerCallId:id,entryId:assistant?.id,
          name: tool.name,
          digest,
          intentDigest,
          runId: this.state.runId,
        };
        if (effectful&&tool.name!=='run_workspace_hook') this.state.verificationNeeded = true;
        if(['delegate_tasks','spawn_agents'].includes(tool.name))this.state.delegationRuns=[...new Set([...(this.state.delegationRuns||[]),this.state.runId])];
        if (
          !hookEvaluation.getStore()&&!["finish_task", "get_media_job", "get_task_state", "update_plan", "present_files", "run_workspace_hook"].includes(tool.name)
        )
          this.invalidateVerification();
        await this.save();
        if (effectful) {
          try { await this.emit("tool_receipt", { ...receipt, status: "started" }); }
          catch { return this.stop("工具调用登记失败，尚未执行该操作；请稍后继续"); }
        }
        let result;
        try {
          if(['finish_task','verify_project_delivery'].includes(tool.name))await this.drainWorkspaceHooks?.();
          result = await executionContext.run({settings:this.workspaceSettings,version:executionSettingsVersion(this.workspaceSettings),authorized:true},()=>tool.execute(hostIdentity?operationId:id, args, signal, update, ctx));
        } catch (e) {
          if (["render_artifact", "inspect_preview"].includes(tool.name))
            await this.emit("artifact_review", {
              runId: this.state.runId,
              source:
                tool.name === "inspect_preview"
                  ? "workspace-preview"
                  : (args as { path?: string }).path,
              passed: false,
              error: "渲染检查未成功，请修复后重新检查",
            });
          if (effectful) {
            const uncertain = (e as { code?: string })?.code === "EXECUTION_UNCERTAIN";
            try {
              await this.emit("tool_receipt", { ...receipt, status: uncertain ? "started" : "failed" });
            } catch {
              const reason = "工具结果回执保存失败，执行状态待核对；不能自动重复操作";
              this.halt(reason);
              throw new ToolExecutionUncertainError(reason);
            }
            if (uncertain) this.halt("工具执行结果尚未确认，请先核对执行记录和已有成果");
          }
          if((e as any)?.code!=='EXECUTION_UNCERTAIN'&&!signal?.aborted)await hooks?.('PostToolUseFailure',{...hookInput(),error:(e as Error).message},operationId,signal);
          throw e;
        }
        if(!result.isError&&['read','view_image'].includes(tool.name)&&result.content?.some(part=>part.type==='image')){
          const source=(result.details as any)?.visualSource;
          if(source&&/^[a-f0-9]{64}$/.test(source.sha256))await this.emit('visual_observation',{...source,runId:this.state.runId,callId:id,tool:tool.name});
        }
        if (effectful) {
          try {
            await this.emit("tool_receipt", { ...receipt, status: result.isError ? "failed" : "completed", result });
          } catch {
            // The durable started receipt remains authoritative. A successful
            // effect must never become a retryable failed receipt.
            const reason = "工具已执行，但完成回执保存失败；请核对已有成果，不能重复执行";
            this.halt(reason);
            throw new ToolExecutionUncertainError(reason);
          }
        }
        if (result.terminate && !result.isError) {
          this.state.termination = { kind: 'tool', name: tool.name, callId: id };
          await this.save();
        }
        const after=await hooks?.(result.isError?'PostToolUseFailure':'PostToolUse',{...hookInput(),...(result.isError?{error:JSON.stringify(result)}:{tool_response:result})},operationId,signal);
        const context=[...(before?.context||[]),...(after?.context||[])];
        if(context.length)result={...result,content:[...result.content,{type:'text',text:'工作空间 Hook 上下文：\n'+context.join('\n')}]};
        if(after?.stop)this.halt(after.reason||'Hook 请求停止');
        return result;
      }),
    };
  }
  /** Only the trusted native orchestrator skips the outer file-operation lock.
   * Every child still runs through wrap(), with its own approval and receipt. */
  orchestrate(tool: ToolDefinition): ToolDefinition {
    return { ...tool, executionMode: 'sequential', execute: async (id, args, signal, update, ctx) => {
      await this.assertAuthorized?.();
      signal?.throwIfAborted();
      if (this.halted) throw Error(this.halted);
      if(configuredPermission(this.workspaceSettings,tool.name,args,this.workspaceCwd)==='deny')throw Error('工作空间 permissions.deny 禁止此编排工具');
      if (this.state.outcome === 'waiting') return text('请先处理当前待回答的问题。');
      this.state.tools++; this.invalidateVerification(); await this.save();
      const controller = new AbortController(), pending = new Set<Promise<unknown>>();
      const combined = AbortSignal.any([controller.signal, ...(signal ? [signal] : [])]);
      const context = new Proxy({} as typeof ctx, { get(_target, key) {
        if (key !== 'executeTool') return Reflect.get(ctx, key);
        return (name: string, input: unknown, options?: Parameters<typeof ctx.executeTool>[2]) => {
          const operation = ctx.executeTool(name, input, { ...options,
            signal: AbortSignal.any([combined, ...(options?.signal ? [options.signal] : [])]),
          });
          pending.add(operation);
          void operation.then(() => pending.delete(operation), () => pending.delete(operation));
          return operation;
        };
      } });
      try { return await tool.execute(id, args, combined, update, context); }
      finally {
        // The sandbox cancels unawaited calls when it ends, but does not await
        // their host cleanup. Never release a session or settle before receipts.
        controller.abort(); await Promise.allSettled([...pending]);
        const question = this.state.question;
        if (!signal?.aborted && question?.kind === 'permission' && question.callId?.startsWith(id + '/')) {
          this.state.question = undefined; this.invalidateVerification(); this.state.phase = 'running';
          await this.save(); await this.emit('question_dismissed', { questionId: question.id });
        }
      }
    } };
  }
  private unfinishedSubtasks() {
    return this.db.rows(`SELECT child.id FROM tasks child WHERE child.parent_task_id=$1 AND child.status<>'completed'
      AND NOT EXISTS(SELECT 1 FROM tasks r WHERE r.coordination_id=child.coordination_id AND r.subtask_spec->>'retryOf'=child.id)
      AND (child.subtask_spec->>'background'='true' AND child.coordination_id=(SELECT coordination_id FROM tasks WHERE id=$1) OR EXISTS(SELECT 1 FROM events e WHERE e.task_id=$1 AND e.type='tool_receipt' AND e.data->>'runId'=ANY($2::text[])
        AND (e.data->>'callId'=child.parent_tool_call_id OR e.data->>'key'='delegate_tasks:'||child.parent_tool_call_id))) LIMIT 1`,[this.task.id,this.state.delegationRuns||[]]);
  }
  async finish(hasAnswer: boolean) {
    hasAnswer ||= !!this.state.inputHandled;
    if (this.halted) throw Error(this.halted);
    const coordinating = await this.coordinatingChildren();
    if (!this.state.question && !this.state.responseIncomplete && !this.state.contextRecoveryFailed && coordinating.some(child=>['queued','running','waiting'].includes(child.status))) {
      await this.waitForCoordination('子任务正在执行或等待信息，收到问题或结果后继续协调');
    }
    if (this.state.outcome !== "waiting") {
      if((await this.unfinishedSubtasks()).length){this.invalidateVerification();this.state.outcome='blocked';this.state.summary='仍有子任务未完成，请核对子任务结果后继续';}
      const unresolved = await this.unresolvedReceipts();
      if (unresolved.length) {
        this.invalidateVerification();
        this.state.outcome = "blocked";
        this.state.summary = "仍有操作结果需要核对，请检查已有成果并在操作核对中记录结论";
      }
    }
    if (this.state.responseIncomplete && this.state.outcome !== "waiting") {
      this.invalidateVerification();
      this.state.outcome = "blocked";
      this.state.summary = "模型本次输出已达到容量上限，内容和执行记录已保留，可继续任务。";
    }
    if (this.state.contextRecoveryFailed && this.state.outcome !== "waiting") {
      this.invalidateVerification();
      this.state.outcome = "blocked";
      this.state.summary = "上下文整理未完成，原始会话和待处理消息已保留，可重试整理后继续。";
    }
    if (!this.state.outcome) {
      if (this.task.permission_mode === 'plan' && hasAnswer) {
        this.state.outcome = 'completed'; this.state.summary = '已完成只读分析，方案尚未执行';
      } else if ((this.needsVerification || !hasAnswer) && !this.state.termination || this.task.kind !== 'assistant_main' && this.state.steps.some(step => step.status !== 'completed')) {
        this.state.outcome = "blocked";
        this.state.summary =
          "执行已结束，但尚未通过成果核验；请补充要求或继续检查。";
      } else {
        this.state.outcome = "completed";
        // The coordinator settles a response, not the background work. Pending
        // plan steps remain pending and later events must still be consumable.
        this.state.summary = this.task.kind === 'assistant_main' ? '已完成本轮答复，等待后续消息或后台事件' : "已完成答复";
      }
    }
    if(this.state.outcome==='completed'){
      const projectProblem=await projectCompletionProblem(this.db,this.task.id);
      if(projectProblem){this.state.outcome='blocked';this.state.summary=projectProblem;}
    }
    this.state.phase = this.state.outcome==='waiting'&&this.state.coordinationWait ? 'coordinating' : this.state.outcome;
    await this.save();
    return this.state;
  }
}
