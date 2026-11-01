import { BadRequestException, Body, Controller, Get, Inject, Param, Post, Req } from "@nestjs/common";
import { z } from 'zod';
import { AgentResourceRefresh } from './agent-resource-refresh.js';
import { randomUUID } from "node:crypto";
import { AgentResources } from "./agent-resources.js";
import { TasksService } from "./tasks.js";
import { WorkspaceCatalog } from "./workspace-catalog.js";
import { Database } from "./database.js";
import { builtinSkillChoices } from './builtin-skills.js';

@Controller("api")
export class AgentResourcesController {
  constructor(@Inject(AgentResources) private resources: AgentResources, @Inject(TasksService) private tasks: TasksService, @Inject(WorkspaceCatalog) private catalog: WorkspaceCatalog, @Inject(Database) private db: Database,
    @Inject(AgentResourceRefresh) private refresh: AgentResourceRefresh) {}
  @Get('resource-choices') async choices(@Req() req: any) {
    const skills = await this.db.rows("SELECT name,instructions AS description,(package_path IS NOT NULL OR package_files<>'[]'::jsonb) AS native FROM skills WHERE owner_id=$1 AND enabled=true ORDER BY name", [req.user.id]);
    return { skills: [...skills, ...builtinSkillChoices.filter(item => !skills.some(skill => skill.name === item.name))] };
  }
  @Get('tasks/:id/resources/status') async status(@Req() req: any, @Param('id') id: string) {
    return this.refresh.status(await this.tasks.get(req.user.id, id));
  }
  @Post('tasks/:id/resources/refresh') async request(@Req() req: any, @Param('id') id: string, @Body() body: unknown) {
    const value = z.object({ idempotencyKey: z.uuid() }).strict().safeParse(body);
    if (!value.success) throw new BadRequestException('刷新请求标识无效');
    return this.refresh.request(await this.tasks.get(req.user.id, id, true), value.data.idempotencyKey);
  }
  @Post('tasks/:id/resources/cancel') async cancel(@Req() req: any, @Param('id') id: string, @Body() body: unknown) {
    const value = z.object({ id: z.uuid() }).strict().safeParse(body);
    if (!value.success) throw new BadRequestException('刷新请求标识无效');
    return this.refresh.cancel(await this.tasks.get(req.user.id, id, true), value.data.id);
  }
  @Get("workspaces/:id/resources") async workspace(@Req() req: any, @Param("id") id: string) {
    await this.catalog.get(req.user.id, id);
    const resources = (await this.resources.snapshot({ id: randomUUID(), owner_id: req.user.id, workspace_id: id }, "resource-preview")).metadata;
    const skills = await this.db.rows("SELECT name,instructions AS description FROM skills WHERE owner_id=$1 AND enabled=true AND (package_path IS NOT NULL OR package_files<>'[]'::jsonb) ORDER BY name", [req.user.id]);
    const available = [...resources.skills, ...skills.map(skill => ({ ...skill, native: true }))];
    return { ...resources, skills: available.filter((skill, index) => available.findIndex(other => other.name === skill.name) === index) };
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
