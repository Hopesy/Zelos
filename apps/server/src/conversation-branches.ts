import { storage } from './storage.js';
import { copyTaskModelBinding } from './model-profiles.js';
import { copyTaskResourceBinding } from './service-resources.js';
import {
  BadRequestException,
  ConflictException,
  Controller,
  Get,
  Post,
  Body,
  Param,
  Req,
  Query,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { mkdir, readdir, lstat, copyFile, rm, open, rename, unlink } from "./guarded-fs.mjs";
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
import { workspacePath } from "./workspace.js";
import { diagnostic } from "./agent-observation.js";
import type { Request } from "./auth.js";
import { WorkspacesService } from "./workspaces.js";
import { taskWorkspaceRoot } from "./workspace-catalog.js";
import { conversationSnapshot, conversationTree, treeEntryContent } from './conversation-tree.js';
import { contextHash } from './agent-context-native.js';
import {navigationPresentation} from './conversation-presentation.js';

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
      .split("\n\n本机附加文件：")[0]!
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
    content: diagnostic(content, [], Number.MAX_SAFE_INTEGER).text,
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
    @Inject(WorkspacesService) private workspaces: WorkspacesService,
  ) {}
  private async snapshot(task: any) {
    const row = await this.db.one('SELECT session_path FROM tasks WHERE id=$1', [task.id]);
    return conversationSnapshot(this.config.dataDir, { ...task, ...row });
  }
  async nativeTree(owner: string, id: string, query: { offset?: number; version?: string; q?: string; scope?: 'all' | 'current' | 'labels' }) {
    const task = await this.tasks.get(owner, id), snapshot = await this.snapshot(task);
    if (query.version && query.version !== snapshot?.version) throw new ConflictException('会话历史已变化，请刷新后继续浏览');
    const secrets = modelSecrets(await this.models.resolveTask(task.owner_id,id));
    const all = snapshot ? conversationTree(snapshot.manager, secrets).map(node => ({ ...node, canFork: !!message(snapshot.manager.getEntry(node.id)!) })) : [];
    const needle = (query.q || '').toLocaleLowerCase();
    const filtered = all.filter(node => (query.scope !== 'current' || node.active) && (query.scope !== 'labels' || node.label)
      && (!needle || [node.title, node.content, node.label || ''].some(value => value.toLocaleLowerCase().includes(needle))
        || treeEntryContent(snapshot!.manager.getEntry(node.id)!, secrets, Number.MAX_SAFE_INTEGER).text.toLocaleLowerCase().includes(needle)));
    const offset = query.offset || 0, nodes = filtered.slice(offset, offset + 120);
    const branches = await this.db.rows("SELECT t.id,t.title,t.status,e.data->>'sourceId' AS source_id FROM events e JOIN tasks t ON t.id=e.task_id WHERE e.type='branch_created' AND (e.data->>'sourceId'=$1 OR e.task_id=$1) AND t.owner_id=$2 ORDER BY t.created", [id, task.owner_id]);
    return { nodes, branches, version: snapshot?.version || null, leafId: snapshot?.manager.getLeafId() || null, total: filtered.length, totalEntries: all.length,
      nextOffset: offset + nodes.length < filtered.length ? offset + nodes.length : null, readOnly: task.readOnly };
  }
  async nativeEntry(owner: string, id: string, entryId: string) {
    const task = await this.tasks.get(owner, id), snapshot = await this.snapshot(task), entry = snapshot?.manager.getEntry(entryId);
    if (!snapshot || !entry) throw new NotFoundException('会话节点不存在');
    const secrets = modelSecrets(await this.models.resolveTask(task.owner_id,id)), fork = message(entry);
    return { id: entry.id, version: snapshot.version, content: treeEntryContent(entry, secrets),
      label: snapshot.manager.getLabel(entry.id) ? diagnostic(snapshot.manager.getLabel(entry.id), secrets, 240).text : '',
      fork: fork ? { role: fork.role, content: redactModelSecrets(fork.content, secrets) } : null };
  }
  async label(owner: string, id: string, value: { entryId: string; label: string; version: string; idempotencyKey: string }) {
    const task = await this.tasks.get(owner, id, true), secrets = modelSecrets(await this.models.resolveTask(owner,id));
    if (task.project_id) await this.projects.get(owner, task.project_id, 'write');
    const requestHash = contextHash(JSON.stringify([id, value.entryId, value.label, value.version]));
    return this.db.transaction(async tx => {
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [owner]);
      const duplicate = (await tx.query("SELECT data FROM events WHERE task_id=$1 AND type='conversation_label' AND data->>'key'=$2 ORDER BY id DESC LIMIT 1", [id, value.idempotencyKey])).rows[0];
      if (duplicate) {
        if (duplicate.data.requestHash !== requestHash) throw new ConflictException('请求标识已用于其他标签修改，请刷新');
        return { ...duplicate.data, duplicate: true };
      }
      await requireContextIdle(tx, id);
      const row = (await tx.query('SELECT * FROM tasks WHERE id=$1 FOR UPDATE', [id])).rows[0];
      if (!row || ['queued', 'running', 'waiting'].includes(row.status)) throw new ConflictException('请等待本轮结束或先停止，再修改节点标签');
      await requireActiveWorkspace(tx, owner, row.workspace_id);
      const snapshot = await conversationSnapshot(this.config.dataDir, row);
      // The native file is authoritative. A process can stop after atomic file
      // installation and before the audit transaction commits. Reconcile that
      // receipt on retry instead of appending another label or losing success.
      const receipt = snapshot?.manager.getEntries().find(entry => entry.type === 'custom' && entry.customType === 'zelos:conversation-label' && (entry.data as any)?.taskId === id && (entry.data as any)?.key === value.idempotencyKey);
      if (receipt?.type === 'custom') {
        const data = receipt.data as { requestHash: string; result: Record<string, unknown> };
        if (data.requestHash !== requestHash) throw new ConflictException('请求标识已用于其他标签修改，请刷新');
        const result = { ...data.result, requestHash };
        await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'conversation_label',$2)", [id, JSON.stringify(result)]);
        await tx.query('UPDATE tasks SET updated=now() WHERE id=$1', [id]);
        return { ...result, duplicate: true };
      }
      if (!snapshot || snapshot.version !== value.version) throw new ConflictException('会话历史已变化，请刷新后再修改标签');
      if (!snapshot.manager.getEntry(value.entryId)) throw new NotFoundException('会话节点不存在');
      const label = redactModelSecrets(value.label, secrets), labelId = snapshot.manager.appendLabelChange(value.entryId, label || undefined);
      const appended = snapshot.manager.getEntry(labelId)!;
      const result = { entryId: value.entryId, label, key: value.idempotencyKey, sourceVersion: value.version, requestHash };
      const receiptId = snapshot.manager.appendCustomEntry('zelos:conversation-label', { taskId: id, key: value.idempotencyKey, requestHash, result });
      const stage = await workspacePath(snapshot.directory, `label-${value.idempotencyKey}.jsonl.tmp`);
      try {
        // The owner lock excludes another installer. An uninstalled stage from
        // a previous process is safe to replace; never load it as a session.
        await unlink(stage).catch(error => { if (error.code !== 'ENOENT') throw error; });
        await snapshot.copyTo(stage);
        const handle = await open(stage, 'a', 0o600);
        try { await handle.writeFile('\n' + [appended, snapshot.manager.getEntry(receiptId)].map(entry => JSON.stringify(entry)).join('\n') + '\n'); await handle.sync(); } finally { await handle.close(); }
        if ((await conversationSnapshot(this.config.dataDir, row))?.version !== value.version) throw new ConflictException('会话在保存标签时发生变化，请刷新');
        await rename(stage, snapshot.path);
        await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'conversation_label',$2)", [id, JSON.stringify(result)]);
        await tx.query('UPDATE tasks SET updated=now() WHERE id=$1', [id]);
        return result;
      } finally { await unlink(stage).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
    });
  }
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
    const source = storage.session(this.config.dataDir, {...task,session_path:row.session_path});
    const path = await workspacePath(
      source,
      row.session_path.slice(source.length + 1),
    );
    if (resolve(row.session_path) !== path)
      throw new BadRequestException("会话路径无效");
    const runtime = storage.session(this.config.dataDir, {...task,id:destinationId});
    await mkdir(runtime, { recursive: true });
    return SessionManager.open(
      path,
      runtime,
      taskWorkspaceRoot(this.config.dataDir, { ...task, id: destinationId }),
    );
  }
  async tree(owner: string, id: string) {
    const task = await this.tasks.get(owner, id);
    const row = await this.db.one(
      "SELECT session_path FROM tasks WHERE id=$1",
      [id],
    );
    const manager = row?.session_path ? await this.manager(task) : null;
    const secrets = modelSecrets(await this.models.resolveTask(task.owner_id,id));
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
    const secrets = modelSecrets(await this.models.resolveTask(owner,id));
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
    const selectedModel = await this.models.require(owner, source.model, source.thinking_level,source.model_provider,id);
    const branchSecrets = modelSecrets(selectedModel);
    const sharedWorkspace = Boolean(source.workspace_id);
    if (source.project_id)
      await this.projects.get(owner, source.project_id, "write");
    const childId = randomUUID(),
      root = storage.workspace(this.config.dataDir, owner, childId),
      runtime = storage.session(this.config.dataDir, {owner_id:owner,id:childId});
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
            "SELECT status,session_path,thinking_level FROM tasks WHERE id=$1 FOR UPDATE",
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
        // Replaying a user input must use that input's files, not the task's
        // latest follow-up. Native entry IDs also identify queued image messages.
        const attachmentRows = (await tx.query(`SELECT data FROM events WHERE task_id=$1
          AND type IN ('message_attachments','agent_input','input_updated') ORDER BY id`, [id])).rows;
        const links = (await tx.query("SELECT type,data FROM events WHERE task_id=$1 AND type IN ('message_link','input_delivered') ORDER BY id", [id])).rows;
        const attachmentsByEntry = new Map<string, any>();
        for (const row of attachmentRows) {
          const link = [...links].reverse().find(link => link.type === 'message_link'
            ? link.data.messageId === row.data.messageId : row.data.key && link.data.key === row.data.key);
          if (link) attachmentsByEntry.set(link.data.entryId, row.data);
        }
        const selectedAttachments = node.role === 'user' ? attachmentsByEntry.get(entry.id) : undefined;
        const selectedFileIds = node.role === 'user' ? selectedAttachments?.fileIds ?? selectedAttachments?.files?.map((file:any)=>file.id) ?? source.file_ids ?? [] : [];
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
        // Named/default workspaces remain attached to the branch. Only legacy
        // task-owned directories need a copy to preserve their existing files.
        if (!sharedWorkspace) {
          await mkdir(root, { recursive: true });
          await this.workspaces.withFrozenFiles(source, () => copy(sourceRoot));
        }
        const task = (
          await tx.query(
            "INSERT INTO tasks(id,owner_id,project_id,title,prompt,file_ids,session_path,permission_mode,workspace_id,model,thinking_level,model_provider,model_catalog,scene_context) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,(SELECT model_catalog FROM tasks WHERE id=$13),(SELECT scene_context FROM tasks WHERE id=$13)) RETURNING id,owner_id,project_id,title,prompt,status,created,updated,file_ids,permission_mode,workspace_id,model,model_provider,thinking_level,scene_context",
            [
              childId,
              owner,
              source.project_id,
              ("分支 · " + value.prompt).slice(0, 48),
              value.prompt,
              JSON.stringify(selectedFileIds),
              sessionPath,
              source.permission_mode,
              source.workspace_id || null,
              selectedModel.model,
              current.thinking_level,
              source.model_provider||null,id,
            ],
          )
        ).rows[0];
        await copyTaskModelBinding(tx,owner,id,childId);
        await copyTaskResourceBinding(tx,owner,id,childId);
        let order = 0;
        const sourceEvents=(await tx.query('SELECT id,type,data,created FROM events WHERE task_id=$1 ORDER BY id',[id])).rows;
        const remap=new Map<string,string>();
        for (const historical of history) {
          const item = message(historical);
          if (!item) continue;
          const messageId = randomUUID();
          const originalLink=sourceEvents.find(event=>event.type==='message_link'&&event.data.entryId===historical.id)?.data;
          if(originalLink?.messageId)remap.set(originalLink.messageId,messageId);
          await tx.query(
            "INSERT INTO messages(id,task_id,role,content,created) VALUES($1,$2,$3,$4,now()+$5*interval '1 millisecond')",
            [
              messageId,
              childId,
              item.role,
              redactModelSecrets(item.content, branchSecrets),
              order++,
            ],
          );
          await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'message_link',$2)",
            [childId, JSON.stringify({ messageId, entryId: historical.id, role: item.role,runId:originalLink?.runId })]);
          const attachments = attachmentsByEntry.get(historical.id);
          if(attachments)await retainTaskFiles(tx,childId,attachments.fileIds||attachments.files?.map((file:any)=>file.id)||[],'history');
          if (attachments) await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'message_attachments',$2)",
            [childId, JSON.stringify({ messageId, fileIds: attachments.fileIds || attachments.files?.map((file:any)=>file.id) || [], files: attachments.files || [] })]);
        }
        if(sessionPath){
          const mapped=(value:any,key=''):any=>Array.isArray(value)?value.map(item=>mapped(item)):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([name,item])=>[name,mapped(item,name)])):
            typeof value==='string'&&['id','messageId','parentToolCallId'].includes(key)?remap.get(value)||[...remap].reduce((text,[old,next])=>text.startsWith(old+':')?next+text.slice(old.length):text,value):value;
          const childRows=(await tx.query('SELECT id,role,content,created FROM messages WHERE task_id=$1 ORDER BY created,id',[childId])).rows;
          const childEvents=(await tx.query('SELECT id,type,data,created FROM events WHERE task_id=$1 ORDER BY id',[childId])).rows;
          const presentation=navigationPresentation(childId,SessionManager.open(sessionPath,runtime),childRows,[...sourceEvents.map(event=>({...event,data:mapped(event.data)})),...childEvents],leaf||'',branchSecrets);
          const cutoff=childEvents.at(-1)?.id||'0',viewId=randomUUID();
          const display=presentation.events.filter(event=>event.type!=='conversation_cursor').map((event,index)=>({...event,id:String(-index-1)}));
          display.push({id:cutoff,type:'conversation_cursor',data:{}});
          await tx.query('INSERT INTO conversation_views(id,task_id,anchor_id,cutoff,messages,events,draft) VALUES($1,$2,$3,$4,$5,$6,NULL)',[viewId,childId,leaf,cutoff,JSON.stringify(presentation.messages),JSON.stringify(display)]);
          await tx.query('UPDATE tasks SET conversation_view_id=$2 WHERE id=$1',[childId,viewId]);
        }
        const messageId = randomUUID();
        await tx.query(
          "INSERT INTO messages(id,task_id,role,content,created) VALUES($1,$2,'user',$3,now()+$4*interval '1 millisecond')",
          [messageId, childId, value.prompt, order],
        );
        await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'message_attachments',$2)",
          [childId, JSON.stringify({ messageId, fileIds: selectedFileIds, files: selectedAttachments?.files || [] })]);
        await retainTaskFiles(tx,childId,selectedFileIds);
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
                sharedWorkspace ? "继续使用同一个工作空间，不复制或回滚文件和外部操作。" : "复制当前工作文件，不回滚历史文件或外部操作；依赖需重新安装。",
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
  @Get('tree') nativeTree(@Req() req: Request, @Param('id') id: string, @Query() query: unknown) {
    const value = z.object({ offset: z.coerce.number().int().min(0).optional(), version: z.string().regex(/^[a-f0-9]{64}$/).optional(), q: z.string().max(200).optional(), scope: z.enum(['all', 'current', 'labels']).optional() }).safeParse(query);
    if (!z.uuid().safeParse(id).success || !value.success) throw new BadRequestException('会话树查询参数无效');
    return this.service.nativeTree(req.user.id, id, value.data);
  }
  @Get('entries/:entryId') nativeEntry(@Req() req: Request, @Param('id') id: string, @Param('entryId') entryId: string) {
    if (!z.uuid().safeParse(id).success || !z.string().min(1).max(80).safeParse(entryId).success) throw new BadRequestException('会话节点标识无效');
    return this.service.nativeEntry(req.user.id, id, entryId);
  }
  @Post('label') label(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    const value = z.object({ entryId: z.string().min(1).max(80), label: z.string().trim().max(80).refine(text => !/[\u0000-\u001f\u007f\ud800-\udfff]/u.test(text), '标签不能包含控制字符或无效文字'), version: z.string().regex(/^[a-f0-9]{64}$/), idempotencyKey: z.uuid() }).safeParse(body);
    if (!z.uuid().safeParse(id).success || !value.success) throw new BadRequestException('节点标签参数无效');
    return this.service.label(req.user.id, id, value.data);
  }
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
        prompt: z.string().trim().min(1).max(256000),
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
          prompt: z.string().trim().min(1).max(256000),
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
import {retainTaskFiles} from './task-file-references.js';
