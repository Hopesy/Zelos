import { coreImage, imageProfile } from './image-profile.js';
import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Req,
  Res,
  Body,
  Param,
  Inject,
  BadRequestException,
} from "@nestjs/common";
import type { FastifyReply } from "fastify";
import { createReadStream } from './guarded-fs.mjs';
import { extname } from "node:path";
import { z } from "zod";
import type { Request } from "./auth.js";
import { ServicesService, serviceKinds } from "./services.js";
import { SandboxService } from "./sandbox.js";
import { JobsService, jobKinds } from "./jobs.js";
import { FilesService } from "./files.js";
import { WebToolsService } from "./web-tools.js";
const str = (max = 200) => z.string().trim().min(1).max(max);
export function valid<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success)
    throw new BadRequestException(
      result.error.issues
        .map((i) => i.path.join(".") + ": " + i.message)
        .join("; ")
        .slice(0, 500),
    );
  return result.data;
}
const serviceSchema = z.object({
  name: str(80),
  kind: z.enum(serviceKinds),
  baseUrl: z.url().max(1000),
  apiKey: z.string().trim().max(2000).default(""),
  model: z.string().trim().max(150).default(""),
  enabled: z.boolean().default(true),
  options: z.object({}).default({}),
});
export const jobSchema = z.object({
  taskId: z.uuid().optional(),
  kind: z.enum(jobKinds),
  request: z.object({
    idempotencyKey: str(150).optional(),
    serviceId: z.uuid().optional(),
    fileId: z.uuid().optional(),
    workspaceId: z.uuid().optional(),
    inputPath: str(240).optional(),
    prompt: z.string().max(32000).default(""),
    title: z.string().max(150).optional(),
    language: z
      .enum(["chi_sim", "eng", "python", "javascript", "shell"])
      .optional(),
    format: z.enum(["pdf", "docx", "xlsx", "pptx"]).optional(),
    url: z.url().max(2000).optional(),
    voice: str(80).optional(),
    size: z
      .enum(["1024x1024", "1536x1024", "1024x1536", "1280x720", "720x1280"])
      .optional(),
    seconds: z.enum(["4", "8", "12"]).optional(),
    actions: z
      .array(
        z.discriminatedUnion("type", [
          z.object({ type: z.literal("click"), selector: str(300) }),
          z.object({
            type: z.literal("fill"),
            selector: str(300),
            value: z.string().max(1000),
          }),
          z.object({ type: z.literal("scroll") }),
        ]),
      )
      .max(10)
      .optional(),
  }),
});
@Controller("api")
export class ExtensionsController {
  constructor(
    @Inject(ServicesService) private services: ServicesService,
    @Inject(SandboxService) private sandbox: SandboxService,
    @Inject(JobsService) private jobs: JobsService,
    @Inject(FilesService) private files: FilesService,
    @Inject(WebToolsService) private web: WebToolsService,
  ) {}
  @Get("services") list(@Req() req: Request) {
    return this.services.list(req.user.id);
  }
  @Post("services") create(@Req() req: Request, @Body() body: unknown) {
    return this.services.save(req.user.id, valid(serviceSchema, body));
  }
  @Patch("services/:id") update(
    @Req() req: Request,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.services.save(req.user.id, valid(serviceSchema, body), id);
  }
  @Delete("services/:id") remove(@Req() req: Request, @Param("id") id: string) {
    return this.services.remove(req.user.id, id);
  }
  @Get("capabilities") async capabilities(@Req() req: Request) {
    const configs = await this.services.list(req.user.id);
    return {
      sandbox: await this.sandbox.status(),
      services: serviceKinds.map((kind) => ({
        kind,
        configured: configs.some((c) => c.kind === kind && c.enabled),
      })),
      ocr: !coreImage(),
      pdf: !coreImage(),
      imageProfile: imageProfile(),
    };
  }
  @Get("jobs") listJobs(@Req() req: Request) {
    return this.jobs.list(req.user.id);
  }
  @Post("jobs") createJob(@Req() req: Request, @Body() body: unknown) {
    const value = valid(jobSchema, body);
    return this.jobs.create(
      req.user.id,
      value.kind,
      value.request,
      value.taskId,
    );
  }
  @Get("jobs/:id") getJob(@Req() req: Request, @Param("id") id: string) {
    return this.jobs.get(req.user.id, id);
  }
  @Get("tasks/:id/jobs") taskJobs(
    @Req() req: Request,
    @Param("id") id: string,
  ) {
    return this.jobs.list(req.user.id, id);
  }
  @Post("jobs/:id/retry") retry(
    @Req() req: Request,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const value = valid(
      z.object({ allowResubmit: z.boolean().default(false) }),
      body || {},
    );
    return this.jobs.retry(req.user.id, id, value.allowResubmit);
  }
  @Post("jobs/:id/cancel") cancel(
    @Req() req: Request,
    @Param("id") id: string,
  ) {
    return this.jobs.cancel(req.user.id, id);
  }
  @Post("jobs/:id/resume") resume(
    @Req() req: Request,
    @Param("id") id: string,
  ) {
    return this.jobs.resume(req.user.id, id);
  }
  @Post("web/search") search(@Req() req: Request, @Body() body: unknown) {
    return this.web.search(
      req.user.id,
      valid(z.object({ query: str(500) }), body).query,
    );
  }
  @Post("web/read") read(@Req() req: Request, @Body() body: unknown) {
    return this.web.read(req.user.id, valid(z.object({ url: z.url().max(2000) }), body).url);
  }
  @Get("files/:id/preview") async preview(
    @Req() req: Request,
    @Param("id") id: string,
    @Res() reply: FastifyReply,
  ) {
    const file = await this.files.get(req.user.id, id);
    const type: Record<string, string> = {
      ".png": "image/png",
      ".jpg": "image/jpeg",
      ".jpeg": "image/jpeg",
      ".gif": "image/gif",
      ".webp": "image/webp",
      ".mp3": "audio/mpeg",
      ".wav": "audio/wav",
      ".ogg": "audio/ogg",
      ".webm": "audio/webm",
      ".m4a": "audio/mp4",
      ".mp4": "video/mp4",
      ".pdf": "application/pdf",
    };
    const mime = type[extname(file.name).toLowerCase()];
    if (!mime) throw new BadRequestException("此格式不支持媒体预览");
    return reply
      .header("Content-Type", mime)
      .header(
        "Content-Disposition",
        `inline; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      )
      .header("Cache-Control", "private, no-store")
      .header("Content-Security-Policy", "default-src 'none'; sandbox")
      .send(file.device_id ? await this.files.bytes(req.user.id, id) : createReadStream(file.path));
  }
}
