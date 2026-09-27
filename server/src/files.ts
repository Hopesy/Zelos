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

export const fileColumns =
  "id,project_id,task_id,name,size,mime,kind,starred,created,search_status,search_error,relative_path,artifact_key,version,content_hash";
@Injectable()
export class FilesService {
  constructor(
    @Inject(Database) private db: Database,
    @Inject(Config) private config: Config,
    @Inject(ProjectsService) private projects: ProjectsService,
    @Inject(DocumentsService) private documents: DocumentsService,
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
    const file = await this.get(owner, id);
    return this.documents.read(file.path, file.name);
  }
  async location(owner: string, id: string) {
    const file = await this.get(owner, id);
    const result = { name: file.name, size: file.size, version: file.version, contentHash: file.content_hash, workspacePath: null as string | null };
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
        value.content !== undefined || value.name !== undefined,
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
    await rm(file.path, { force: true });
    return { ok: true };
  }
  async reindex(owner: string, id: string) {
    await this.get(owner, id, true);
    return this.db.one(`UPDATE files SET search_revision=search_revision+1,search_text='',search_status='pending',search_error=NULL WHERE id=$1 RETURNING ${fileColumns}`, [id]);
  }
}
