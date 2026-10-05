import { Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { Config } from "./config.js";
import { Database } from "./database.js";
import { DeviceExecution } from "./device-execution.js";
import { WorkspacesService } from "./workspaces.js";
import { taskWorkspaceRoot } from "./workspace-catalog.js";
import { requireActiveWorkspace } from "./workspace-lifecycle.js";
import { workspacePath } from "./workspace.js";
import { compileWorkspaceResources, readWorkspaceResources } from "./workspace-resources.js";

@Injectable()
export class AgentResources {
  constructor(@Inject(Config) private config: Config, @Inject(Database) private db: Database, @Inject(DeviceExecution) private devices: DeviceExecution, @Inject(WorkspacesService) private workspaces: WorkspacesService) {}
  async snapshot(task: { id: string; owner_id: string; workspace_id?: string | null }, runId: string, signal?: AbortSignal) {
    const workspace = await requireActiveWorkspace(this.db, task.owner_id, task.workspace_id);
    const desktop = workspace?.execution_target === "desktop";
    const raw = desktop
      ? await this.devices.call(task.owner_id, { id: randomUUID(), taskId: task.id, workspaceId: task.workspace_id!, runId, tool: "workspace_resources", args: {}, deadline: Date.now() + 30000 }, signal)
      : await this.workspaces.withFrozenFiles(task, () => readWorkspaceResources(path => workspacePath(taskWorkspaceRoot(this.config.dataDir, task), path), signal, this.config.localRuntime ? this.config.home : undefined));
    return compileWorkspaceResources(raw, desktop ? "desktop" : "cloud");
  }
}
