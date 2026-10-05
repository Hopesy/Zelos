import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  GoneException,
  Inject,
  Injectable,
  NotFoundException,
  Param,
  Post,
  Req,
  Res,
} from "@nestjs/common";
import type { FastifyReply } from "fastify";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  copyFile,
  lstat,
  mkdir,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { extname, resolve } from "node:path";
import { z } from "zod";
import { Public, type Request } from "./auth.js";
import { Database } from "./database.js";
import { Config } from "./config.js";
import { FilesService, fileColumns } from "./files.js";
import { DocumentsService } from "./documents.js";
import { TasksService } from "./tasks.js";
import { taskWorkspaceRoot } from "./workspace-catalog.js";
import { workspacePath } from "./workspace.js";
import { DeviceExecution } from "./device-execution.js";

const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const mediaTypes: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
  ".webm": "video/webm",
  ".mp4": "video/mp4",
  ".pdf": "application/pdf",
};
function parsed<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new BadRequestException("参数无效");
  return result.data;
}
function shareOrigin() {
  try {
    const url = new URL(process.env.PUBLIC_APP_URL || "");
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash ||
      /^(localhost|127\.|\[|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(
        url.hostname,
      )
    )
      return null;
    return url.origin;
  } catch {
    return null;
  }
}

@Injectable()
export class ArtifactShares {
  constructor(
    @Inject(Database) private db: Database,
    @Inject(Config) private config: Config,
    @Inject(FilesService) private files: FilesService,
  ) {}
  async list(owner: string, fileId: string) {
    await this.files.get(owner, fileId, true);
    const origin = shareOrigin();
    const rows = await this.db.rows(
      "SELECT id,token_encrypted,version,created,expires,revoked FROM artifact_shares WHERE file_id=$1 AND owner_id=$2 ORDER BY created DESC",
      [fileId, owner],
    );
    return {
      available: Boolean(origin),
      reason: origin
        ? ""
        : "公开分享需要连接已配置公开 HTTPS 地址的 Zelos 服务。本机成果可下载或打开文件位置。",
      shares: rows.map(({ token_encrypted, ...row }) => ({
        ...row,
        url: origin
          ? `${origin}/#/share/${this.config.decrypt(token_encrypted)}`
          : null,
      })),
    };
  }
  async create(owner: string, fileId: string, days: number) {
    const origin = shareOrigin();
    if (!origin) throw new BadRequestException("此服务尚未配置公开分享地址");
    const file = await this.files.get(owner, fileId, true);
    const id = randomUUID(),
      token = randomBytes(32).toString("base64url");
    const path = resolve(this.config.dataDir, "shares", id);
    await mkdir(resolve(path, ".."), { recursive: true });
    if (file.device_id) await writeFile(path, await this.files.bytes(owner, fileId), { flag: "wx", mode: 0o600 });
    else await copyFile(file.path, path);
    try {
      const row = await this.db.one(
        "INSERT INTO artifact_shares(id,file_id,owner_id,token_hash,token_encrypted,name,size,path,version,expires) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id,version,created,expires,revoked",
        [
          id,
          fileId,
          owner,
          digest(token),
          this.config.encrypt(token),
          file.name,
          file.size,
          path,
          file.version,
          new Date(Date.now() + days * 86400000),
        ],
      );
      return { ...row, url: `${origin}/#/share/${token}` };
    } catch (error) {
      await rm(path, { force: true });
      throw error;
    }
  }
  async revoke(owner: string, id: string) {
    const row = await this.db.one(
      "UPDATE artifact_shares SET revoked=COALESCE(revoked,now()) WHERE id=$1 AND owner_id=$2 RETURNING id,path",
      [id, owner],
    );
    if (!row) throw new NotFoundException("分享不存在");
    await rm(row.path, { force: true });
    return { ok: true };
  }
  async resolve(token: string) {
    if (!/^[\w-]{43}$/.test(token)) throw new NotFoundException("分享不存在");
    const row = await this.db.one(
      "SELECT * FROM artifact_shares WHERE token_hash=$1",
      [digest(token)],
    );
    if (!row) throw new NotFoundException("分享不存在");
    if (row.revoked || new Date(row.expires).getTime() <= Date.now())
      throw new GoneException("分享已到期或已被撤销");
    return row;
  }
}

@Controller("api")
export class ArtifactsController {
  constructor(
    @Inject(ArtifactShares) private shares: ArtifactShares,
    @Inject(FilesService) private files: FilesService,
    @Inject(TasksService) private tasks: TasksService,
    @Inject(Config) private config: Config,
    @Inject(DocumentsService) private documents: DocumentsService,
    @Inject(Database) private db: Database,
    @Inject(DeviceExecution) private devices: DeviceExecution,
  ) {}
  @Get("files/:id/location") location(
    @Req() req: Request,
    @Param("id") id: string,
  ) {
    return this.files.location(req.user.id, parsed(z.uuid(), id));
  }
  @Get("files/:id/shares") list(@Req() req: Request, @Param("id") id: string) {
    return this.shares.list(req.user.id, parsed(z.uuid(), id));
  }
  @Post("files/:id/shares") create(
    @Req() req: Request,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const input = parsed(
      z.object({
        days: z.union([z.literal(1), z.literal(7), z.literal(30)]),
        publish: z.literal(true),
      }),
      body,
    );
    return this.shares.create(req.user.id, parsed(z.uuid(), id), input.days);
  }
  @Delete("artifact-shares/:id") revoke(
    @Req() req: Request,
    @Param("id") id: string,
  ) {
    return this.shares.revoke(req.user.id, parsed(z.uuid(), id));
  }
  @Public() @Get("shared/:token") async shared(
    @Param("token") token: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    reply
      .header("Cache-Control", "no-store")
      .header("Referrer-Policy", "no-referrer");
    const row = await this.shares.resolve(token);
    return {
      name: row.name,
      size: row.size,
      version: row.version,
      created: row.created,
      expires: row.expires,
    };
  }
  @Public() @Get("shared/:token/content") async content(
    @Param("token") token: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    reply
      .header("Cache-Control", "no-store")
      .header("Referrer-Policy", "no-referrer");
    const row = await this.shares.resolve(token);
    return this.documents.read(row.path, row.name);
  }
  @Public() @Get("shared/:token/:action") async bytes(
    @Param("token") token: string,
    @Param("action") action: string,
    @Res() reply: FastifyReply,
  ) {
    if (!["preview", "download"].includes(action))
      throw new NotFoundException();
    const row = await this.shares.resolve(token),
      media = mediaTypes[extname(row.name).toLowerCase()];
    if (action === "preview" && !media)
      throw new BadRequestException("此格式请查看文本或下载原文件");
    return reply
      .type(action === "preview" ? media! : "application/octet-stream")
      .header(
        "Content-Disposition",
        `${action === "preview" ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(row.name)}`,
      )
      .header("Content-Security-Policy", "default-src 'none'; sandbox")
      .header("Cache-Control", "no-store")
      .header("Referrer-Policy", "no-referrer")
      .send(createReadStream(row.path));
  }
  @Get("tasks/:id/workspace-files") async tree(
    @Req() req: Request,
    @Param("id") id: string,
  ) {
    const task = await this.tasks.get(req.user.id, parsed(z.uuid(), id));
    const space = task.workspace_id && await this.db.one("SELECT execution_target FROM workspace_catalog WHERE id=$1", [task.workspace_id]);
    if (space?.execution_target === "desktop") {
      if (task.owner_id !== req.user.id) throw new BadRequestException("只有工作空间所有者可以浏览本机目录；已登记成果按项目权限访问");
      return this.devices.call(task.owner_id, { id: randomUUID(), taskId: task.id, runId: "workspace-tree", workspaceId: task.workspace_id, tool: "list_tree", args: {} });
    }
    const root = taskWorkspaceRoot(this.config.dataDir, task),
      entries: {
        path: string;
        name: string;
        directory: boolean;
        size?: number;
      }[] = [];
    let visited = 0,
      truncated = false;
    const walk = async (prefix: string, depth: number) => {
      if (depth > 10 || visited >= 1000) {
        truncated = true;
        return;
      }
      const dir = prefix ? await workspacePath(root, prefix) : root;
      const children = await readdir(dir, { withFileTypes: true }).catch(
        (error) => {
          if (error.code === "ENOENT") return [];
          throw error;
        },
      );
      children.sort(
        (a, b) =>
          Number(b.isDirectory()) - Number(a.isDirectory()) ||
          a.name.localeCompare(b.name),
      );
      for (const child of children) {
        if (++visited > 1000) {
          truncated = true;
          break;
        }
        if (
          child.isSymbolicLink() ||
          ["node_modules", ".git", ".cache", ".venv"].includes(child.name)
        )
          continue;
        const path = prefix ? `${prefix}/${child.name}` : child.name;
        if (child.isDirectory()) {
          entries.push({ path, name: child.name, directory: true });
          await walk(path, depth + 1);
        } else if (child.isFile()) {
          const stat = await lstat(await workspacePath(root, path));
          entries.push({
            path,
            name: child.name,
            directory: false,
            size: stat.size,
          });
        }
      }
    };
    await walk("", 0);
    return { entries, truncated };
  }
  @Post("tasks/:id/workspace-files") async snapshot(
    @Req() req: Request,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const task = await this.tasks.get(req.user.id, parsed(z.uuid(), id), true);
    const { path } = parsed(
      z.object({ path: z.string().min(1).max(240) }),
      body,
    );
    const space = task.workspace_id && await this.db.one("SELECT execution_target FROM workspace_catalog WHERE id=$1", [task.workspace_id]);
    if (space?.execution_target === "desktop") {
      const info = await this.devices.call(task.owner_id, { id: randomUUID(), taskId: task.id, runId: "workspace-snapshot", workspaceId: task.workspace_id, tool: "stat_file", args: { path } });
      return this.files.registerLocal(task, info, "workspace");
    }
    const source = await workspacePath(
      taskWorkspaceRoot(this.config.dataDir, task),
      path,
    ).catch(() => {
      throw new BadRequestException("文件路径必须位于任务工作空间内");
    });
    const stat = await lstat(source);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 20 * 1024 * 1024)
      throw new BadRequestException("只能预览 20 MB 以内的普通文件");
    const bytes = await readFile(source),
      relativePath = path.replaceAll("\\", "/");
    const existing = await this.db.one(
      `SELECT ${fileColumns} FROM files WHERE task_id=$1 AND relative_path=$2 ORDER BY version DESC LIMIT 1`,
      [id, relativePath],
    );
    return (
      existing?.content_hash === createHash("sha256").update(bytes).digest("hex") ? existing :
      this.files.put(req.user.id, path, bytes, {
        taskId: task.id,
        projectId: task.project_id,
        kind: existing?.kind === "artifact" ? "artifact" : "workspace",
        relativePath,
      })
    );
  }
}
