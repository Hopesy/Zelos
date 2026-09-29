import "reflect-metadata";
import { Module } from "@nestjs/common";
import { APP_GUARD, NestFactory } from "@nestjs/core";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import cookie from "@fastify/cookie";
import multipart from "@fastify/multipart";
import fastifyStatic from "@fastify/static";
import { resolve } from "node:path";
import { existsSync } from "node:fs";
import { Config } from "./config.js";
import { Database } from "./database.js";
import { AuthGuard, AuthService } from "./auth.js";
import { ApiController } from "./api.js";
import { ModelsService } from "./models.js";
import { MemoriesService } from "./memories.js";
import { ProjectsService } from "./projects.js";
import { FilesService } from "./files.js";
import { DocumentsService } from "./documents.js";
import { OfficeService } from "./office.js";
import { AgentService } from "./agent.js";
import { TasksService } from "./tasks.js";
import { SchedulesService } from "./schedules.js";
import { ExtensionsController } from "./extensions-api.js";
import { ServicesService } from "./services.js";
import { WebToolsService } from "./web-tools.js";
import { OcrService } from "./ocr.js";
import { PdfService } from "./pdf.js";
import { SandboxService } from "./sandbox.js";
import { MediaService } from "./media.js";
import { JobsService } from "./jobs.js";
import { TeamsService } from "./teams.js";
import { UsageService } from "./usage.js";
import { TeamsController } from "./teams-api.js";
import { ExtensionTools } from "./extension-tools.js";
import { MemorySuggestionsService } from "./memory-suggestions.js";
import { MemorySuggestionsController } from "./memory-suggestions-api.js";
import { ActivityService } from "./activity.js";
import { ActivityController } from "./activity-api.js";
import { DocumentIndexService } from "./document-index.js";
import { SkillPackagesController, SkillPackagesService } from './skill-packages.js';
import { WorkspacesService } from './workspaces.js';
import { WorkspaceController } from './workspace-api.js';
import { WorkspaceCatalog, WorkspaceCatalogController } from './workspace-catalog.js';
import { ConversationBranchesController, ConversationBranchesService } from './conversation-branches.js';
import { ArtifactsController, ArtifactShares } from './artifacts.js';
import { DeviceExecution, DevicesController } from './device-execution.js';
import { OfficePreviews, OfficePreviewsController } from './office-previews.js';
import { McpService, McpController } from './mcp.js';
import { TaskReceipts, TaskReceiptsController } from './task-receipts.js';
import { AgentResources } from './agent-resources.js';
import { AgentResourcesController } from './agent-resources-api.js';
import { AgentContext } from './agent-context.js';
import { AgentContextController } from './agent-context-api.js';

@Module({
  controllers: [
    AgentContextController,
    AgentResourcesController,
    TaskReceiptsController,
    OfficePreviewsController,
    McpController,
    DevicesController,
    ArtifactsController,
    WorkspaceCatalogController,
    ConversationBranchesController,
    SkillPackagesController,
    WorkspaceController,
    ActivityController,
    ApiController,
    ExtensionsController,
    TeamsController,
    MemorySuggestionsController,
  ],
  providers: [
    AgentContext,
    AgentResources,
    TaskReceipts,
    OfficePreviews,
    DeviceExecution,
    ArtifactShares,
    WorkspaceCatalog,
    ConversationBranchesService,
    SkillPackagesService,
    WorkspacesService,
    DocumentIndexService,
    ActivityService,
    MemorySuggestionsService,
    TeamsService,
    UsageService,
    Config,
    Database,
    AuthService,
    ModelsService,
    MemoriesService,
    ProjectsService,
    FilesService,
    DocumentsService,
    OfficeService,
    AgentService,
    McpService,
    TasksService,
    SchedulesService,
    ServicesService,
    WebToolsService,
    OcrService,
    PdfService,
    SandboxService,
    MediaService,
    JobsService,
    ExtensionTools,
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AppModule {}
export async function createApp(quiet = false) {
  const adapter = new FastifyAdapter({
    bodyLimit: 3 * 1024 * 1024,
    requestTimeout: 30000,
    trustProxy: false,
  });
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    adapter,
    { logger: quiet ? false : ["log", "warn", "error"] },
  );
  const config = app.get(Config),
    server = adapter.getInstance();
  await server.register(cookie);
  await server.register(multipart);
  app.enableCors({ origin: config.origins, credentials: true });
  server.addHook("onResponse", async (request, reply) => {
    const user = (request as any).user;
    if (
      !user ||
      !["POST", "PATCH", "DELETE"].includes(request.method) ||
      reply.statusCode >= 400 || request.routeOptions.url === "/api/schedules/preview"
    )
      return;
    const resource =
      request.url.match(
        /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i,
      )?.[0] || null;
    await app
      .get(Database)
      .query(
        "INSERT INTO audit_log(owner_id,action,resource_id,details) VALUES($1,$2,$3,$4)",
        [
          user.id,
          request.method +
            " " +
            (request.routeOptions.url || request.url.split("?")[0]),
          resource,
          JSON.stringify({ status: reply.statusCode }),
        ],
      )
      .catch(() => {});
  });
  const attempts = new Map<string, { count: number; reset: number }>();
  server.addHook("onRequest", async (request, reply) => {
    reply
      .header("X-Content-Type-Options", "nosniff")
      .header("Referrer-Policy", "same-origin");
    if (
      !["GET", "HEAD", "OPTIONS"].includes(request.method) &&
      request.headers.origin
    ) {
      const sameOrigin = `${request.protocol}://${request.headers.host}`;
      if (
        !config.origins.includes(request.headers.origin) &&
        request.headers.origin !== sameOrigin
      )
        return reply.code(403).send({ message: "请求来源不受信任" });
    }
    if (
      request.method === "POST" &&
      /^\/api\/auth\/(login|register|recover|recovery-code|password)(\?|$)/.test(request.url)
    ) {
      const now = Date.now();
      for (const [key, entry] of attempts)
        if (entry.reset <= now) attempts.delete(key);
      const entry = attempts.get(request.ip) || {
        count: 0,
        reset: now + 60000,
      };
      entry.count++;
      attempts.set(request.ip, entry);
      if (entry.count > 10)
        return reply
          .code(429)
          .send({ message: "尝试过于频繁，请一分钟后重试" });
    }
  });
  const webRoot = resolve(process.env.WEB_DIST || "../web/dist");
  if (existsSync(resolve(webRoot, "index.html")))
    await server.register(fastifyStatic, {
      root: webRoot,
      prefix: "/",
      wildcard: true,
    });
  app.enableShutdownHooks();
  await app.init();
  app.get(DeviceExecution).attach(server.server);
  await server.ready();
  return app;
}
