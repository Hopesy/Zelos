import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  Injectable,
  NotFoundException,
  Post,
  Param,
  Req,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { z } from "zod";
import { Config } from "./config.js";
import { Database } from "./database.js";
import type { Request } from "./auth.js";
import { workspacePath } from "./workspace.js";
import { DeviceExecution } from "./device-execution.js";

export type WorkspaceScope = {
  id: string;
  owner_id: string;
  workspace_id?: string | null;
};
export function taskWorkspaceRoot(dataDir: string, task: WorkspaceScope) {
  return resolve(
    dataDir,
    "workspaces",
    task.owner_id,
    task.workspace_id || task.id,
  );
}
const nameSchema = z.string().trim().min(1).max(80);
const manifestSchema = z.array(z.string().min(1).max(220)).min(1).max(100);
@Injectable()
export class WorkspaceCatalog {
  constructor(
    @Inject(Database) private db: Database,
    @Inject(Config) private config: Config,
    @Inject(DeviceExecution) private devices: DeviceExecution,
  ) {}
  async list(owner: string) {
    const rows = await this.db.rows(
      "SELECT id,name,created,execution_target,device_id FROM workspace_catalog WHERE owner_id=$1 ORDER BY created DESC",
      [owner],
    );
    return rows.map(row => ({ ...row, online: row.execution_target === "cloud" || this.devices.online(row.device_id) }));
  }
  async get(owner: string, id: string) {
    const row = await this.db.one(
      "SELECT id,name,created,execution_target,device_id FROM workspace_catalog WHERE id=$1 AND owner_id=$2",
      [id, owner],
    );
    if (!row) throw new NotFoundException("工作空间不存在");
    return row;
  }
  async capabilities(owner: string, id: string) {
    const workspace = await this.get(owner, id);
    if (workspace.execution_target !== "desktop") return { executionTarget: "cloud", online: true };
    const target = await this.devices.target(owner, id);
    if (!this.devices.online(target.device_id)) return { executionTarget: "desktop", online: false };
    const info = await this.devices.call(owner, { id: randomUUID(), taskId: randomUUID(), runId: "workbench-capabilities", workspaceId: id, tool: "workspace_info", args: {}, deadline: Date.now() + 15000 });
    return { executionTarget: "desktop", online: true, platform: info.platform, office: info.office, pdfRendering: info.pdfRendering };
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
    const directory = resolve(root, "environment");
    // A fresh, server-generated directory makes imports atomic to other requests.
    try {
      await mkdir(directory, { recursive: true });
      for (const file of files) {
        const path = await workspacePath(directory, file.path);
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, file.bytes, { flag: "wx" });
      }
      return await this.db.transaction(async (tx) => {
        await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
        const count = (
          await tx.query(
            "SELECT count(*) AS n FROM workspace_catalog WHERE owner_id=$1",
            [owner],
          )
        ).rows[0];
        if (Number(count.n) >= 100)
          throw new BadRequestException("每个账号最多创建 100 个工作空间");
        return (
          await tx.query(
            "INSERT INTO workspace_catalog(id,owner_id,name) VALUES($1,$2,$3) RETURNING id,name,created",
            [id, owner, parsed.data],
          )
        ).rows[0];
      });
    } catch (error) {
      // This root is exclusively the new UUID created above, never a client path.
      await rm(root, { recursive: true, force: true });
      if (error instanceof BadRequestException) throw error;
      throw new BadRequestException(
        "无法导入文件夹，请检查文件路径是否有效或重复",
      );
    }
  }
}
@Controller("api/workspaces")
export class WorkspaceCatalogController {
  constructor(@Inject(WorkspaceCatalog) private catalog: WorkspaceCatalog) {}
  @Get() list(@Req() req: Request) {
    return this.catalog.list(req.user.id);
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
