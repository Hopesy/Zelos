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
} from "@nestjs/common";
import type { FastifyReply } from "fastify";
import { randomBytes, createHash, randomUUID } from "node:crypto";
import { Public, type Request } from "./auth.js";
import { WorkspacesService } from "./workspaces.js";
import { TasksService } from "./tasks.js";
import { Database } from "./database.js";
import { DeviceExecution } from "./device-execution.js";
import { previewHtml } from "./executor/previews.js";
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
type Ticket = {
  taskId: string;
  viewer: string;
  sessionHash: string;
  expires: number;
  previewId?: string;
};
@Controller("api/tasks/:id/workspace")
export class WorkspaceController {
  private tickets = new Map<string, Ticket>();
  constructor(
    @Inject(WorkspacesService) private workspaces: WorkspacesService,
    @Inject(TasksService) private tasks: TasksService,
    @Inject(Database) private db: Database,
    @Inject(DeviceExecution) private devices: DeviceExecution,
  ) {}
  private async local(task: any) {
    const space = task.workspace_id && await this.db.one("SELECT execution_target FROM workspace_catalog WHERE id=$1", [task.workspace_id]);
    return space?.execution_target === "desktop";
  }
  private localCall(task: any, tool: string, args: any = {}) {
    return this.devices.call(task.owner_id, { id: randomUUID(), taskId: task.id, runId: "workspace-preview", workspaceId: task.workspace_id, tool, args, deadline: Date.now() + 15000 });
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
  @Post("ticket") async ticket(@Req() req: Request, @Param("id") id: string) {
    const task = await this.tasks.get(req.user.id, id);
    let previewId: string | undefined;
    if (await this.local(task)) {
      const status = await this.localCall(task, "preview_status");
      if (!status.previewId) throw new BadRequestException("本机预览已停止，请让 Agent 重新启动");
      previewId = status.previewId;
    }
    const now = Date.now();
    for (const [key, ticket] of this.tickets)
      if (ticket.expires <= now) this.tickets.delete(key);
    const previous = [...this.tickets].filter(
      ([, t]) => t.viewer === req.user.id,
    );
    while (previous.length >= 8) this.tickets.delete(previous.shift()![0]);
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
    });
    return {
      url: "/api/tasks/" + id + "/workspace/preview/" + token + "/",
      expires,
    };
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
    if (local && !grant.previewId) throw new UnauthorizedException("预览已更换，请重新打开");
    const result = local ? await this.localCall(task, "preview_fetch", { previewId: grant.previewId, path }) : await this.workspaces.preview(task, "/" + path);
    let bytes = Buffer.from(result.body, "base64");
    if (result.type.includes("text/html")) {
      const html = previewHtml(bytes.toString("utf8"), prefix);
      bytes = Buffer.from(html);
    }
    const source = new URL("http://" + req.headers.host).host + prefix;
    reply.header(
      "Content-Security-Policy",
      "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' " +
        source +
        " blob:; style-src 'unsafe-inline' " +
        source +
        "; img-src " +
        source +
        " data: blob:; font-src " +
        source +
        " data:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'",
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
