import { SkillPackagesService } from './skill-packages.js';
import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Req,
  Res,
  Param,
  Body,
  Header,
  Query,
  Inject,
  BadRequestException,
  ConflictException,
} from "@nestjs/common";
import type { FastifyReply } from "fastify";
import { createReadStream } from './guarded-fs.mjs';
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { AuthService, Public, type Request } from "./auth.js";
import { Database } from "./database.js";
import { desktopActivity } from './desktop-activity.js';
import { ModelsService, modelProviders } from "./models.js";
import { subtaskModelSchema } from './subtask-model.js';
import { MemoriesService } from "./memories.js";
import { ProjectsService } from "./projects.js";
import { FilesService } from "./files.js";
import { TasksService } from "./tasks.js";
import { projectRunRequest } from './project-runs.js';
import {projectJsonSchemas} from './project-contracts.js';
import { SchedulesService } from "./schedules.js";
import { agentPolicySchema, modelOptionsSchema, thinkingLevelSchema } from "./agent-policy.js";
import { availableTaskScenes, matchingSceneSkills } from './task-scenes.js';
import {AgentService} from './agent.js';
import { AgentResources } from './agent-resources.js';
import { builtinSkillNames } from './builtin-skills.js';
import { imageProfile } from './image-profile.js';
import { serverBuild } from './build-info.js';
import { resourceChoicesSchema } from './resource-request.js';
import {accountStorageStatus} from './storage-account-status.mjs';

const str = (max = 200) => z.string().trim().min(1).max(max);
function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success)
    throw new BadRequestException(
      result.error.issues
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join("; ")
        .slice(0, 600),
    );
  return result.data;
}
// Authenticate the stored password; creation rules do not apply retroactively.
const currentPassword = z.string().min(1).max(128);
const credentials = z.object({
  email: z
    .email()
    .max(200)
    .transform((x) => x.toLowerCase()),
  password: currentPassword,
});
const account = credentials.extend({
  password: z.string().min(10).max(128),
  name: str(60).default("Zelos 用户"),
  code: z.string().regex(/^\d{6}$/).optional(),
});
const project = z.object({
  version: z.number().int().min(0).optional(),
  title: str(120),
  description: z.string().max(2000).default(""),
  instructions: z.string().max(12000).optional(),

});
const task = z.object({
  resourceChoices: resourceChoicesSchema.optional(),
  prompt: str(256000),
  model: str(200).optional(),
  thinkingLevel: thinkingLevelSchema.optional(),
  projectId: z.uuid().optional(),
  workspaceId: z.uuid().optional(),
  executionTarget: z.literal('cloud').optional(),
  permissionMode: z.enum(["default", "full", "plan"]).optional(),
  scene: z.object({ id: str(80), templateId: str(80).optional() }).strict().optional(),
  fileIds: z.array(z.uuid()).max(100).default([]),
  idempotencyKey: str(150).optional(),
  extensionCommand: z.string().regex(/^[^\s/\x00-\x1f]{1,128}$/u).optional(),
});
const memory = z.object({
  content: str(500),
  projectId: z.uuid().nullable().optional(),
  enabled: z.boolean().default(true),
});
const schedule = z.object({
  name: str(120),
  prompt: str(256000),
  frequency: z.enum(["单次", "每天", "工作日", "每周", "每月"]),
  weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7).optional(),
  monthDay: z.number().int().min(1).max(31).optional(),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  timezone: str(80).default("Asia/Shanghai"),
  enabled: z.boolean().default(true),
  projectId: z.uuid().optional(),
  workspaceId: z.uuid().optional(),
});
const prefs = z.object({
  subtaskModel: subtaskModelSchema.nullable().optional(),
  agent: agentPolicySchema.optional(),
  theme: z.enum(["light", "dark"]).optional(),
  replyStyle: z.enum(["default", "concise", "professional", "friendly", "detailed", "creative"]).optional(),
  processDisplay: z.enum(["concise", "detailed"]).optional(),
  linkOpenMode: z.enum(["auto", "browser", "internal"]).optional(),
  clientNotifications: z.boolean().optional(),
  notificationSound: z.enum(["none", "lively", "sunny", "calm"]).optional(),
  scene: str(30).optional(),
  language: str(40).optional(),
  fontSize: z.number().int().min(12).max(24).optional(),
  customInstructions: z.string().max(12000).optional(),
  nickname: str(60).optional(),
  role: z.string().max(200).optional(),
  autoStart: z.boolean().optional(),
  autoSkills: z.boolean().optional(),
  memory: z.boolean().optional(),
  memorySuggestions: z.boolean().optional(),
  sandbox: z.boolean().optional(),
  backup: z.boolean().optional(),
  maxMode: z.boolean().optional(),
  favorites: z.array(str(200)).max(500).optional(),
});

