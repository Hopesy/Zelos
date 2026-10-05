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
import { Database } from "./database.js";
import { Config } from "./config.js";
import { AgentService } from "./agent.js";
import { ModelsService } from "./models.js";
import { ProjectsService } from "./projects.js";
import { FilesService, fileColumns } from "./files.js";
import { UsageService } from "./usage.js";
import { ActivityService } from "./activity.js";
import { WorkspacesService } from "./workspaces.js";
import { WorkspaceCatalog } from "./workspace-catalog.js";
import { ensureDefaultWorkspace, requireActiveWorkspace } from "./workspace-lifecycle.js";
import type { PermissionMode } from "./tool-permissions.js";
import { inputStateSql, pendingInputSql } from "./agent-input-state.js";
import { persistedInputs } from "./agent-inputs.js";
import { contextBusySql, requireContextIdle } from './agent-context-state.js';
import { resolveScene, type SceneSelection } from './task-scenes.js';

const columns =
  "id,owner_id,project_id,workspace_id,permission_mode,schedule_id,source,title,prompt,status,output,error,model,created,updated,file_ids,agent_state,scene_context,archived_at";
@Injectable()
export class TasksService implements OnApplicationBootstrap, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private active = new Map<
    string,
    { controller: AbortController; done: Promise<void> }
  >();
  private pollTask?: Promise<void>;
  private closing = false;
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
  ) {}
  async onApplicationBootstrap() {
    const interrupted = await this.db.rows(
      "UPDATE tasks SET status='interrupted',error='服务重启导致任务中断，可从已有会话继续',updated=now() WHERE status='running' RETURNING id",
    );
    for (const task of interrupted)
      await this.event(task.id, "state", { status: "interrupted" });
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
        WHERE ${resourceAccess("tasks", "$1")} ORDER BY tasks.created DESC LIMIT 500`,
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
          `SELECT ${fileColumns} FROM files WHERE task_id=$1 ORDER BY created,version`,
        [id],
      ),
    ]);
    // Task access was checked above, including shared project conversations.
    const workspace = task.workspace_id ? await this.catalog.get(task.owner_id, task.workspace_id) : null;
    return { ...task, messages, events, files, workspace };
  }
  async create(
    owner: string,
    value: {
      prompt: string;
      model?: string;
      projectId?: string;
      fileIds?: string[];
      idempotencyKey?: string;
      scheduleId?: string;
      workspaceId?: string;
      permissionMode?: PermissionMode;
      scene?: SceneSelection;
    },
    allowUnconfigured = false,
    coalesceScheduled = false,
  ) {
    let sceneContext;
    try { sceneContext = resolveScene(value.scene); }
    catch (error) { throw new BadRequestException((error as Error).message); }
    const model = allowUnconfigured
      ? (await this.models.resolve(owner)).model
      : (await this.models.require(owner, value.model)).model;
    const selectedWorkspace = value.workspaceId ? await this.catalog.get(owner, value.workspaceId) : null;
    if (value.projectId)
      await this.projects.get(owner, value.projectId, "write");
    for (const id of value.fileIds || []) await this.files.get(owner, id);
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
      if (existing) return existing;
      if (selectedWorkspace?.execution_target === "desktop" && !selectedWorkspace.device_id)
        throw new BadRequestException("本机目录授权已撤销，请重新授权或选择其他工作空间");
      if (selectedWorkspace?.execution_target === "desktop" && !selectedWorkspace.online)
        throw new BadRequestException("本地执行环境未就绪，请在桌面版中检查本地文件夹后再开始任务");
      const workspaceId = value.workspaceId || (await ensureDefaultWorkspace(tx, owner)).id;
      await requireActiveWorkspace(tx, owner, workspaceId);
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
          `INSERT INTO tasks(id,owner_id,project_id,schedule_id,title,prompt,idempotency_key,file_ids,source,workspace_id,permission_mode,scene_context,model) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT(owner_id,idempotency_key) DO NOTHING RETURNING ${columns}`,
          [
            randomUUID(),
            owner,
            value.projectId || null,
            value.scheduleId || null,
            value.prompt.slice(0, 48),
            value.prompt,
            value.idempotencyKey || null,
            JSON.stringify(value.fileIds || []),
            value.scheduleId ? "schedule" : "manual",
            workspaceId,
            value.permissionMode || "default",
            sceneContext ? JSON.stringify(sceneContext) : null,
            model,
          ],
        )
      ).rows[0];
      if (!task)
        return (
          await tx.query(
            `SELECT ${columns} FROM tasks WHERE owner_id=$1 AND idempotency_key=$2`,
            [owner, value.idempotencyKey],
          )
        ).rows[0];
      await tx.query(
        "INSERT INTO messages(id,task_id,role,content) VALUES($1,$2,$3,$4)",
        [randomUUID(), task.id, "user", value.prompt],
      );
      await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,$2,$3)", [
        task.id,
        "state",
        JSON.stringify({ status: "queued" }),
      ]);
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
  ) {
    const previous = await this.get(owner, id, true);
    const selected = await this.models.require(owner, model || previous.model);
    if (previous.project_id)
      await this.projects.get(owner, previous.project_id, "write");
    for (const fileId of fileIds) await this.files.get(owner, fileId);
    return this.db.transaction(async (tx) => {
      await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
      await requireActiveWorkspace(tx, owner, previous.workspace_id);
      await requireContextIdle(tx, id);
      const task = (
        await tx.query(
          `UPDATE tasks SET prompt=$3,status='queued',output='',error=NULL,file_ids=$4,permission_mode=COALESCE($5,permission_mode),agent_state='{}',model=$6,updated=now() WHERE id=$1 AND owner_id=$2 AND status NOT IN ('queued','running') RETURNING ${columns}`,
          [id, owner, prompt, JSON.stringify(fileIds), permissionMode || null, selected.model],
        )
      ).rows[0];
      if (!task)
        throw new ConflictException("任务正在运行，请等待完成或先停止");
      await tx.query("DELETE FROM task_tool_permissions WHERE task_id=$1 AND digest NOT LIKE 'always:%'", [id]);
      await tx.query(
        "INSERT INTO messages(id,task_id,role,content) VALUES($1,$2,$3,$4)",
        [randomUUID(), id, "user", prompt],
      );
      await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,$2,$3)", [
        id,
        "state",
        JSON.stringify({ status: "queued" }),
      ]);
      return task;
    });
  }
  async resume(owner: string, id: string, key: string) {
    const current = await this.get(owner, id, true);
    await this.models.require(owner, current.model);
    if (current.project_id)
      await this.projects.get(owner, current.project_id, "write");
    return this.db.transaction(async (tx) => {
      await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
      await requireActiveWorkspace(tx, owner, current.workspace_id);
      await requireContextIdle(tx, id);
      const duplicate = await tx.query(
        "SELECT id FROM events WHERE task_id=$1 AND type='resume' AND data->>'key'=$2",
        [id, key],
      );
      if (duplicate.rows.length)
        return (
          await tx.query(`SELECT ${columns} FROM tasks WHERE id=$1`, [id])
        ).rows[0];
      const task = (
        await tx.query(
          `UPDATE tasks SET status='queued',error=NULL,output='',agent_state=agent_state || '{"resume":true}'::jsonb,updated=now() WHERE id=$1 AND status IN ('failed','cancelled','interrupted','blocked') RETURNING ${columns}`,
          [id],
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
      return task;
    });
  }
  async answer(owner: string, id: string, questionId: string, answer: string) {
    const current = await this.get(owner, id, true);
    await this.models.require(owner, current.model);
    if (current.project_id)
      await this.projects.get(owner, current.project_id, "write");
    return this.db.transaction(async (tx) => {
      await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
      await requireActiveWorkspace(tx, owner, current.workspace_id);
      await requireContextIdle(tx, id);
      if (
        (
          await tx.query(
            "SELECT id FROM events WHERE task_id=$1 AND type='question_answer' AND data->>'questionId'=$2",
            [id, questionId],
          )
        ).rows.length
      )
        return (
          await tx.query(`SELECT ${columns} FROM tasks WHERE id=$1`, [id])
        ).rows[0];
      const prompt = `用户对问题「${current.agent_state?.question?.title || ""}」的答复：\n${answer}`;
      const task = (
        await tx.query(
          `UPDATE tasks SET prompt=$3,status='queued',output='',error=NULL,agent_state=(agent_state-'question') || '{"resume":true}'::jsonb,updated=now() WHERE id=$1 AND status='waiting' AND agent_state->'question'->>'id'=$2 RETURNING ${columns}`,
          [id, questionId, prompt],
        )
      ).rows[0];
      if (!task)
        throw new ConflictException("问题已回答或任务状态已变化，请刷新后重试");
      const question = current.agent_state?.question;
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
      if (question?.kind !== "permission") await tx.query(
        "INSERT INTO messages(id,task_id,role,content) VALUES($1,$2,'user',$3)",
        [randomUUID(), id, answer],
      );
      await tx.query(
        "INSERT INTO events(task_id,type,data) VALUES($1,'question_answer',$2),($1,'state',$3)",
        [
          id,
          JSON.stringify({ questionId, answer }),
          JSON.stringify({ status: "queued" }),
        ],
      );
      return task;
    });
  }
  async steer(
    owner: string,
    id: string,
    prompt: string,
    mode: "steer" | "followUp",
    key: string,
  ) {
    const current = await this.get(owner, id, true);
    if (current.project_id)
      await this.projects.get(owner, current.project_id, "write");
    await this.db.transaction(async (tx) => {
      await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
      const existing = await tx.query(
        "SELECT id,data FROM events WHERE task_id=$1 AND type='agent_input' AND data->>'key'=$2",
        [id, key],
      );
      if (existing.rows.length) {
        if (existing.rows[0].data.prompt !== prompt || existing.rows[0].data.mode !== mode) throw new ConflictException("相同提交标识已用于另一条指令，请使用新的提交标识");
        return { ok: true };
      }
      const running = (await tx.query("SELECT status FROM tasks WHERE id=$1", [id])).rows[0];
      if (!this.active.has(id) || running?.status !== "running")
        throw new ConflictException("任务未运行，请刷新后发送追问");
      const queued = (
        await tx.query(
          `SELECT count(*) AS n FROM (${pendingInputSql}) pending`,
          [id],
        )
      ).rows[0];
      if (Number(queued.n) >= 5)
        throw new ConflictException(
          "最多等待 5 条补充指令，请等待处理后再发送",
        );
      const messageId = randomUUID();
      await tx.query(
        "INSERT INTO messages(id,task_id,role,content) VALUES($1,$2,'user',$3)",
        [messageId, id, prompt],
      );
      await tx.query(
        "INSERT INTO events(task_id,type,data) VALUES($1,'agent_input',$2)",
        [id, JSON.stringify({ key, prompt, mode, messageId, version: 1 })],
      );
      return { ok: true };
    });
    // A failed commit never reaches Pi. Once committed, keep the instruction
    // recoverable even if the model settles or the process exits before enqueue.
    const dispatched = await this.agent.dispatchInputs(id).catch(() => false);
    return { ok: true, pending: !dispatched };
  }
  async cancel(owner: string, id: string) {
    await this.get(owner, id, true);
    const cancelled = await this.db.one(
      "UPDATE tasks SET status='cancelled',agent_state=(agent_state-'question') || '{\"phase\":\"cancelled\"}'::jsonb,updated=now() WHERE id=$1 AND owner_id=$2 AND status IN ('queued','waiting') RETURNING id",
      [id, owner],
    );
    if (cancelled) await this.event(id, "state", { status: "cancelled" });
    this.active.get(id)?.controller.abort(new Error("任务已停止"));
    return this.get(owner, id);
  }
  async inputs(owner: string, id: string) {
    const task = await this.get(owner, id);
    const rows = await this.db.rows(`SELECT * FROM (${inputStateSql}) inputs
      ORDER BY (NOT delivered AND NOT cancelled) DESC,
      CASE WHEN NOT delivered AND NOT cancelled THEN accepted_id END ASC, id DESC LIMIT 30`, [id]);
    return { readOnly: task.readOnly, items: rows.map(row => ({ ...row.data, version: row.data.version || 1, status: row.cancelled ? "cancelled" : row.delivered ? "delivered" : "pending" })) };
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
      if ((row.data.version || 1) !== version) throw new ConflictException("指令已被修改，请刷新后重试");
      const updated = { ...row.data, ...value, version: version + 1 };
      await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,$2,$3)", [id, value ? "input_updated" : "input_cancelled", JSON.stringify(updated)]);
      if (value && row.data.messageId) await tx.query("UPDATE messages SET content=$3 WHERE id=$1 AND task_id=$2 AND role='user'", [row.data.messageId, id, value.prompt]);
      return { ok: true };
    }));
  }
  async update(owner: string, id: string, value: { title?: string; archived?: boolean }) {
    // Archiving only organizes the owner's list. Execution and saved context
    // remain intact, and restoring a task does not create another conversation.
    const task = await this.db.one(
      `UPDATE tasks SET title=COALESCE($3,title),
       archived_at=CASE WHEN $4::boolean IS NULL THEN archived_at
         WHEN $4 THEN COALESCE(archived_at,now()) ELSE NULL END,
       updated=now() WHERE id=$1 AND owner_id=$2 RETURNING ${columns}`,
      [id, owner, value.title ?? null, value.archived ?? null],
    );
    if (!task) throw new NotFoundException('任务不存在');
    return { ...task, readOnly: false };
  }
  async remove(owner: string, id: string) {
    const task = await this.get(owner, id, true);
    if (["queued", "running"].includes(task.status))
      throw new BadRequestException("请先停止任务再删除");
    if (
      await this.db.one(
        "SELECT id FROM integration_jobs WHERE task_id=$1 AND status IN ('queued','running') LIMIT 1",
        [id],
      )
    )
      throw new BadRequestException("请先停止对话中的后台作业再删除任务");
    await this.db.transaction(async tx => {
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [owner]);
      await requireContextIdle(tx,id);
      const current = (await tx.query('SELECT status FROM tasks WHERE id=$1 AND owner_id=$2 FOR UPDATE', [id,owner])).rows[0];
      if (!current || ['queued','running'].includes(current.status)) throw new ConflictException('任务状态已变化，请先停止任务再删除');
      if (!task.workspace_id) await this.workspaces.stopTask(task);
      const removed = await tx.query("DELETE FROM tasks WHERE id=$1 AND owner_id=$2 AND status NOT IN ('queued','running') RETURNING id", [id,owner]);
      if (!removed.rows.length) throw new ConflictException('任务状态已变化，请先停止任务再删除');
    });
    return { ok: true };
  }
  async event(id: string, type: string, data: any) {
    return this.db.one(
      "INSERT INTO events(task_id,type,data) VALUES($1,$2,$3) RETURNING id,type,data,created",
      [id, type, JSON.stringify(data)],
    );
  }
  async events(owner: string, id: string, after: number) {
    await this.get(owner, id);
    return this.db.rows(
      "SELECT id,type,created,CASE WHEN type='tool_receipt' THEN data-'result' ELSE data END AS data FROM events WHERE task_id=$1 AND id>$2 ORDER BY id LIMIT 500",
      [id, after],
    );
  }
  tick() {
    if (this.pollTask || this.closing)
      return this.pollTask || Promise.resolve();
    this.pollTask = this.poll().finally(() => {
      this.pollTask = undefined;
    });
    return this.pollTask;
  }
  private async poll() {
    while (this.active.size < this.config.concurrency && !this.closing) {
      const task = await this.db.one(
        `UPDATE tasks SET status='running',updated=now() WHERE id=(SELECT q.id FROM tasks q WHERE q.status='queued' AND NOT (${contextBusySql}) AND (q.workspace_id IS NULL OR NOT EXISTS(SELECT 1 FROM tasks active WHERE active.workspace_id=q.workspace_id AND active.status='running')) ORDER BY q.created LIMIT 1) AND status='queued' RETURNING *`,
      );
      if (!task) break;
      const controller = new AbortController();
      const done = this.execute(task, controller)
        .catch((error) => console.error("Task persistence:", error.message))
        .finally(() => this.active.delete(task.id));
      this.active.set(task.id, { controller, done });
    }
  }
  private async execute(task: any, controller: AbortController) {
    const timeout = setTimeout(
      () =>
        controller.abort(new Error("任务超过执行时限，请缩小任务范围后重试")),
      this.config.timeout,
    );
    let output = "",
      status = "completed",
      failure: string | null = null;
    try {
      await this.event(task.id, "state", { status: "running" });
      const result = await this.agent.run(
        task,
        controller.signal,
        async (type, data) => {
          if (type === "usage")
            await this.usage.record(task.owner_id, task.id, data);
          if (type === "delta") {
            output += data.text;
            if (output.length > 2 * 1024 * 1024)
              throw new Error("回答超过长度限制");
            await this.db.query(
              "UPDATE tasks SET output=$2,updated=now() WHERE id=$1",
              [task.id, output],
            );
          }
          if (type === "response_reset") {
            output = "";
            await this.db.query("UPDATE tasks SET output='',updated=now() WHERE id=$1", [task.id]);
          }
          if (type === "assistant") {
            const messageId = data.messageId || randomUUID();
            await this.db.transaction(async tx => {
              await tx.query("INSERT INTO messages(id,task_id,role,content) VALUES($1,$2,$3,$4)", [messageId, task.id, "assistant", data.text]);
              await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,$2,$3)", [task.id, type, JSON.stringify({ ...data, messageId })]);
            });
            return;
          }
          await this.event(task.id, type, data);
        },
      );
      if (result.outcome === "blocked") {
        status = "blocked";
        failure = result.summary || "任务仍有未完成事项";
      }
      if (result.outcome === "waiting") status = "waiting";
    } catch (error) {
      status = controller.signal.aborted ? "cancelled" : "failed";
      failure = String(
        controller.signal.aborted
          ? controller.signal.reason?.message || "任务已停止"
          : (error as Error).message || "任务执行失败",
      ).slice(0, 1200);
    } finally {
      clearTimeout(timeout);
      await this.db.transaction(async (tx) => {
        // Share the input acceptance lock so a late committed input either gets
        // a new run or is rejected before acceptance. It cannot silently vanish.
        await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [task.owner_id]);
        if (["completed", "blocked"].includes(status)) {
          const pending = await tx.query(`SELECT id FROM (${pendingInputSql}) pending LIMIT 1`, [task.id]);
          if (pending.rows.length) {
            status = "queued";
            failure = null;
            await tx.query("UPDATE tasks SET agent_state=agent_state || '{\"resume\":true}'::jsonb WHERE id=$1", [task.id]);
          }
        }
        await tx.query(
          "UPDATE tasks SET status=$2,error=$3,updated=now() WHERE id=$1",
          [task.id, status, failure],
        );
        const event = await tx.query(
          "INSERT INTO events(task_id,type,data) VALUES($1,$2,$3) RETURNING id",
          [task.id, "state", JSON.stringify({ status, error: failure })],
        );
        await this.activity.notify(tx, {
          owner: task.owner_id,
          key: `task:${task.id}:${event.rows[0].id}`,
          title: task.title,
          status,
          taskId: task.id,
        });
      });
    }
  }
  async onModuleDestroy() {
    this.closing = true;
    clearInterval(this.timer);
    await this.pollTask;
    for (const entry of this.active.values())
      entry.controller.abort(new Error("服务正在关闭"));
    await Promise.allSettled([...this.active.values()].map((e) => e.done));
  }
}
