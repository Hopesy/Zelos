import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { TasksService } from '../tasks.js';
import { Database } from '../database.js';
import { Config } from '../config.js';
import { AgentService } from '../agent.js';
import { WorkspacesService } from '../workspaces.js';
import { SandboxService } from '../sandbox.js';
import { ModelsService } from '../models.js';
import { ModelAccounts } from '../model-accounts.js';
import { FilesService } from '../files.js';
import { ProjectsService } from '../projects.js';
import { DocumentsService } from '../documents.js';
import { DeviceExecution } from '../device-execution.js';
import { OfficeService } from '../office.js';
import { MemoriesService } from '../memories.js';
import { ExtensionTools } from '../extension-tools.js';
import { McpService } from '../mcp.js';
import { AgentResources } from '../agent-resources.js';
import { SkillPackagesService } from '../skill-packages.js';
import { ToolResults } from '../tool-results.js';
import { CommandLogs } from '../command-logs.js';
import { CodemodeOutputs } from '../codemode-outputs.js';
import { ExtensionHost } from '../extension-host.js';
import { UsageService } from '../usage.js';
import { ExtensionSessionActions } from '../extension-session-actions.js';
import { PluginPackages } from '../plugin-packages.js';
import { AuthService } from '../auth.js';
import { AuthEmail } from '../auth-email.js';
import { AssistantStore } from '../assistant-store.js';
import { AssistantBrowser } from '../assistant-browser.js';
import { ActivityService } from '../activity.js';
import { WorkspaceCatalog } from '../workspace-catalog.js';
import { TaskAttempts } from '../task-attempts.js';
import { TaskReceipts } from '../task-receipts.js';
import { ServiceResources } from '../service-resources.js';

/** Same persistent task engine and local executor, assembled without a web server. */
@Module({ providers: [
  TasksService, Database, Config, AgentService, WorkspacesService, SandboxService, ModelsService, ModelAccounts, FilesService, ProjectsService, DocumentsService, DeviceExecution, OfficeService, MemoriesService, McpService, AgentResources, SkillPackagesService, ToolResults, CommandLogs, CodemodeOutputs, ExtensionHost, UsageService, ExtensionSessionActions, PluginPackages, AuthService, AssistantStore, AssistantBrowser, ActivityService, WorkspaceCatalog, TaskAttempts, TaskReceipts, ServiceResources,
  { provide: ExtensionTools, useValue: { create: () => [] } },
  // Login/configuration use the shared desktop service. Local sessions only need
  // AuthService's revocation observer; no account registration or email delivery.
  { provide: AuthEmail, useValue: { enabled: false } },
] })
class CliRuntimeModule {}

export async function createCliRuntime() {
  return NestFactory.createApplicationContext(CliRuntimeModule, { logger: false, abortOnError: false });
}
