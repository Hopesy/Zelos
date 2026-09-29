import {
  BadRequestException,
  ConflictException,
  Controller,
  Get,
  Post,
  Body,
  Param,
  Req,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { mkdir, readdir, lstat, copyFile, rm } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { randomUUID } from "node:crypto";
import { requireActiveWorkspace } from "./workspace-lifecycle.js";
import { requireContextIdle } from './agent-context-state.js';
import {
  SessionManager,
  type SessionEntry,
} from "@earendil-works/pi-coding-agent";
import { z } from "zod";
import { Database } from "./database.js";
import { Config } from "./config.js";
import { TasksService } from "./tasks.js";
import { ModelsService } from "./models.js";
import { modelSecrets, redactModelSecrets } from "./model-headers.js";
import { ProjectsService } from "./projects.js";
import { UsageService } from "./usage.js";
import { workspacePath } from "./workspace.js";
import { diagnostic } from "./agent-observation.js";
import type { Request } from "./auth.js";
import { WorkspacesService } from "./workspaces.js";
import { taskWorkspaceRoot } from "./workspace-catalog.js";

function message(entry: SessionEntry) {
  if (
    entry.type !== "message" ||
    (entry.message.role !== "user" && entry.message.role !== "assistant")
  )
    return null;
  const value = entry.message;
  let content =
    typeof value.content === "string"
      ? value.content
      : value.content
          .filter((c) => c.type === "text")
          .map((c) => c.text)
          .join("\n");
  if (!content.trim() || content.startsWith("[ZELOS_VERIFY]")) return null;
  if (value.role === "user") {
    const resumed = content.match(
      /^继续完成尚未完成的工作。[\s\S]*?原要求：([\s\S]*?)\n已保存步骤：/,
    );
    if (resumed) content = resumed[1]!;
    content = content
      .replace(/^用户对问题「[^]*?」的答复：\s*/, "")
      .replace(/^\[补充指令 [0-9a-f-]{36}\]\s*/, "")
      .split("\n\n已附加文件，可用 read_file 读取：")[0]!
      .split("\n\n本次消息实际附带以下视觉图片")[0]!;
  }
  if (
    value.role === "assistant" &&
    (value.content.some((c) => c.type === "toolCall") ||
      ["error", "aborted"].includes(value.stopReason))
  )
    return null;
  return {
    id: entry.id,
    parentId: entry.parentId,
    role: value.role,
    content: diagnostic(content, [], 32000).text,
    timestamp: entry.timestamp,
  };
}
@Injectable()
export class ConversationBranchesService {
  constructor(
    @Inject(Database) private db: Database,
    @Inject(Config) private config: Config,
    @Inject(TasksService) private tasks: TasksService,
    @Inject(ModelsService) private models: ModelsService,
    @Inject(ProjectsService) private projects: ProjectsService,
    @Inject(UsageService) private usage: UsageService,
    @Inject(WorkspacesService) private workspaces: WorkspacesService,
  ) {}
  private async manager(
    task: any,
    destinationId = task.id,
    sessionPath?: string,
  ) {
    const row = sessionPath
      ? { session_path: sessionPath }
      : await this.db.one("SELECT session_path FROM tasks WHERE id=$1", [
          task.id,
        ]);
    if (!row?.session_path)
      throw new BadRequestException("该对话尚无可分支的模型会话");
    const source = resolve(
      this.config.dataDir,
      "runtime",
      task.owner_id,
      task.id,
    );
    const path = await workspacePath(
      source,
      row.session_path.slice(source.length + 1),
    );
    if (resolve(row.session_path) !== path)
      throw new BadRequestException("会话路径无效");
    const runtime = resolve(
      this.config.dataDir,
      "runtime",
      task.owner_id,
      destinationId,
    );
    await mkdir(runtime, { recursive: true });
    return SessionManager.open(
      path,
      runtime,
      resolve(this.config.dataDir, "workspaces", task.owner_id, destinationId),
    );
  }
  async tree(owner: string, id: string) {
    const task = await this.tasks.get(owner, id);
    const row = await this.db.one(
      "SELECT session_path FROM tasks WHERE id=$1",
      [id],
    );
    const manager = row?.session_path ? await this.manager(task) : null;
    const secrets = modelSecrets(await this.models.resolve(task.owner_id));
    const nodes =
      manager
        ?.getEntries()
        .map(message)
        .filter(Boolean)
        .map((node) => ({
          ...node!,
          content: redactModelSecrets(node!.content, secrets),
        })) || [];
    const related = await this.db.rows(
      "SELECT t.id,t.title,t.status,e.data->>'sourceId' AS source_id FROM events e JOIN tasks t ON t.id=e.task_id WHERE e.type='branch_created' AND (e.data->>'sourceId'=$1 OR e.task_id=$1) AND t.owner_id=$2 ORDER BY t.created",
      [id, owner],
    );
    return { nodes, branches: related, readOnly: task.readOnly };
  }
  async replay(
    owner: string,
    id: string,
    messageId: string,
    value: {
      action: "edit" | "regenerate";
      prompt?: string;
      idempotencyKey: string;
    },
  ) {
    const source = await this.tasks.get(owner, id, true);
    await requireActiveWorkspace(this.db, owner, source.workspace_id);
    const messages = await this.db.rows(
      "SELECT id,role,content FROM messages WHERE task_id=$1 ORDER BY created,id",
      [id],
    );
    const index = messages.findIndex((item) => item.id === messageId);
    if (index < 0) throw new NotFoundException("消息不存在");
    if (
      messages[index]!.role !== (value.action === "edit" ? "user" : "assistant")
    )
      throw new BadRequestException("该消息不支持此操作");
    const users = messages
      .slice(0, index + 1)
      .filter((item) => item.role === "user");
    let selected = users.at(-1);
    if (!selected)
      throw new BadRequestException("未找到这条回复对应的用户消息");
    const manager = await this.manager(source);
    const secrets = modelSecrets(await this.models.resolve(owner));
    const normalize = (text: string) =>
      redactModelSecrets(diagnostic(text, [], 32000).text, secrets).trim();
    // Match ordered occurrences, not the first matching text: repeated prompts
    // must return to their own history position. Resume prompts aren't new messages.
    const entries = manager.getBranch().filter((entry) => {
      if (entry.type !== "message" || entry.message.role !== "user")
        return false;
      const content =
        typeof entry.message.content === "string"
          ? entry.message.content
          : entry.message.content
              .filter((part) => part.type === "text")
              .map((part) => part.text)
              .join("\n");
      return (
        !content.startsWith("继续完成尚未完成的工作。") && !!message(entry)
      );
    });
    const links = await this.db.rows(`SELECT data FROM events WHERE task_id=$1 AND type='message_link' ORDER BY id`, [id]);
    const inputs = await this.db.rows(`SELECT a.data, d.data->>'entryId' AS entry_id,
      EXISTS(SELECT 1 FROM events c WHERE c.task_id=$1 AND c.type='input_cancelled' AND c.data->>'key'=a.data->>'key') AS cancelled
      FROM events a LEFT JOIN events d ON d.task_id=a.task_id AND d.type='input_delivered' AND d.data->>'key'=a.data->>'key'
      WHERE a.task_id=$1 AND a.type='agent_input'`, [id]);
    const byMessage = new Map<string,string>(links.map(row => [row.data.messageId,row.data.entryId]));
    for (const row of inputs) if (row.data.messageId && row.entry_id && !row.cancelled) byMessage.set(row.data.messageId,row.entry_id);
    let target: SessionEntry | undefined;
    const linked = byMessage.get(messageId), branch = manager.getBranch();
    if (linked) {
      const native = branch.find(entry => entry.id === linked);
      if (!native || native.type !== 'message' || native.message.role !== messages[index]!.role)
        throw new BadRequestException('关联的原生会话条目尚未保存或不在当前分支中，请先继续或核对任务');
      target = value.action === 'edit' ? native : manager.getBranch(native.id).reverse().find(entry => entry.type === 'message' && entry.message.role === 'user' && !!message(entry));
      if (value.action === 'regenerate' && target) {
        const entryId = target.id;
        selected = messages.find(item => item.role === 'user' && byMessage.get(item.id) === entryId)
          || [...users].reverse().find(item => normalize(item.content) === normalize(message(target!)!.content))
          || { content: message(target)!.content };
      }
    }
    if (value.action === 'edit' && inputs.some(row => row.data.messageId === messageId && (!row.entry_id || row.cancelled)))
      throw new ConflictException('尚未投递或已撤回的要求不能从历史重跑，请在补充要求队列中处理');
    let cursor = 0;
    // Old conversations have no ID links. Keep the ordered text fallback only
    // for those records; new expanded templates never depend on text equality.
    for (const user of target ? [] : users) {
      const offset = entries
        .slice(cursor)
        .findIndex(
          (entry) =>
            normalize(message(entry)!.content) === normalize(user.content),
        );
      if (offset < 0) {
        if (user.id === selected.id)
          throw new BadRequestException(
            "这条消息尚未进入模型会话，请先完成或继续当前任务",
          );
        continue;
      }
      cursor += offset + 1;
      if (user.id === selected.id) target = entries[cursor - 1];
    }
    if (!target) throw new BadRequestException("未找到这条消息的会话位置");
    return this.fork(owner, id, {
      entryId: target.id,
      prompt: value.action === "edit" ? value.prompt! : selected.content,
      idempotencyKey: value.idempotencyKey,
    });
  }
  async fork(
    owner: string,
    id: string,
    value: { entryId: string; prompt: string; idempotencyKey: string },
  ) {
    const source = await this.tasks.get(owner, id, true);
    const branchSecrets = modelSecrets(await this.models.require(owner));
    const sourceSpace = source.workspace_id ? await this.db.one("SELECT execution_target FROM workspace_catalog WHERE id=$1", [source.workspace_id]) : null;
    const localWorkspace = sourceSpace?.execution_target === "desktop";
    if (source.project_id)
      await this.projects.get(owner, source.project_id, "write");
    const childId = randomUUID(),
      root = resolve(this.config.dataDir, "workspaces", owner, childId),
      runtime = resolve(this.config.dataDir, "runtime", owner, childId);
    let created = false;
    try {
      return await this.db.transaction(async (tx) => {
        await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
        const existing = (
          await tx.query(
            "SELECT t.* FROM tasks t JOIN events e ON e.task_id=t.id WHERE t.owner_id=$1 AND e.type='branch_created' AND e.data->>'sourceId'=$2 AND e.data->>'key'=$3",
            [owner, id, value.idempotencyKey],
          )
        ).rows[0];
        if (existing) {
          delete existing.session_path;
          return existing;
        }
        await requireActiveWorkspace(tx, owner, source.workspace_id);
        await requireContextIdle(tx,id);
        const current = (
          await tx.query(
            "SELECT status,session_path FROM tasks WHERE id=$1 FOR UPDATE",
            [id],
          )
        ).rows[0];
        if (!current || ["queued", "running"].includes(current.status))
          throw new ConflictException("请等待任务结束或先停止，再创建分支");
        // Pi preserves the exact ancestral transcript, including compaction and tool results.
        if (!current.session_path)
          throw new BadRequestException("该对话尚无可分支的模型会话");
        const manager = await this.manager(
            source,
            childId,
            current.session_path,
          ),
          entry = manager.getEntry(value.entryId),
          node = entry && message(entry);
        if (!entry || !node)
          throw new BadRequestException("请选择一条完整的用户消息或已完成回复");
        const leaf = node.role === "user" ? entry.parentId : entry.id;
        const history = leaf ? manager.getBranch(leaf) : [];
        let sessionPath: string | null = null;
        if (
          leaf &&
          history.some(
            (e) => e.type === "message" && e.message.role === "assistant",
          )
        )
          sessionPath = manager.createBranchedSession(leaf) || null;
        const sourceRoot = taskWorkspaceRoot(this.config.dataDir, source);
        let count = 0,
          bytes = 0;
        const excluded = new Set([
          "node_modules",
          ".npm-cache",
          ".git",
          ".venv",
          "__pycache__",
        ]);
        async function copy(directory: string, relative = "") {
          for (const item of await readdir(directory, {
            withFileTypes: true,
          }).catch((e: NodeJS.ErrnoException) => {
            if (e.code === "ENOENT") return [];
            throw e;
          })) {
            if (
              excluded.has(item.name) ||
              (relative === "input" && item.name === "skills")
            )
              continue;
            const name = relative ? relative + "/" + item.name : item.name,
              from = await workspacePath(sourceRoot, name),
              stat = await lstat(from);
            if (stat.isSymbolicLink()) continue;
            if (stat.isDirectory()) await copy(from, name);
            else if (stat.isFile()) {
              if (++count > 2000 || (bytes += stat.size) > 64 * 1024 * 1024)
                throw new BadRequestException(
                  "分支最多复制 2000 个文件、64 MB，请先清理较大的工作文件",
                );
              const to = await workspacePath(root, name);
              await mkdir(dirname(to), { recursive: true });
              await copyFile(from, to);
            }
          }
        }
        await mkdir(root, { recursive: true });
        if (!localWorkspace) await this.workspaces.withFrozenFiles(source, () => copy(sourceRoot));
        const task = (
          await tx.query(
            "INSERT INTO tasks(id,owner_id,project_id,title,prompt,file_ids,session_path,permission_mode,workspace_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id,owner_id,project_id,title,prompt,status,created,updated,file_ids,permission_mode,workspace_id",
            [
              childId,
              owner,
              source.project_id,
              ("分支 · " + value.prompt).slice(0, 48),
              value.prompt,
              JSON.stringify(source.file_ids || []),
              sessionPath,
              source.permission_mode,
              localWorkspace ? source.workspace_id : null,
            ],
          )
        ).rows[0];
        await this.usage.reserve(tx, owner, childId);
        let order = 0;
        for (const item of history.map(message).filter(Boolean))
          await tx.query(
            "INSERT INTO messages(id,task_id,role,content,created) VALUES($1,$2,$3,$4,now()+$5*interval '1 millisecond')",
            [
              randomUUID(),
              childId,
              item!.role,
              redactModelSecrets(item!.content, branchSecrets),
              order++,
            ],
          );
        await tx.query(
          "INSERT INTO messages(id,task_id,role,content,created) VALUES($1,$2,'user',$3,now()+$4*interval '1 millisecond')",
          [randomUUID(), childId, value.prompt, order],
        );
        await tx.query(
          "INSERT INTO events(task_id,type,data) VALUES($1,'branch_created',$2),($1,'state',$3)",
          [
            childId,
            JSON.stringify({
              sourceId: id,
              entryId: entry.id,
              key: value.idempotencyKey,
              copiedFiles: count,
              notice:
                localWorkspace ? "继续使用同一个本机目录，不复制或回滚文件和外部操作。" : "复制当前工作文件，不回滚历史文件或外部操作；依赖需重新安装。",
            }),
            JSON.stringify({ status: "queued" }),
          ],
        );
        created = true;
        return task;
      });
    } finally {
      if (!created) {
        await rm(root, { recursive: true, force: true });
        await rm(runtime, { recursive: true, force: true });
      }
    }
  }
}
@Controller("api/tasks/:id/conversation")
export class ConversationBranchesController {
  constructor(
    @Inject(ConversationBranchesService)
    private service: ConversationBranchesService,
  ) {}
  @Get() tree(@Req() req: Request, @Param("id") id: string) {
    if (!z.uuid().safeParse(id).success)
      throw new BadRequestException("任务标识无效");
    return this.service.tree(req.user.id, id);
  }
  @Post("fork") fork(
    @Req() req: Request,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const value = z
      .object({
        entryId: z.string().min(1).max(80),
        prompt: z.string().trim().min(1).max(32000),
        idempotencyKey: z.uuid(),
      })
      .safeParse(body);
    if (!value.success || !z.uuid().safeParse(id).success)
      throw new BadRequestException("分支参数无效");
    return this.service.fork(req.user.id, id, value.data);
  }
  @Post("messages/:messageId/replay") replay(
    @Req() req: Request,
    @Param("id") id: string,
    @Param("messageId") messageId: string,
    @Body() body: unknown,
  ) {
    const value = z
      .discriminatedUnion("action", [
        z.object({
          action: z.literal("edit"),
          prompt: z.string().trim().min(1).max(32000),
          idempotencyKey: z.uuid(),
        }),
        z.object({ action: z.literal("regenerate"), idempotencyKey: z.uuid() }),
      ])
      .safeParse(body);
    if (
      !value.success ||
      !z.uuid().safeParse(id).success ||
      !z.uuid().safeParse(messageId).success
    )
      throw new BadRequestException("消息操作参数无效");
    return this.service.replay(req.user.id, id, messageId, value.data);
  }
}
