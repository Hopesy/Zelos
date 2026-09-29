import { Controller, Get, Inject, Param, Req } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { AgentResources } from "./agent-resources.js";
import { TasksService } from "./tasks.js";
import { WorkspaceCatalog } from "./workspace-catalog.js";
import { Database } from "./database.js";

@Controller("api")
export class AgentResourcesController {
  constructor(@Inject(AgentResources) private resources: AgentResources, @Inject(TasksService) private tasks: TasksService, @Inject(WorkspaceCatalog) private catalog: WorkspaceCatalog, @Inject(Database) private db: Database) {}
  @Get("workspaces/:id/resources") async workspace(@Req() req: any, @Param("id") id: string) {
    await this.catalog.get(req.user.id, id);
    return (await this.resources.snapshot({ id: randomUUID(), owner_id: req.user.id, workspace_id: id }, "resource-preview")).metadata;
  }
  @Get("tasks/:id/resources") async task(@Req() req: any, @Param("id") id: string) {
    await this.tasks.get(req.user.id, id);
    const row = await this.db.one("SELECT data FROM events WHERE task_id=$1 AND type='resources_ready' ORDER BY id DESC LIMIT 1", [id]);
    return row?.data || null;
  }
  @Get("tasks/:id/resources/preview") async preview(@Req() req: any, @Param("id") id: string) {
    const task = await this.tasks.get(req.user.id, id, true);
    return (await this.resources.snapshot(task, "resource-preview")).metadata;
  }
}