@Controller("api")
export class ApiController {
  @Get('storage/status') async storageStatus(@Req() req:Request){
    const [storage,references,waiting]=await Promise.all([
      accountStorageStatus(this.db.config.dataDir,req.user.id),
      this.db.one(`SELECT COUNT(*) AS links,COUNT(DISTINCT r.file_id) AS files,COUNT(DISTINCT r.task_id) AS tasks FROM task_file_references r JOIN tasks t ON t.id=r.task_id WHERE t.owner_id=$1`,[req.user.id]),
      this.db.rows(`SELECT id,title,agent_state->'storageWait' AS wait,COUNT(*) OVER() AS total FROM tasks WHERE owner_id=$1 AND status='queued' AND stop_requested_at IS NULL AND agent_state->'storageWait'->>'status'='waiting' ORDER BY created,id LIMIT 20`,[req.user.id]),
    ]);
    return {...storage,taskReferences:Object.fromEntries(Object.entries(references||{}).map(([key,value])=>[key,Number(value)])),
      waitingTasks:{total:Number(waiting[0]?.total||0),items:waiting.map(({total,...task})=>task)}};
  }
  constructor(
    @Inject(AuthService) private auth: AuthService,
    @Inject(Database) private db: Database,
    @Inject(ModelsService) private models: ModelsService,
    @Inject(MemoriesService) private memories: MemoriesService,
    @Inject(ProjectsService) private projects: ProjectsService,
    @Inject(FilesService) private files: FilesService,
    @Inject(TasksService) private tasks: TasksService,
    @Inject(SchedulesService) private schedules: SchedulesService,
    @Inject(AgentService) private agent:AgentService,
    @Inject(AgentResources) private resources: AgentResources,
    @Inject(SkillPackagesService) private skillPackages: SkillPackagesService,
  ) {}
  @Public() @Get("health") async health() {
    await this.db.query("SELECT 1");
    return { ok: true, service: "Zelos", version: process.env.ZELOS_VERSION || "0.1.0", imageProfile: imageProfile(), build: serverBuild() };
  }
  @Get('desktop/activity') async desktopActivity(@Req() req: Request, @Query('deviceId') deviceId?: string) {
    if (deviceId !== undefined && !/^[0-9a-f-]{36}$/i.test(deviceId)) throw new BadRequestException('设备标识无效');
    return desktopActivity(this.db, { owner: req.user.id, deviceId });
  }
  @Public() @Get("auth/status") status() {
    return this.auth.status();
  }
  @Public() @Post("auth/register") async register(
    @Body() body: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const v = parse(account, body);
    return this.auth.issue(
      await this.auth.register(v.email, v.password, v.name, v.code),
      reply,
    );
  }
  @Public() @Post("auth/login") async login(
    @Body() body: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const v = parse(credentials, body);
    return this.auth.issue(await this.auth.login(v.email, v.password), reply);
  }
  @Get("auth/me") me(@Req() req: Request) {
    return req.user;
  }
  @Public() @Post('auth/email-code') emailCode(@Req() req: Request, @Body() body: unknown) {
    const v = parse(z.object({email:credentials.shape.email,purpose:z.enum(['register','recover'])}),body);
    return this.auth.requestEmailCode(v.email,v.purpose,req.ip);
  }
  @Public() @Post('auth/email-recover') recoverByEmail(@Body() body: unknown) {
    const v = parse(z.object({email:credentials.shape.email,code:z.string().regex(/^\d{6}$/),password:account.shape.password}),body);
    return this.auth.recoverByEmail(v.email,v.code,v.password);
  }
  @Get('auth/email') emailStatus(@Req() req: Request) { return this.auth.emailStatus(req.user); }
  @Post('auth/email/verification-code') emailVerificationCode(@Req() req: Request) { return this.auth.requestEmailVerification(req.user,req.ip); }
  @Post('auth/email/verify') verifyEmail(@Req() req: Request, @Body() body: unknown) {
    return this.auth.verifyEmail(req.user,parse(z.object({code:z.string().regex(/^\d{6}$/)}),body).code);
  }
  @Post("tasks/:id/answer") answer(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    const value = parse(z.object({ questionId: z.uuid(), answer: z.string().min(1).max(8000).refine(value => !!value.trim(), '答复不能为空') }), body);
    return this.tasks.answer(req.user.id, parse(z.uuid(), id), value.questionId, value.answer);
  }
  @Get("auth/recovery-code") recoveryStatus(@Req() req: Request) { return this.auth.recoveryStatus(req.user); }
  @Post("auth/recovery-code") recoveryCode(@Req() req: Request, @Body() body: unknown) {
    const value = parse(z.object({ password: currentPassword }), body);
    return this.auth.recoveryCode(req.user, value.password);
  }
  @Public() @Post("auth/recover") recover(@Body() body: unknown) {
    const value = parse(z.object({ email: z.email().toLowerCase(), code: z.string().min(10).max(100), password: z.string().min(10).max(128) }), body);
    return this.auth.recover(value.email, value.code, value.password);
  }
  @Post("auth/password") password(
    @Req() req: Request,
    @Body() body: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const value = parse(
      z.object({
        oldPassword: currentPassword,
        newPassword: z.string().min(10).max(128),
      }),
      body,
    );
    return this.auth.changePassword(
      req.user,
      value.oldPassword,
      value.newPassword,
      reply,
    );
  }
  @Public() @Post("auth/logout") logout(
    @Req() req: Request,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    return this.auth.logout(req.cookies.zelos_session, reply);
  }
  @Patch("settings") async settings(
    @Req() req: Request,
    @Body() body: unknown,
  ) {
    const settings = parse(prefs, body);
    const saved=await this.db.one(
      "UPDATE users SET settings=settings || $2::jsonb,name=COALESCE($3,name) WHERE id=$1 RETURNING id,email,name,settings",
      [req.user.id, JSON.stringify(settings), settings.nickname || null],
    );
    if(settings.agent)this.agent.applyPolicy(req.user.id,saved.settings.agent);
    await this.models.publishConfiguration(req.user.id);
    return saved;
  }
  @Get("models") model(@Req() req: Request) {
    return this.models.public(req.user.id);
  }
  @Post('models/thinking-levels') thinkingLevels(@Req() req:Request,@Body() body:unknown){
    return this.models.thinkingLevels(req.user.id,parse(z.object({provider:z.enum(modelProviders),model:z.string().min(1).max(200),accountProvider:z.string().min(1).max(200).optional()}).strict(),body));
  }
  @Get('model-profiles') modelProfiles(@Req() req:Request) { return this.models.profiles.list(req.user.id); }
  @Post('model-profiles') captureModelProfile(@Req() req:Request,@Body() body:unknown) {
    const value=parse(z.object({name:z.string().min(1).max(64),expectedRevision:z.number().int().min(0).max(2147483646)}).strict(),body);
    return this.models.captureProfile(req.user.id,value.name,value.expectedRevision);
  }
  @Patch('model-profiles/default') defaultModelProfile(@Req() req:Request,@Body() body:unknown) {
    return this.models.profiles.setDefault(req.user.id,parse(z.object({name:z.string().min(1).max(64).nullable()}).strict(),body).name);
  }
  @Post('models/key/reveal')
  @Header('Cache-Control','no-store')
  revealModelKey(@Req() req:Request,@Body() body:unknown){
    return this.models.revealKey(req.user.id,parse(z.object({provider:z.enum(modelProviders),baseUrl:z.url().max(1000)}).strict(),body));
  }
  @Post('models/cli-configuration')
  @Header('Cache-Control','no-store')
  cliModelConfiguration(@Req() req:Request) { return this.models.cliConfiguration(req.user.id); }
  @Patch("models/thinking") setModelThinking(@Req() req: Request, @Body() body: unknown) {
    return this.models.setThinking(req.user.id, parse(z.object({ thinkingLevel: thinkingLevelSchema }).strict(), body).thinkingLevel);
  }
  @Post("models/test") testModel(@Req() req: Request) {
    return this.models.test(req.user.id);
  }
  @Get("memories") listMemories(@Req() req: Request) {
    return this.memories.list(req.user.id);
  }
  @Post("memories") createMemory(@Req() req: Request, @Body() body: unknown) {
    return this.memories.create(req.user.id, parse(memory, body));
  }
  @Patch("memories/:id") updateMemory(
    @Req() req: Request,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.memories.update(req.user.id, id, parse(memory, body));
  }
  @Delete("memories/:id") deleteMemory(
    @Req() req: Request,
    @Param("id") id: string,
  ) {
    return this.memories.remove(req.user.id, id);
  }
  @Post("models") saveModel(@Req() req: Request, @Body() body: unknown) {
    return this.models.save(
      req.user.id,
      parse(
        z.object({
          provider: z.enum(modelProviders),
          model: z.string().trim().max(200).default(""),
          modelIds: z.array(str(200)).max(5000).optional(),
          baseUrl: z.url().max(1000),
          apiKey: z.string().trim().max(2000).default(""),
          headers: z.record(z.string(), z.string()).optional(),
          options: modelOptionsSchema.optional(),
        }),
        body,
      ),
    );
  }
  @Post("models/discover") discoverModels(@Req() req: Request, @Body() body: unknown) {
    return this.models.discover(req.user.id, parse(z.object({
      provider: z.enum(modelProviders),
      baseUrl: z.url().max(1000),
      apiKey: z.string().trim().max(2000).default(""),
      headers: z.record(z.string(), z.string()).optional(),
    }), body));
  }
  @Get("projects") listProjects(@Req() req: Request) {
    return this.projects.list(req.user.id);
  }
  @Post("projects") createProject(@Req() req: Request, @Body() body: unknown) {
    return this.projects.create(req.user.id, parse(project, body) as any);
  }
  @Get("projects/:id") getProject(
    @Req() req: Request,
    @Param("id") id: string,
  ) {
    return this.projects.get(req.user.id, id);
  }
  @Patch("projects/:id") editProject(
    @Req() req: Request,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.projects.update(
      req.user.id,
      id,
      parse(project.partial(), body),
    );
  }
  @Delete("projects/:id") deleteProject(
    @Req() req: Request,
    @Param("id") id: string,
  ) {
    return this.projects.remove(req.user.id, id);
  }
  @Public() @Get('task-scenes') async taskScenes(@Req() req: Request) { const user=await this.auth.current(req.cookies.zelos_session);return availableTaskScenes(this.db,user?.id); }
  @Patch('task-scenes/:id/favorite') async favoriteScene(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    const { favorite } = parse(z.object({ favorite: z.boolean() }).strict(), body);
    const taskScenes=await availableTaskScenes(this.db,req.user.id);
    if (!taskScenes.some(scene => scene.id === id)) throw new BadRequestException('场景已不可用，请刷新后重试');
    return this.db.transaction(async tx => {
      const row = (await tx.query('SELECT settings FROM users WHERE id=$1 FOR UPDATE', [req.user.id])).rows[0];
      const stored = Array.isArray(row.settings.sceneFavorites) ? row.settings.sceneFavorites : [];
      const selected = new Set<string>(stored.filter((value: unknown) => taskScenes.some(scene => scene.id === value)));
      if (favorite) selected.add(id); else selected.delete(id);
      const favorites = [...selected];
      await tx.query("UPDATE users SET settings=jsonb_set(settings,'{sceneFavorites}',$2::jsonb) WHERE id=$1", [req.user.id, JSON.stringify(favorites)]);
      return { favorites };
    });
  }
  @Get('task-scenes/skills') async sceneSkills(@Req() req: Request, @Query('workspaceId') workspaceId?: string) {
    const taskScenes=await availableTaskScenes(this.db,req.user.id);
    const rows = await this.db.rows('SELECT name FROM skills WHERE owner_id=$1 AND enabled=true', [req.user.id]);
    const workspace = workspaceId ? await this.resources.snapshot({ id: randomUUID(), owner_id: req.user.id, workspace_id: parse(z.uuid(), workspaceId) }, 'scene-preview') : null;
    const names = [...new Set([...rows.map(row => row.name), ...(workspace?.metadata.skills.map(skill => skill.name) || [])])];
    return Object.fromEntries(taskScenes.map(scene => [scene.id, matchingSceneSkills(scene, [...new Set([...names, ...(scene.provider?scene.skills:(scene.requiredSkills || []).filter(name => (builtinSkillNames as readonly string[]).includes(name)))])])]));
  }
  @Get("tasks") listTasks(@Req() req: Request) {
    return this.tasks.list(req.user.id);
  }
  @Post("tasks") createTask(@Req() req: Request, @Body() body: unknown) {
    return this.tasks.create(req.user.id, parse(task, body));
  }
  @Get("tasks/:id") getTask(@Req() req: Request, @Param("id") id: string) {
    return this.tasks.detail(req.user.id, id);
  }
  @Get('tasks/:id/subtasks') subtasks(@Req() req: Request, @Param('id') id: string) { return this.tasks.subtasks(req.user.id,id); }
  @Get('tasks/:id/project-delivery') projectDelivery(@Req() req: Request,@Param('id') id:string) { return this.tasks.projectDelivery(req.user.id,id); }
  @Get('contracts/projects') projectContracts(){return projectJsonSchemas();}
  @Get('tasks/:id/project-manifest') projectManifest(@Req() req:Request,@Param('id') id:string) {return this.tasks.projectManifest(req.user.id,id);}
  @Get('tasks/:id/project-output') projectOutput(@Req() req:Request,@Param('id') id:string) {return this.tasks.projectOutput(req.user.id,id);}
  @Post('tasks/:id/project-output') exportProjectOutput(@Req() req:Request,@Param('id') id:string) {return this.tasks.exportProjectOutput(req.user.id,id);}
  @Get('tasks/:id/project-output/:name') async projectOutputDocument(@Req() req:Request,@Res() reply:FastifyReply,@Param('id') id:string,@Param('name') name:string) {
    const controller=new AbortController(),close=()=>controller.abort();reply.raw.once('close',close);
    try{const value=await this.tasks.projectOutputDocument(req.user.id,id,name,controller.signal);
      reply.header('Content-Type',name==='archive.zip'?'application/zip':name.endsWith('.json')?'application/json; charset=utf-8':'text/plain; charset=utf-8')
        .header('Cache-Control','private, no-store').header('Content-Disposition',`attachment; filename="${name}"`);
      return reply.send(value);
    }catch(error){reply.raw.off('close',close);throw error;}
  }
  @Get('tasks/:id/project-archive') async projectArchive(@Req() req:Request,@Res() reply:FastifyReply,@Param('id') id:string) {
    const controller=new AbortController(),close=()=>controller.abort();reply.raw.once('close',close);
    try {
      const stream=await this.tasks.projectArchive(req.user.id,id,controller.signal);
      reply.header('Content-Type','application/zip').header('Cache-Control','private, no-store')
        .header('Content-Disposition',`attachment; filename="project-${id}.zip"`);
      return reply.send(stream);
    }catch(error){reply.raw.off('close',close);throw error;}
  }
  @Post('tasks/:id/project-runs') rerunProject(@Req() req: Request,@Param('id') id:string,@Body() body:unknown) { return this.tasks.rerunProject(req.user.id,id,parse(projectRunRequest,body)); }
  @Get('tasks/:id/agent-messages') agentMessages(@Req() req: Request, @Param('id') id: string,
    @Query('before') before?: string, @Query('limit') limit?: string,
    @Query('questionsOnly') questionsOnly?: string, @Query('unresolvedOnly') unresolvedOnly?: string) {
    return this.tasks.agentMessages(req.user.id, id, {
      before: before === undefined ? undefined : parse(z.uuid(), before),
      limit: parse(z.coerce.number().int().min(1).max(100), limit ?? 20),
      questionsOnly: parse(z.enum(['true','false']), questionsOnly ?? 'false') === 'true',
      unresolvedOnly: parse(z.enum(['true','false']), unresolvedOnly ?? 'false') === 'true',
    });
  }
  @Get('tasks/:id/subtasks/:childId/activity') subtaskActivity(@Req() req: Request, @Param('id') id: string, @Param('childId') childId: string, @Query('after') after?: string) {
    return this.tasks.subtaskActivity(req.user.id,id,childId,parse(z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER),after || 0));
  }
  @Patch("tasks/:id") editTask(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    const value = parse(z.object({ title: str(200).optional(), archived: z.boolean().optional(), pinned: z.boolean().optional() })
      .strict().refine(value => value.title !== undefined || value.archived !== undefined || value.pinned !== undefined, '请选择要修改的任务信息'), body);
    return this.tasks.update(req.user.id, id, value);
  }
  @Post("tasks/:id/messages") followup(
    @Req() req: Request,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const v = parse(task, body);
    return this.tasks.followup(req.user.id, id, v.prompt, v.fileIds, v.permissionMode, v.model, v.thinkingLevel, v.extensionCommand, v.scene, v.resourceChoices);
  }
  @Patch('tasks/:id/thinking') setTaskThinking(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    return this.tasks.setThinking(req.user.id, id, parse(z.object({ thinkingLevel: thinkingLevelSchema }).strict(), body).thinkingLevel);
  }
  @Post("tasks/:id/cancel") cancelTask(
    @Req() req: Request,
    @Param("id") id: string,
  ) {
    return this.tasks.cancel(req.user.id, id);
  }
  @Post("tasks/:id/resume") resumeTask(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    const value = parse(z.object({ idempotencyKey: z.uuid(), permissionMode: z.enum(['default', 'full', 'plan']).optional() }), body);
    return this.tasks.resume(req.user.id, id, value.idempotencyKey, value.permissionMode);
  }
  @Post("tasks/:id/steer") steerTask(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    const value = parse(z.object({ prompt: str(256000), mode: z.enum(["steer", "followUp"]), idempotencyKey: z.uuid(), fileIds: z.array(z.uuid()).max(100).default([]), extensionCommand: z.string().optional(), resourceChoices: resourceChoicesSchema.optional() }), body);
    if (value.extensionCommand) throw new ConflictException('请等待当前回答结束后再执行插件指令');
    return this.tasks.steer(req.user.id, id, value.prompt, value.mode, value.idempotencyKey, value.fileIds, value.resourceChoices);
  }
  @Get("tasks/:id/inputs") inputs(@Req() req: Request, @Param("id") id: string) { return this.tasks.inputs(req.user.id, id); }
  @Patch("tasks/:id/inputs/:key") editInput(@Req() req: Request, @Param("id") id: string, @Param("key") key: string, @Body() body: unknown) {
    const value = parse(z.object({ version: z.number().int().positive(), prompt: str(256000), mode: z.enum(["steer", "followUp"]) }), body);
    return this.tasks.changeInput(req.user.id, id, parse(z.uuid(), key), value.version, value);
  }
  @Delete("tasks/:id/inputs/:key") cancelInput(@Req() req: Request, @Param("id") id: string, @Param("key") key: string, @Body() body: unknown) {
    const value = parse(z.object({ version: z.number().int().positive() }), body);
    return this.tasks.changeInput(req.user.id, id, parse(z.uuid(), key), value.version);
  }
  @Delete("tasks/:id") deleteTask(
    @Req() req: Request,
    @Param("id") id: string,
  ) {
    return this.tasks.remove(req.user.id, id);
  }
  @Get("tasks/:id/events") async stream(
    @Req() req: Request,
    @Res() reply: FastifyReply,
    @Param("id") id: string,
    @Query("after") after?: string,
  ) {
    await this.tasks.get(req.user.id, id);
    let cursor = Number(req.headers["last-event-id"] || after || 0);
    if (!Number.isSafeInteger(cursor) || cursor < 0)
      throw new BadRequestException("无效的事件游标");
    reply.hijack();
    const headers = Object.fromEntries(
      Object.entries(reply.getHeaders())
        .filter(([, value]) => value !== undefined)
        .map(([key, value]) => [
          key,
          Array.isArray(value) ? value.join(", ") : String(value),
        ]),
    );
    reply.raw.writeHead(200, {
      ...headers,
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    reply.raw.write(": connected\n\n");
    let busy = false,
      closed = false;
    const send = async () => {
      if (busy || closed) return;
      busy = true;
      try {
        const events = await this.tasks.events(req.user.id, id, cursor);
        for (const event of events) {
          if (closed) break;
          reply.raw.write(
            `id: ${event.id}\nevent: task\ndata: ${JSON.stringify(event)}\n\n`,
          );
          cursor = Number(event.id);
        }
      } catch {
        reply.raw.end();
        cleanup();
      } finally {
        busy = false;
      }
    };
    const timer = setInterval(() => void send(), 250),
      heartbeat = setInterval(() => {
        if (!closed) reply.raw.write(": heartbeat\n\n");
      }, 15000);
    const cleanup = () => {
      closed = true;
      clearInterval(timer);
      clearInterval(heartbeat);
    };
    reply.raw.on("close", cleanup);
    void send();
  }
  @Get("files") listFiles(@Req() req: Request) {
    return this.files.list(req.user.id);
  }
  @Post("files") async upload(
    @Req() req: Request,
    @Query("projectId") projectId?: string,
  ) {
    if (projectId) await this.projects.get(req.user.id, projectId);
    const file = await req.file({
      limits: { fileSize: 20 * 1024 * 1024, files: 1, fields: 0 },
    });
    if (!file) throw new BadRequestException("请选择文件");
    return this.files.put(req.user.id, file.filename, await file.toBuffer(), {
      projectId,
    });
  }
  @Get("files/:id/content") content(
    @Req() req: Request,
    @Param("id") id: string,
  ) {
    return this.files.content(req.user.id, id);
  }
  @Get("files/:id/download") async download(
    @Req() req: Request,
    @Param("id") id: string,
    @Res() reply: FastifyReply,
  ) {
    const file = await this.files.get(req.user.id, id);
    return reply
      .header("Content-Type", "application/octet-stream")
      .header(
        "Content-Disposition",
        `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      )
      .header("X-Content-Type-Options", "nosniff")
      .send(file.device_id ? await this.files.bytes(req.user.id, id) : createReadStream(file.path));
  }
  @Get("schedules") listSchedules(@Req() req: Request) {
    return this.schedules.list(req.user.id);
  }
  @Post("schedules/preview") previewSchedule(@Body() body: unknown) {
    return this.schedules.preview(
      parse(
        schedule.pick({
          frequency: true,
          time: true,
          date: true,
          timezone: true,
          weekdays: true,
          monthDay: true,
        }),
        body,
      ),
    );
  }
  @Post("schedules/:id/run") runSchedule(
    @Req() req: Request,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.schedules.runNow(
      req.user.id,
      id,
      parse(z.object({ idempotencyKey: z.uuid() }), body).idempotencyKey,
    );
  }
  @Post("schedules") createSchedule(
    @Req() req: Request,
    @Body() body: unknown,
  ) {
    return this.schedules.save(req.user.id, parse(schedule, body));
  }
  @Patch("schedules/:id") editSchedule(
    @Req() req: Request,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.schedules.save(req.user.id, parse(schedule, body), id);
  }
  @Post("schedules/:id/toggle") toggleSchedule(
    @Req() req: Request,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.schedules.toggle(
      req.user.id,
      id,
      parse(z.object({ enabled: z.boolean() }), body).enabled,
    );
  }
  @Delete("schedules/:id") removeSchedule(
    @Req() req: Request,
    @Param("id") id: string,
  ) {
    return this.schedules.remove(req.user.id, id);
  }
  @Get("skills") listSkills(@Req() req: Request) {
    return this.db.rows(
      "SELECT id,name,instructions,kind,enabled,(package_path IS NOT NULL OR jsonb_array_length(package_files)>0) AS native FROM skills WHERE owner_id=$1 ORDER BY created",
      [req.user.id],
    );
  }
  @Post("skills") async saveSkill(@Req() req: Request, @Body() body: unknown) {
    const v = parse(
      z.object({
        name: str(120),
        instructions: str(12000),
        kind: z.enum(["skill", "expert"]).default("skill"),
        enabled: z.boolean().default(true),
      }),
      body,
    );
    const saved = await this.db.one(
      "INSERT INTO skills(id,owner_id,name,instructions,kind,enabled) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(owner_id,name) DO UPDATE SET instructions=$4,kind=$5,enabled=$6 WHERE skills.package_files='[]'::jsonb AND skills.package_path IS NULL RETURNING id,name,instructions,kind,enabled",
      [randomUUID(), req.user.id, v.name, v.instructions, v.kind, v.enabled],
    );
    if (!saved) throw new BadRequestException('已存在同名原生技能包，请在技能包入口更新或使用其他名称');
    return saved;
  }
  @Delete("skills/:id") async removeSkill(
    @Req() req: Request,
    @Param("id") id: string,
  ) {
    return this.skillPackages.remove(req.user.id,id);
  }
}
