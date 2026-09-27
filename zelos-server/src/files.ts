import {
  Inject,
  Injectable,
  BadRequestException,
  NotFoundException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile, rm } from "node:fs/promises";
import { resolve, basename } from "node:path";
import { resourceAccess } from "./access.js";
import { Database } from "./database.js";
import { Config } from "./config.js";
import { ProjectsService } from "./projects.js";
import { DocumentsService } from "./documents.js";

export const fileColumns =
  "id,project_id,task_id,name,size,mime,kind,starred,created,search_status,search_error";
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
    options: { projectId?: string; taskId?: string; kind?: string } = {},
  ) {
    if (buffer.length > 20 * 1024 * 1024)
      throw new BadRequestException("文件不能超过 20 MB");
    if (options.projectId)
      await this.projects.get(owner, options.projectId, "write");
    const clean =
      basename(name.replaceAll("\\", "/"))
        .replace(/[\x00-\x1f]/g, "")
        .slice(0, 180) || "file.txt";
    const id = randomUUID(),
      path = resolve(this.config.dataDir, "uploads", owner, id);
    await mkdir(resolve(path, ".."), { recursive: true });
    await writeFile(path, buffer, { flag: "wx", mode: 0o600 });
    try {
      return await this.db.one(
        `INSERT INTO files(id,owner_id,project_id,task_id,name,path,size,kind) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING ${fileColumns}`,
        [
          id,
          owner,
          options.projectId || null,
          options.taskId || null,
          clean,
          path,
          buffer.length,
          options.kind || "upload",
        ],
      );
    } catch (error) {
      await rm(path, { force: true });
      throw error;
    }
  }
  async content(owner: string, id: string) {
    const file = await this.get(owner, id);
    return this.documents.read(file.path, file.name);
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
    }
    return this.db.one(
      `UPDATE files SET starred=$3,name=$4,size=$5,search_revision=search_revision+CASE WHEN $6 THEN 1 ELSE 0 END,search_text=CASE WHEN $6 THEN '' ELSE search_text END,search_status=CASE WHEN $6 THEN 'pending' ELSE search_status END,search_error=CASE WHEN $6 THEN NULL ELSE search_error END WHERE id=$1 AND owner_id=$2 RETURNING ${fileColumns}`,
      [
        id,
        file.owner_id,
        value.starred ?? file.starred,
        value.name ?? file.name,
        file.size,
        value.content !== undefined || value.name !== undefined,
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
