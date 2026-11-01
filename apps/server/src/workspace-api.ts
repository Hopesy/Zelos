import { storage } from './storage.js';
import {
  Controller,
  Get,
  Post,
  Param,
  Req,
  Res,
  Inject,
  BadRequestException,
  UnauthorizedException,
  Body,
} from "@nestjs/common";
import type { FastifyReply } from "fastify";
import { randomBytes, createHash, randomUUID } from "node:crypto";
import { Public, type Request } from "./auth.js";
import { WorkspacesService } from "./workspaces.js";
import { TasksService } from "./tasks.js";
import { Database } from "./database.js";
import { DeviceExecution } from "./device-execution.js";
import { previewHtml } from "./executor/previews.js";
import { previewCss, previewScript, previewBridge } from './preview-document.js';
import { FilesService } from './files.js';
import { Config } from './config.js';
import { LocalSnapshots } from './executor/snapshots.js';
import { capturePreview, previewPath, type PreviewManifest } from './executor/project-preview.js';
import { taskWorkspaceRoot } from './workspace-catalog.js';
import { workspacePath } from './workspace.js';
import { mkdir, readFile, writeFile } from './guarded-fs.mjs';
import { join, relative, isAbsolute } from 'node:path';
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
type Ticket = {
  taskId: string;
  viewer: string;
  sessionHash: string;
  expires: number;
  previewId?: string;
  manifest?: PreviewManifest;
};
@Controller("api/tasks/:id/workspace")
export class WorkspaceController {
  private tickets = new Map<string, Ticket>();
  constructor(
    @Inject(WorkspacesService) private workspaces: WorkspacesService,
    @Inject(TasksService) private tasks: TasksService,
    @Inject(Database) private db: Database,
    @Inject(DeviceExecution) private devices: DeviceExecution,
    @Inject(FilesService) private files: FilesService,
    @Inject(Config) private config: Config,
  ) {}
  private async local(task: any) {
    const space = task.workspace_id && await this.db.one("SELECT execution_target FROM workspace_catalog WHERE id=$1", [task.workspace_id]);
    return space?.execution_target === "desktop";
  }
  private localCall(task: any, tool: string, args: any = {}) {
    return this.devices.call(task.owner_id, { id: randomUUID(), taskId: task.id, runId: "workspace-preview", workspaceId: task.workspace_id, tool, args, deadline: Date.now() + (tool === 'preview_snapshot' ? 60000 : 15000) });
  }
  @Get() async status(@Req() req: Request, @Param("id") id: string) {
    const task = await this.tasks.get(req.user.id, id);
    if (await this.local(task)) {
      try { return await this.localCall(task, "preview_status"); }
      catch (error: any) { return { local: true, running: false, busy: false, previewPort: null, workspace: "本机目录", error: error.message }; }
    }
    return this.workspaces.status(task);
  }
  @Post("stop") async stop(@Req() req: Request, @Param("id") id: string) {
    const task = await this.tasks.get(req.user.id, id, true);
    if (await this.local(task)) { await this.localCall(task, "stop_preview"); return { ok: true }; }
    return this.workspaces.stopTask(task);
  }
  @Post("ticket") async ticket(@Req() req: Request, @Param("id") id: string, @Body() body?: { fileId?: string; historical?: boolean; previousUrl?: string }) {
    const task = await this.tasks.get(req.user.id, id);
    let previewId: string | undefined;
    let manifest: PreviewManifest | undefined;
    const local = await this.local(task);
    if (body?.fileId) {
      const file = await this.files.get(req.user.id, body.fileId);
      if (file.task_id !== id || !file.relative_path || !/\.html?$/i.test(file.name)) throw new BadRequestException('网站入口不属于当前会话');
      const directory = storage.servicePath(this.config.dataDir,'project-preview-manifests');
      const saved = join(directory, file.id + '.json');
      if (body.historical) {
        try { manifest = JSON.parse(await readFile(saved, 'utf8')); }
        catch { throw new BadRequestException('此历史版本未保存配套资源，可查看源代码或下载文件'); }
      } else {
        const root = taskWorkspaceRoot(this.config.dataDir, task);
        manifest = local ? await this.localCall(task, 'preview_snapshot', { entry: file.relative_path }) : await capturePreview(file.relative_path, path => workspacePath(root, isAbsolute(path) ? relative(root, path) : path), new LocalSnapshots(storage.servicePath(this.config.dataDir,'project-preview-cache')), task.workspace_id || task.id, root);
        const entry = manifest!.resources.find(resource => resource.path === manifest!.entry);
        if (entry?.hash !== file.content_hash) throw new BadRequestException('网页入口正在更新，请稍后重试');
        await mkdir(directory, { recursive: true });
        await writeFile(saved, JSON.stringify(manifest));
      }
    } else if (local) {
      const status = await this.localCall(task, "preview_status");
      if (!status.previewId) throw new BadRequestException("网站预览当前未运行，请让 Agent 启动网站后重试");
      previewId = status.previewId;
    } else {
      const status = await this.workspaces.status(task);
      if (!status.previewPort) throw new BadRequestException("网站预览当前未运行，请让 Agent 启动网站后重试");
    }
    const now = Date.now();
    const previousPrefix = '/api/tasks/' + id + '/workspace/preview/';
    if (manifest && body?.previousUrl?.startsWith(previousPrefix)) {
      const previous = this.tickets.get(hash(body.previousUrl.slice(previousPrefix.length).split('/')[0]!));
      if (previous?.taskId === id && previous.viewer === req.user.id && previous.sessionHash === hash(req.cookies.zelos_session!) && previous.manifest?.revision === manifest.revision) {
        previous.expires = now + 10 * 60 * 1000;
        return { url: body.previousUrl, expires: previous.expires, revision: manifest.revision };
      }
    }
    for (const [key, ticket] of this.tickets)
      if (ticket.expires <= now) this.tickets.delete(key);
    if (this.tickets.size >= 2048)
      throw new BadRequestException("预览会话过多，请稍后重试");
    const token = randomBytes(32).toString("base64url"),
      expires = now + 10 * 60 * 1000;
    this.tickets.set(hash(token), {
      taskId: id,
      viewer: req.user.id,
      sessionHash: hash(req.cookies.zelos_session!),
      expires,
      previewId,
      manifest,
    });
    return {
      url: "/api/tasks/" + id + "/workspace/preview/" + token + "/" + (manifest ? encodeURIComponent(manifest.entry) : ''),
      expires,
      revision: manifest?.revision,
    };
  }
  @Post('ticket/renew') async renew(@Req() req: Request, @Param('id') id: string, @Body() body: { url?: string }) {
    await this.tasks.get(req.user.id, id);
    const prefix = '/api/tasks/' + id + '/workspace/preview/';
    if (typeof body?.url !== 'string' || !body.url.startsWith(prefix)) throw new BadRequestException('预览地址无效');
    const token = body.url.slice(prefix.length).split('/')[0]!;
    const grant = this.tickets.get(hash(token));
    if (!grant || grant.taskId !== id || grant.viewer !== req.user.id || grant.sessionHash !== hash(req.cookies.zelos_session!)) throw new UnauthorizedException('预览会话已失效，请重新打开');
    grant.expires = Date.now() + 10 * 60 * 1000;
    return { expires: grant.expires };
  }
  @Public() @Get("preview/:ticket/*") async preview(
    @Req() req: Request,
    @Param("id") id: string,
    @Param("ticket") token: string,
    @Res() reply: FastifyReply,
  ) {
    const grant = this.tickets.get(hash(token));
    if (!grant || grant.taskId !== id || grant.expires <= Date.now())
      throw new UnauthorizedException("预览已过期，请重新打开");
    const session = await this.db.one(
      "SELECT user_id FROM sessions WHERE token_hash=$1 AND user_id=$2 AND expires>now()",
      [grant.sessionHash, grant.viewer],
    );
    if (!session) throw new UnauthorizedException("登录已失效，请重新登录后打开预览");
    const task = await this.tasks.get(grant.viewer, id),
      prefix = "/api/tasks/" + id + "/workspace/preview/" + token + "/";
    const path = req.url.slice(req.url.indexOf(prefix) + prefix.length);
    if (path.includes("\\") || /[\r\n]/.test(path))
      throw new BadRequestException("预览路径无效");
    const local = await this.local(task);
    if (local && !grant.previewId && !grant.manifest) throw new UnauthorizedException("预览已更换，请重新打开");
    let result: { status: number; type: string; body: string };
    if (grant.manifest) {
      let resourcePath: string;
      try { resourcePath = previewPath(path) || grant.manifest.entry; }
      catch { throw new BadRequestException('预览路径无效'); }
      const resource = grant.manifest.resources.find(item => item.path === resourcePath || item.path === resourcePath.replace(/\/$/, '') + '/index.html');
      if (!resource) return reply.code(404).type('text/plain').send('页面或资源不可用');
      const fullPath = [grant.manifest.root, resource.path].filter(Boolean).join('/');
      const root = taskWorkspaceRoot(this.config.dataDir, task);
      const data = local ? await this.localCall(task, 'preview_resource', { path: fullPath, hash: resource.hash }) : { body: (await new LocalSnapshots(storage.servicePath(this.config.dataDir,'project-preview-cache')).get(task.workspace_id || task.id, root, fullPath, resource.hash, 8 * 1024 * 1024))?.toString('base64') };
      if (data.body == null) throw new BadRequestException('网站资源快照不可用');
      result = { status: 200, type: resource.type, body: data.body };
    } else result = local ? await this.localCall(task, "preview_fetch", { previewId: grant.previewId, path }) : await this.workspaces.preview(task, "/" + path);
    let bytes = Buffer.from(result.body, "base64");
    if (result.type.includes("text/html")) {
      const html = previewHtml(bytes.toString("utf8"), prefix) + previewBridge();
      bytes = Buffer.from(html);
    } else if (result.type.includes('text/css')) bytes = Buffer.from(previewCss(bytes.toString('utf8'), prefix));
    else if (result.type.includes('javascript')) bytes = Buffer.from(previewScript(bytes.toString('utf8'), prefix));
    const source = new URL("http://" + req.headers.host).host + prefix;
    reply.header(
      "Content-Security-Policy",
      "sandbox allow-scripts allow-downloads; default-src 'none'; script-src 'unsafe-inline' " +
        source +
        " blob:; style-src 'unsafe-inline' " +
        source +
        "; img-src " +
        source +
        " data: blob:; font-src " +
        source +
        " data:; media-src " + source + " data: blob:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'",
    );
    reply
      .header("Cache-Control", "no-store")
      .header("X-Content-Type-Options", "nosniff")
      .header("Referrer-Policy", "no-referrer");
    reply.removeHeader('Access-Control-Allow-Credentials');
    if (req.headers.origin === "null")
      reply.header("Access-Control-Allow-Origin", "null");
    return reply
      .code(local && result.status === 404 ? 404 : result.status >= 200 && result.status < 300 ? result.status : 502)
      .type(result.type)
      .send(bytes);
  }
}
