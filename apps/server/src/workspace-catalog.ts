import {
  BadRequestException,
  ConflictException,
  Body,
  Controller,
  Get,
  Delete,
  Patch,
  Inject,
  Injectable,
  NotFoundException,
  Post,
  Param,
  Req,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { mkdir, rm, rmdir, writeFile } from "./guarded-fs.mjs";
import { dirname, resolve } from "node:path";
import { z } from "zod";
import { Config } from "./config.js";
import { Database } from "./database.js";
import type { Request } from "./auth.js";
import { workspacePath } from "./workspace.js";
import { isolatedSubtask, subtaskDirectory, type SubtaskScope } from './subtask-workspace.js';
import { DeviceExecution } from "./device-execution.js";
import { SandboxService } from './sandbox.js';
import { ensureDefaultWorkspace, requireActiveWorkspace } from "./workspace-lifecycle.js";
import { storage } from './storage.js';
import { reserveWorkspaceWrite } from './storage-workspace.mjs';
import { StorageWriteError, storageWriteError } from './storage-errors.mjs';
import { safeStorageDirectory } from './storage-ledger.mjs';

export type WorkspaceScope = SubtaskScope & {
  id: string;
  owner_id: string;
  workspace_id?: string | null;
};
export function taskWorkspaceRoot(dataDir: string, task: WorkspaceScope) {
  return resolve(
    storage.workspace(dataDir, task.owner_id, task.workspace_id || (isolatedSubtask(task) ? task.parent_task_id! : task.id)),
    ...(isolatedSubtask(task) ? [subtaskDirectory(task.id,task.subtask_spec)] : []),
  );
}
const nameSchema = z.string().trim().min(1).max(80);
const versionSchema = z.object({ version: z.number().int().positive() });
const fields = "id,name,created,updated,execution_target,device_id,archived_at,deleted_at,pinned_at,version,is_default,instructions";
const manifestSchema = z.array(z.string().min(1).max(220)).min(1).max(100);
@Injectable()
export class WorkspaceCatalog {
  constructor(
    @Inject(Database) private db: Database,
    @Inject(Config) private config: Config,
    @Inject(DeviceExecution) private devices: DeviceExecution,
    @Inject(SandboxService) private sandbox: SandboxService,
  ) {}
  async list(owner: string) {
    await this.db.transaction(async tx => {
      await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
      await ensureDefaultWorkspace(tx, owner);
    });
    const rows = await this.db.rows(
      `SELECT ${fields},
        (SELECT count(*) FROM tasks t WHERE t.workspace_id=w.id) AS task_count,
        (SELECT count(*) FROM tasks t WHERE t.workspace_id=w.id AND (t.status IN ('queued','running') OR t.file_checkpoint_operation->>'status'='running' OR COALESCE(t.agent_state->'contextOperation'->>'status','') IN ('running','cancelling','prepared'))) AS active_tasks,
        (SELECT count(*) FROM schedules s WHERE s.workspace_id=w.id) AS schedule_count,
        (SELECT count(*) FROM schedules s WHERE s.workspace_id=w.id AND s.enabled=true) AS enabled_schedules,
        (SELECT count(*) FROM integration_jobs j WHERE (j.request->>'workspaceId'=w.id OR j.task_id IN (SELECT id FROM tasks WHERE workspace_id=w.id)) AND j.status IN ('queued','running')) AS active_jobs
        FROM workspace_catalog w WHERE owner_id=$1 ORDER BY is_default DESC,created DESC`,
      [owner],
    );
    return rows.map(row => ({ ...row, task_count: Number(row.task_count), active_tasks: Number(row.active_tasks), schedule_count: Number(row.schedule_count), enabled_schedules: Number(row.enabled_schedules), active_jobs: Number(row.active_jobs), online: row.execution_target === "cloud" || this.devices.online(row.device_id) }));
  }
  async get(owner: string, id: string) {
    const row = await this.db.one(
      `SELECT ${fields} FROM workspace_catalog WHERE id=$1 AND owner_id=$2`,
      [id, owner],
    );
    if (!row) throw new NotFoundException("工作空间不存在");
    return { ...row, online: row.execution_target === "cloud" || this.devices.online(row.device_id) };
  }
  async capabilities(owner: string, id: string) {
    await requireActiveWorkspace(this.db, owner, id);
    const workspace = await this.get(owner, id);
    if (workspace.execution_target !== "desktop") return { executionTarget: "cloud", online: true, execution: await this.sandbox.executionCapabilities('workspace') };
    const target = await this.devices.target(owner, id);
    if (!this.devices.online(target.device_id)) return { executionTarget: "desktop", online: false };
    const info = await this.devices.call(owner, { id: randomUUID(), taskId: randomUUID(), runId: "workbench-capabilities", workspaceId: id, tool: "workspace_info", args: {}, deadline: Date.now() + 15000 });
    const execution=await this.devices.executionStatus(owner,target.device_id,id);
    return { executionTarget: "desktop", online: true, platform: info.platform, office: info.office, pdfRendering: info.pdfRendering, execution };
  }
  async instructions(owner:string,id:string,value:{version:number;instructions:string}){
    await requireActiveWorkspace(this.db,owner,id);
    const row=await this.db.one(`UPDATE workspace_catalog SET instructions=$3,version=version+1,updated=now() WHERE id=$1 AND owner_id=$2 AND version=$4 RETURNING ${fields}`,[id,owner,value.instructions,value.version]);
    if(!row)throw new ConflictException('空间设置已变化，请刷新后再保存');
    return row;
  }
  async related(owner: string, id: string) {
    await this.get(owner, id);
    const [tasks, schedules, jobs] = await Promise.all([
      this.db.rows("SELECT id,title,status,updated FROM tasks WHERE owner_id=$1 AND workspace_id=$2 ORDER BY (status IN ('queued','running')) DESC,updated DESC LIMIT 30", [owner, id]),
      this.db.rows("SELECT id,name,enabled,last_error FROM schedules WHERE owner_id=$1 AND workspace_id=$2 ORDER BY created DESC LIMIT 100", [owner, id]),
      this.db.rows("SELECT id,kind,status FROM integration_jobs WHERE owner_id=$1 AND (request->>'workspaceId'=$2 OR task_id IN (SELECT id FROM tasks WHERE workspace_id=$2)) AND status IN ('queued','running') ORDER BY created LIMIT 20", [owner, id]),
    ]);
    return { tasks, schedules, jobs };
  }
  async change(owner: string, id: string, version: number, action: "rename" | "pin" | "archive" | "trash" | "restore", name?: string, pinned?: boolean) {
    return this.db.transaction(async tx => {
      await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
      const row = (await tx.query(`SELECT ${fields} FROM workspace_catalog WHERE id=$1 AND owner_id=$2 FOR UPDATE`, [id, owner])).rows[0];
      if (!row) throw new NotFoundException("工作空间不存在");
      if (row.version !== version) throw new ConflictException("工作空间已被修改，请刷新后重试");
      if (action === "pin") {
        if (row.deleted_at) throw new ConflictException("请先恢复已移除的工作空间");
        return (await tx.query(`UPDATE workspace_catalog SET pinned_at=CASE WHEN $3 THEN COALESCE(pinned_at,now()) ELSE NULL END,updated=now(),version=version+1 WHERE id=$1 AND owner_id=$2 RETURNING ${fields}`, [id, owner, pinned])).rows[0];
      }
      if (row.is_default && (action === "archive" || action === "trash"))
        throw new ConflictException("默认工作空间始终保留，不能归档或移除");
      if (action === "rename") {
        if (row.deleted_at) throw new ConflictException("请先恢复已移除的工作空间");
        return (await tx.query(`UPDATE workspace_catalog SET name=$3,updated=now(),version=version+1 WHERE id=$1 AND owner_id=$2 RETURNING ${fields}`, [id, owner, name])).rows[0];
      }
      if (action === "restore") {
        if (row.deleted_at) {
          const count = (await tx.query("SELECT count(*) AS n FROM workspace_catalog WHERE owner_id=$1 AND deleted_at IS NULL AND is_default=false", [owner])).rows[0];
          if (Number(count.n) >= 100) throw new ConflictException("自建工作空间已达 100 个，请先移除不再显示的工作空间");
        }
        // Restoring a record never enables a schedule or recreates revoked device grants.
        return (await tx.query(`UPDATE workspace_catalog SET archived_at=NULL,deleted_at=NULL,updated=now(),version=version+1 WHERE id=$1 AND owner_id=$2 RETURNING ${fields}`, [id, owner])).rows[0];
      }
      if (row.deleted_at) throw new ConflictException("工作空间已移除");
      if((await tx.query("SELECT id FROM workspace_catalog WHERE id=$1 AND plugin_operation->>'status'='running'",[id])).rows.length)throw new ConflictException('正在更新工作空间插件，请等待完成后再操作');
      const tasks = (await tx.query("SELECT count(*) AS n FROM tasks WHERE workspace_id=$1 AND (status IN ('queued','running') OR file_checkpoint_operation->>'status'='running' OR COALESCE(agent_state->'contextOperation'->>'status','') IN ('running','cancelling','prepared'))", [id])).rows[0];
      const jobs = (await tx.query("SELECT count(*) AS n FROM integration_jobs WHERE (request->>'workspaceId'=$1 OR task_id IN (SELECT id FROM tasks WHERE workspace_id=$1)) AND status IN ('queued','running')", [id])).rows[0];
      if (Number(tasks.n) || Number(jobs.n)) throw new ConflictException(`还有 ${tasks.n} 个任务、${jobs.n} 个工具作业正在执行或排队，请先停止或等待完成`);
      const reason = action === "archive" ? "工作空间已归档，恢复后请手动启用定时任务" : "工作空间已移除，恢复后请手动启用定时任务";
      await tx.query("UPDATE schedules SET enabled=false,waiting_for_device=false,last_error=$2 WHERE workspace_id=$1 AND enabled=true", [id, reason]);
      const column = action === "archive" ? "archived_at" : "deleted_at";
      return (await tx.query(`UPDATE workspace_catalog SET ${column}=now(),updated=now(),version=version+1 WHERE id=$1 AND owner_id=$2 RETURNING ${fields}`, [id, owner])).rows[0];
    });
  }
  async create(
    owner: string,
    name: unknown,
    files: { path: string; bytes: Buffer }[] = [],
  ) {
    const parsed = nameSchema.safeParse(name);
    if (!parsed.success)
      throw new BadRequestException("工作空间名称需要 1–80 个字符");
    const id = randomUUID(),
      root = taskWorkspaceRoot(this.config.dataDir, { id, owner_id: owner });
    const directory = root;
    const bytes = files.reduce((sum, file) => sum + file.bytes.length, 0);
    if (!Number.isSafeInteger(bytes)) throw new BadRequestException('导入文件总量超过计量范围');
    let reservation: Awaited<ReturnType<typeof reserveWorkspaceWrite>> | undefined;
    let committed = false, cleaned = false;
    // A fresh, server-generated directory makes imports atomic to other requests.
    try {
      reservation = await reserveWorkspaceWrite(this.config.dataDir, { ownerId: owner, workspaceId: id }, { bytes, files: files.length });
      for (const file of files) {
        reservation.signal.throwIfAborted();
        const path = await workspacePath(directory, file.path);
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, file.bytes, { flag: "wx", signal: reservation.signal });
      }
      await reservation.check();
      const result = await this.db.transaction(async (tx) => {
        await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
        const count = (
          await tx.query(
            "SELECT count(*) AS n FROM workspace_catalog WHERE owner_id=$1 AND deleted_at IS NULL AND is_default=false",
            [owner],
          )
        ).rows[0];
        if (Number(count.n) >= 100)
          throw new BadRequestException("每个账号最多创建 100 个工作空间，默认空间不计入数量");
        return (
          await tx.query(
            `INSERT INTO workspace_catalog(id,owner_id,name) VALUES($1,$2,$3) RETURNING ${fields}`,
            [id, owner, parsed.data],
          )
        ).rows[0];
      });
      committed = true;
      return result;
    } catch (error) {
      // This root is exclusively the new UUID created above, never a client path.
      await safeStorageDirectory(root).catch((failure:any) => { if (failure.code !== 'ENOENT') throw failure; });
      await rm(root, { recursive: true, force: true });
      if (storage.unified(this.config.dataDir)) await rmdir(dirname(root)).catch((failure:any) => { if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(failure.code)) throw failure; });
      cleaned = true;
      error = storageWriteError(error);
      if (error instanceof StorageWriteError) throw error;
      if (error instanceof BadRequestException) throw error;
      throw new BadRequestException(
        "无法导入文件夹，请检查文件路径是否有效或重复",
      );
    } finally {
      if (reservation) {
        if (committed || cleaned) await reservation.finish({ actualBytes: committed ? bytes : 0, actualFiles: committed ? files.length : 0, outcome: committed ? 'completed' : 'failed' });
        else await reservation.abandon();
      }
    }
  }
}
@Controller("api/workspaces")
export class WorkspaceCatalogController {
  constructor(@Inject(WorkspaceCatalog) private catalog: WorkspaceCatalog) {}
  @Get() list(@Req() req: Request) {
    return this.catalog.list(req.user.id);
  }
  @Get(":id") get(@Req() req: Request, @Param("id") id: string) {
    if (!z.uuid().safeParse(id).success) throw new BadRequestException("工作空间标识无效");
    return this.catalog.get(req.user.id, id);
  }
  @Get(":id/related") related(@Req() req: Request, @Param("id") id: string) { return this.catalog.related(req.user.id, id); }
  @Patch(':id/instructions') instructions(@Req() req:Request,@Param('id') id:string,@Body() body:unknown){
    const value=versionSchema.extend({instructions:z.string().max(12000)}).strict().safeParse(body);
    if(!z.uuid().safeParse(id).success||!value.success)throw new BadRequestException('空间指令参数无效');
    return this.catalog.instructions(req.user.id,id,value.data);
  }
  @Patch(":id") rename(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    const value = versionSchema.extend({ name: nameSchema }).safeParse(body);
    if (!z.uuid().safeParse(id).success || !value.success) throw new BadRequestException("请输入 1–80 个字符的名称与工作空间版本");
    return this.catalog.change(req.user.id, id, value.data.version, "rename", value.data.name);
  }
  @Post(":id/pin") pin(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    const value = versionSchema.extend({ pinned: z.boolean() }).strict().safeParse(body);
    if (!z.uuid().safeParse(id).success || !value.success) throw new BadRequestException("工作空间标识、版本或置顶状态无效");
    return this.catalog.change(req.user.id, id, value.data.version, "pin", undefined, value.data.pinned);
  }
  @Post(":id/archive") archive(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) { return this.change(req, id, body, "archive"); }
  @Post(":id/restore") restore(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) { return this.change(req, id, body, "restore"); }
  @Delete(":id") trash(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) { return this.change(req, id, body, "trash"); }
  private change(req: Request, id: string, body: unknown, action: "archive" | "restore" | "trash") {
    const value = versionSchema.safeParse(body);
    if (!z.uuid().safeParse(id).success || !value.success) throw new BadRequestException("工作空间标识或版本无效，请刷新后重试");
    return this.catalog.change(req.user.id, id, value.data.version, action);
  }
  @Get(":id/capabilities") capabilities(@Req() req: Request, @Param("id") id: string) {
    return this.catalog.capabilities(req.user.id, id);
  }
  @Post() create(@Req() req: Request, @Body() body: unknown) {
    const parsed = z.object({ name: nameSchema }).safeParse(body);
    if (!parsed.success) throw new BadRequestException("请输入工作空间名称");
    return this.catalog.create(req.user.id, parsed.data.name);
  }
  @Post("import") async import(@Req() req: Request) {
    let name = "",
      paths: string[] = [],
      total = 0;
    const files: { path: string; bytes: Buffer }[] = [];
    const seen = new Set<string>();
    for await (const part of req.parts({
      limits: {
        files: 100,
        fileSize: 20 * 1024 * 1024,
        fields: 2,
        fieldSize: 32768,
        parts: 102,
      },
    })) {
      if (part.type === "field") {
        if (part.fieldname === "name") name = String(part.value);
        else if (part.fieldname === "paths") {
          try {
            paths = manifestSchema.parse(JSON.parse(String(part.value)));
          } catch {
            throw new BadRequestException("文件夹清单无效");
          }
        }
        continue;
      }
      const index = files.length,
        path = paths[index];
      if (
        !path ||
        part.fieldname !== "file_" + index ||
        seen.has(path.toLowerCase())
      )
        throw new BadRequestException("文件夹清单与上传文件不一致");
      // Reserve Windows device names and separators as well as traversal segments.
      if (
        path
          .split("/")
          .some(
            (p) =>
              /[\\<>:"|?*\x00-\x1f]/.test(p) ||
              /[. ]$/.test(p) ||
              /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(p),
          )
      )
        throw new BadRequestException("文件夹中含不支持的路径");
      const bytes = await part.toBuffer();
      total += bytes.length;
      if (total > 50 * 1024 * 1024)
        throw new BadRequestException("文件夹合计不能超过 50 MB");
      files.push({ path, bytes });
      seen.add(path.toLowerCase());
    }
    if (!files.length || files.length !== paths.length)
      throw new BadRequestException("请选择包含文件的文件夹");
    return this.catalog.create(req.user.id, name, files);
  }
}
