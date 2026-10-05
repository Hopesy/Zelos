import {
  Inject,
  Injectable,
  BadRequestException,
  NotFoundException,
} from "@nestjs/common";
import { randomUUID, createHash } from "node:crypto";
import { mkdir, writeFile, rm, readFile, lstat } from "node:fs/promises";
import { resolve, basename } from "node:path";
import { resourceAccess } from "./access.js";
import { Database } from "./database.js";
import { Config } from "./config.js";
import { ProjectsService } from "./projects.js";
import { DocumentsService } from "./documents.js";
import { workspacePath } from "./workspace.js";
import { taskWorkspaceRoot } from "./workspace-catalog.js";
import { DeviceExecution } from "./device-execution.js";
import { z } from "zod";

export const fileColumns =
  "id,project_id,task_id,name,size,mime,kind,starred,created,search_status,search_error,relative_path,artifact_key,version,content_hash,device_id,execution_workspace_id";
@Injectable()
export class FilesService {
  constructor(
    @Inject(Database) private db: Database,
    @Inject(Config) private config: Config,
    @Inject(ProjectsService) private projects: ProjectsService,
    @Inject(DocumentsService) private documents: DocumentsService,
    @Inject(DeviceExecution) private devices: DeviceExecution,
  ) {}
  list(owner: string) {
    return this.db.rows(
      `SELECT ${fileColumns} FROM files WHERE ${resourceAccess("files", "$1")} ORDER BY created DESC`,
      [owner],
    );
  }
  async get(owner: string, id: string, write = false) {
    const file = await this.db.one(
      `SELECT * FROM files WHERE id=$1 AND ${resourceAccess("files", "$2")}`,
      [id, owner],
    );
    if (!file) throw new NotFoundException("文件不存在");
    if (write && file.project_id)
      await this.projects.get(owner, file.project_id, "write");
    return file;
  }
  async put(
    owner: string,
    name: string,
    buffer: Buffer,
    options: { projectId?: string; taskId?: string; kind?: string; relativePath?: string } = {},
  ) {
    if (buffer.length > 20 * 1024 * 1024)
      throw new BadRequestException("文件不能超过 20 MB");
    if (options.projectId)
      await this.projects.get(owner, options.projectId, "write");
    const task = options.taskId ? await this.db.one("SELECT id,owner_id,workspace_id FROM tasks WHERE id=$1 AND owner_id=$2", [options.taskId, owner]) : null;
    if (options.taskId && !task) throw new NotFoundException("任务不存在");
    const candidate = (options.relativePath || name).replaceAll("\\", "/");
    const relativePath = task && ["artifact", "workspace"].includes(options.kind || "") && candidate.length <= 240 && !candidate.split("/").some(p => !p || p === "." || p === ".." || /[:\x00-\x1f]/.test(p)) ? candidate : null;
    const artifactKey = relativePath ? createHash("sha256").update(JSON.stringify([owner, task.workspace_id || task.id, relativePath])).digest("hex") : null;
    const contentHash = createHash("sha256").update(buffer).digest("hex");
    const clean =
      basename(name.replaceAll("\\", "/"))
        .replace(/[\x00-\x1f]/g, "")
        .slice(0, 180) || "file.txt";
    const id = randomUUID(),
      path = resolve(this.config.dataDir, "uploads", owner, id);
    await mkdir(resolve(path, ".."), { recursive: true });
    await writeFile(path, buffer, { flag: "wx", mode: 0o600 });
    try {
      return await this.db.transaction(async tx => {
        // Serialize versions per owner, including concurrent agent jobs.
        await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
        const version = artifactKey ? Number((await tx.query("SELECT COALESCE(MAX(version),0)+1 AS version FROM files WHERE artifact_key=$1", [artifactKey])).rows[0].version) : 1;
        return (await tx.query(
        `INSERT INTO files(id,owner_id,project_id,task_id,name,path,size,kind,relative_path,artifact_key,version,content_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING ${fileColumns}`,
        [
          id,
          owner,
          options.projectId || null,
          options.taskId || null,
          clean,
          path,
          buffer.length,
          options.kind || "upload",
          relativePath, artifactKey, version, contentHash,
        ],
      )).rows[0];
      });
    } catch (error) {
      await rm(path, { force: true });
      throw error;
    }
  }
  async content(owner: string, id: string) {
    const file = await this.materialize(owner, id);
    return this.documents.read(file.path, file.name);
  }
  async registerLocal(task: any, info: unknown, kind = "artifact") {
    const parsed = z.object({ path: z.string().min(1).max(240), name: z.string().min(1).max(180), size: z.number().int().min(0).max(128 * 1024 * 1024), hash: z.string().regex(/^[a-f0-9]{64}$/) }).parse(info);
    if (parsed.path.split(/[\\/]/).some(p => !p || p === "." || p === ".." || /[:\x00-\x1f]/.test(p))) throw new BadRequestException("本机成果路径无效");
    const target = await this.devices.target(task.owner_id, task.workspace_id);
    const key = createHash("sha256").update(JSON.stringify([task.owner_id, task.workspace_id, parsed.path])).digest("hex");
    return this.db.transaction(async tx => {
      await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [task.owner_id]);
      // Deduplicate only the latest revision. Returning an older matching hash
      // after A → B → A would make the sidebar and completion verifier still
      // treat B as the newest file, even though the device now contains A.
      const existing = (await tx.query(`SELECT ${fileColumns} FROM files WHERE artifact_key=$1 AND device_id=$2 ORDER BY version DESC LIMIT 1`, [key, target.device_id])).rows[0];
      if (existing?.task_id === task.id && existing.content_hash === parsed.hash) return existing;
      if (kind === 'workspace' && existing?.task_id === task.id && existing.kind === 'artifact') kind = 'artifact';
      const version = Number((await tx.query("SELECT COALESCE(MAX(version),0)+1 AS n FROM files WHERE artifact_key=$1", [key])).rows[0].n);
      return (await tx.query(`INSERT INTO files(id,owner_id,project_id,task_id,name,path,size,kind,relative_path,artifact_key,version,content_hash,device_id,execution_workspace_id,search_status) VALUES($1,$2,$3,$4,$5,'',$6,$7,$8,$9,$10,$11,$12,$13,'unsupported') RETURNING ${fileColumns}`, [randomUUID(), task.owner_id, task.project_id || null, task.id, parsed.name, parsed.size, kind, parsed.path, key, version, parsed.hash, target.device_id, task.workspace_id])).rows[0];
    });
  }
  async verify(file: any) {
    if (!file.device_id) {
      const info = await lstat(file.path);
      if (!info.isFile() || info.isSymbolicLink() || info.size !== Number(file.size)) throw Error("成果文件校验失败");
      return info.size;
    }
    const info = await this.devices.call(file.owner_id, { id: randomUUID(), taskId: file.task_id || file.id, runId: "artifact-verify", workspaceId: file.execution_workspace_id, tool: "stat_file", args: { path: file.relative_path, hash: file.content_hash } });
    if (info.size !== Number(file.size)) throw Error("本机成果大小已变化");
    return info.size;
  }
  async bytes(owner: string, id: string, signal?: AbortSignal) {
    const file = await this.get(owner, id);
    if (!file.device_id) return readFile(file.path);
    const info = await this.devices.call(file.owner_id, { id: randomUUID(), taskId: file.task_id || file.id, runId: "artifact-export", workspaceId: file.execution_workspace_id, tool: "export_file", args: { path: file.relative_path, hash: file.content_hash } }, signal);
    const bytes = Buffer.from(info.base64, "base64");
    if (bytes.length !== Number(file.size) || createHash("sha256").update(bytes).digest("hex") !== file.content_hash) throw new BadRequestException("本机成果校验失败");
    return bytes;
  }
  // Called only by explicit preview/download/share flows. Registration and Agent
  // completion store metadata, and never silently upload a local workspace.
  async materialize(owner: string, id: string) {
    const file = await this.get(owner, id);
    if (!file.device_id) return file;
    const bytes = await this.bytes(owner, id), path = resolve(this.config.dataDir, "local-previews", file.id);
    await mkdir(resolve(path, ".."), { recursive: true });
    await writeFile(path, bytes, { mode: 0o600 });
    return { ...file, path };
  }
  async location(owner: string, id: string) {
    const file = await this.get(owner, id);
    const result = { name: file.name, size: file.size, version: file.version, contentHash: file.content_hash, workspacePath: null as string | null };
    if (file.device_id) return { ...result, deviceId: file.device_id, workspaceId: file.execution_workspace_id, relativePath: file.relative_path };
    if (process.env.NODE_ENV !== "desktop" || !file.relative_path || !file.task_id) return result;
    const task = await this.db.one("SELECT id,owner_id,workspace_id FROM tasks WHERE id=$1", [file.task_id]);
    if (!task) return result;
    try {
      const path = await workspacePath(taskWorkspaceRoot(this.config.dataDir, task), file.relative_path);
      const stat = await lstat(path);
      if (stat.isFile() && stat.size === file.size && createHash("sha256").update(await readFile(path)).digest("hex") === file.content_hash)
        result.workspacePath = ["workspaces", task.owner_id, task.workspace_id || task.id, file.relative_path].join("/");
    } catch { /* Historical versions and removed workspace files use the saved snapshot. */ }
    return result;
  }
  async update(
    owner: string,
    id: string,
    value: { content?: string; starred?: boolean; name?: string },
  ) {
    const file = await this.get(owner, id, true);
    if (value.content !== undefined) {
      if (file.kind !== "document")
        throw new BadRequestException("只有知识库文档可以编辑");
      const buffer = Buffer.from(value.content);
      if (buffer.length > 2 * 1024 * 1024)
        throw new BadRequestException("文档不能超过 2 MB");
      await writeFile(file.path, buffer);
      file.size = buffer.length;
      file.content_hash = createHash("sha256").update(buffer).digest("hex");
    }
    return this.db.one(
      `UPDATE files SET starred=$3,name=$4,size=$5,content_hash=$7,search_revision=search_revision+CASE WHEN $6 THEN 1 ELSE 0 END,search_text=CASE WHEN $6 THEN '' ELSE search_text END,search_status=CASE WHEN $6 THEN 'pending' ELSE search_status END,search_error=CASE WHEN $6 THEN NULL ELSE search_error END WHERE id=$1 AND owner_id=$2 RETURNING ${fileColumns}`,
      [
        id,
        file.owner_id,
        value.starred ?? file.starred,
        value.name ?? file.name,
        file.size,
        !file.device_id && (value.content !== undefined || value.name !== undefined),
        file.content_hash,
      ],
    );
  }
  async remove(owner: string, id: string) {
    const file = await this.get(owner, id, true);
    await this.db.query("DELETE FROM files WHERE id=$1 AND owner_id=$2", [
      id,
      file.owner_id,
    ]);
    if (!file.device_id) await rm(file.path, { force: true });
    else await rm(resolve(this.config.dataDir, "local-previews", file.id), { force: true });
    return { ok: true };
  }
  async reindex(owner: string, id: string) {
    const file = await this.get(owner, id, true);
    if (file.device_id) throw new BadRequestException("本机成果不自动上传建立云端索引");
    return this.db.one(`UPDATE files SET search_revision=search_revision+1,search_text='',search_status='pending',search_error=NULL WHERE id=$1 RETURNING ${fileColumns}`, [id]);
  }
}
