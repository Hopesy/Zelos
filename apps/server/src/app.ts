import "reflect-metadata";
import { Module } from "@nestjs/common";
import { APP_GUARD, APP_FILTER, NestFactory } from "@nestjs/core";
import { StorageErrorsFilter } from './storage-errors-filter.js';
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import cookie from "@fastify/cookie";
import multipart from "@fastify/multipart";
import { resolve } from "node:path";
import { existsSync } from "node:fs";
import { Config } from "./config.js";
import { StorageMaintenanceService } from './storage-maintenance-service.js';
import { Database } from "./database.js";
import { AuthGuard, AuthService } from "./auth.js";
import { AuthEmail } from './auth-email.js';
import { ApiController } from "./api.js";
import { ModelsService } from "./models.js";
import { ModelAccounts } from './model-accounts.js';
import { ModelAccountsController } from './model-accounts-api.js';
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
import { UsageService } from "./usage.js";
import { UsageController } from "./usage-api.js";
import { ExtensionTools } from "./extension-tools.js";
import { MemorySuggestionsService } from "./memory-suggestions.js";
import { MemorySuggestionsController } from "./memory-suggestions-api.js";
import { ActivityService } from "./activity.js";
import { ActivityController } from "./activity-api.js";
import { DocumentIndexService } from "./document-index.js";
import { SkillPackagesService } from './skill-packages.js';
import { SkillPackagesController } from './skill-packages-api.js';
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
import { AgentResourceRefresh } from './agent-resource-refresh.js';
import { AgentContext } from './agent-context.js';
import { AgentContextController } from './agent-context-api.js';
import { ToolResults } from './tool-results.js';
import { ToolResultsController } from './tool-results-api.js';
import { CommandLogs } from './command-logs.js';
import { CommandLogsController } from './command-logs-api.js';
import { ComposerContextController } from './composer-context-api.js';
import { ConversationArchive, ConversationArchiveController } from './conversation-archive.js';
import { ConversationShares, ConversationSharesController } from './conversation-shares.js';
import { ExtensionHost } from './extension-host.js';
import { ExtensionHostController,PluginReadinessController } from './extension-host-api.js';
import {FileCheckpointService,FileCheckpointsController} from './file-checkpoints-api.js';
import {ExtensionSessionActions} from './extension-session-actions.js';
import {PluginPackages} from './plugin-packages.js';
import {PluginPackagesController} from './plugin-packages-api.js';
import {LlamaModels} from './llama-models.js';
import {LlamaModelsController} from './llama-models-api.js';
import {CodemodeOutputs} from './codemode-outputs.js';
import {CodemodeOutputsController} from './codemode-outputs-api.js';
import { AssistantStore } from './assistant-store.js';
import { AssistantController } from './assistant.js';
import { TaskAttempts } from './task-attempts.js';
import {AssistantBrowser,AssistantBrowserController} from './assistant-browser.js';
import {AssistantSubscriptions,AssistantSubscriptionsController} from './assistant-subscriptions.js';
import { A2AController } from './a2a-api.js';
import { A2AService } from './a2a-service.js';
import { A2AActivity } from './a2a-activity.js';
import { A2AAuth } from './a2a-auth.js';
import { ServiceResources } from './service-resources.js';
import { ServiceResourcesController } from './service-resources-api.js';

@Module({
  controllers: [
    ServiceResourcesController,
    A2AController,
    AssistantBrowserController,
    AssistantSubscriptionsController,
    AssistantController,
    CodemodeOutputsController,
    LlamaModelsController,
    PluginPackagesController,
    FileCheckpointsController,
    ModelAccountsController,
    ExtensionHostController,
    PluginReadinessController,
    ConversationArchiveController,
    ConversationSharesController,
    ComposerContextController,
    CommandLogsController,
    ToolResultsController,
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
    UsageController,
    MemorySuggestionsController,
  ],
  providers: [
    StorageMaintenanceService,
    ServiceResources,
    A2AService,
    A2AActivity,
    A2AAuth,
    AssistantBrowser,
    AssistantSubscriptions,
    TaskAttempts,
    AssistantStore,
    CodemodeOutputs,
    LlamaModels,
    PluginPackages,
    ExtensionSessionActions,
    FileCheckpointService,
    ModelAccounts,
    ExtensionHost,
    ConversationArchive,
    ConversationShares,
    CommandLogs,
    ToolResults,
    AgentResourceRefresh,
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
    UsageService,
    Config,
    Database,
    AuthService,
    AuthEmail,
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
    { provide: APP_FILTER, useClass: StorageErrorsFilter },
  ],
})
export class AppModule {}
export async function createApp(quiet = false, options: { headless?: boolean } = {}) {
  const adapter = new FastifyAdapter({
    bodyLimit: 3 * 1024 * 1024,
    requestTimeout: 30000,
    // Trust only explicitly configured proxy addresses; never trust arbitrary X-Forwarded-For.
    trustProxy: process.env.TRUST_PROXY?.split(',').map(value=>value.trim()).filter(Boolean) || false,
  });
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    adapter,
    { logger: quiet ? false : ["log", "warn", "error"],rawBody:true, ...(options.headless ? { abortOnError: false } : {}) },
  );
  const config = app.get(Config),
    server = adapter.getInstance();
  // Nest RouteConfig is Fastify's config metadata. Promote the bounded parser
  // limit before registration so imports use the route's declared capacity.
  server.addHook('onRoute', route => {
    const bodyLimit = (route.config as { bodyLimit?: number } | undefined)?.bodyLimit;
    if (bodyLimit !== undefined) route.bodyLimit = bodyLimit;
  });
  await server.register(cookie);
  await server.register(multipart);
  app.enableCors({ origin: config.origins, credentials: true });
  const a2a = app.get(A2AService);
  server.addHook('onRequest', (request, _reply, done) => {
    if (request.url.startsWith('/api/a2a') || request.url.startsWith('/.well-known/agent-card.json'))
      return a2a.withOrigin(`${request.protocol}://${request.headers.host}`, done);
    done();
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
      /^\/api\/auth\/(login|register|recover|recovery-code|password|email-code|email-recover|email\/verify|email\/verification-code)(\?|$)/.test(request.url)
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
    await server.register((await import('@fastify/static')).default, {
      root: webRoot,
      prefix: "/",
      wildcard: true,
    });
  if (!options.headless) app.enableShutdownHooks();
  if (options.headless) app.get(TasksService).deferQueueStart();
  await app.init();
  if (!options.headless) app.get(DeviceExecution).attach(server.server);
  await server.ready();
  return app;
}
