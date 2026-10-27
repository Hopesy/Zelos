import {
  BadRequestException,
  ConflictException,
  Body,
  Controller,
  Get,
  Inject,
  OnApplicationBootstrap,
  OnModuleDestroy,
  Post,
  Query,
  Req,
  Res,
} from "@nestjs/common";
import { z } from "zod";
import { AssistantStore } from "./assistant-store.js";
import { Database } from "./database.js";
import { TasksService } from "./tasks.js";
import { AuthService } from "./auth.js";
import { revokeAssistantAuthorization } from "./assistant-authorization.js";
import { responsibilityInput, followupInput } from './assistant-work.js';
import type { FastifyReply } from 'fastify';
import {AssistantBrowser} from './assistant-browser.js';
import { resourceChoicesSchema } from './resource-request.js';
const messageSchema = z
  .object({
    prompt: z.string().trim().min(1).max(100000),
    idempotencyKey: z.uuid(),
    fileIds: z.array(z.uuid()).max(100).optional(),
    resourceChoices: resourceChoicesSchema.optional(),
    permissionMode: z.enum(["default", "full", "plan"]).optional(),
    model: z.string().min(1).max(200).optional(),
    thinkingLevel: z.enum(["low", "medium", "high", "xhigh", "max"]).optional(),
  })
  .strict();
const actionSchema = z
  .object({
    action: z.enum([
      "pause",
      "resume",
      "disable",
      "stop_task",
      "cancel_wakeup",
    ]),
    id: z.uuid().optional(),
    version: z.number().int().positive().optional(),
  })
  .strict();

@Controller("api/assistant")
export class AssistantController
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private timer?: ReturnType<typeof setInterval>;
  private pending?: Promise<unknown>;
  private unwatch?: () => void;
  private lastTick?:string;
  private dispatchError=false;
  constructor(
    @Inject(AssistantStore) private store: AssistantStore,
    @Inject(Database) private db: Database,
    @Inject(TasksService) private tasks: TasksService,
    @Inject(AuthService) private auth: AuthService,
    @Inject(AssistantBrowser) private browser:AssistantBrowser,
  ) {}
  onApplicationBootstrap() {
    this.unwatch = this.auth.onRevoked(async (owner, reason) => {
      if (reason !== "logout") await this.changeState(owner, "disabled");
    });
    this.timer = setInterval(() => {
      if (!this.pending)
        this.pending = this.store
          .tick()
          .then((ids) =>
            Promise.all(ids.map((id) => this.tasks.dispatchAssistantInput(id))),
          )
          .then(()=>{this.lastTick=new Date().toISOString();this.dispatchError=false;})
          .catch((error) => {this.dispatchError=true;console.error("Assistant events:", error.message);})
          .finally(() => {
            this.pending = undefined;
          });
    }, 1000);
    this.timer.unref();
  }
  async onModuleDestroy() {
    clearInterval(this.timer);
    this.unwatch?.();
    await this.pending;
  }
  @Get() get(@Req() req: any) {
    return this.store.get(req.user.id);
  }
  @Get('health') async health(@Req()req:any){
    const a=await this.store.get(req.user.id);if(!a)return {enabled:false};
    const events=await this.db.one("SELECT count(*)::int AS pending,min(created) AS oldest FROM assistant_events WHERE assistant_id=$1 AND state='pending'",[a.id]);
    const attempts=await this.db.one("SELECT count(*)::int AS expired FROM task_attempts x JOIN tasks t ON t.id=x.task_id WHERE t.assistant_id=$1 AND x.state='active' AND x.lease_until<=clock_timestamp()",[a.id]);
    const tasks=await this.db.rows('SELECT status,count(*)::int AS count FROM tasks WHERE assistant_id=$1 GROUP BY status',[a.id]);
    return {enabled:true,state:a.state,dispatcher:{healthy:!this.dispatchError&&!!this.lastTick&&Date.now()-Date.parse(this.lastTick)<10000,lastSuccess:this.lastTick},events,attempts,tasks};
  }
  @Post("initialize") initialize(@Req() req: any) {
    return this.store.initialize(req.user.id);
  }
  @Post("messages") async message(@Req() req: any, @Body() body: unknown) {
    const parsed = messageSchema.safeParse(body);
    if (!parsed.success)
      throw new BadRequestException("消息内容或提交标识无效");
    const result = await this.store.message(req.user.id, parsed.data);
    await this.tasks.dispatchAssistantInput(result.taskId);
    return result;
  }
  @Get("activity") activity(@Req() req: any, @Query("before") before?: string) {
    if (before && !z.uuid().safeParse(before).success)
      throw new BadRequestException("活动游标无效");
    return this.store.activity(req.user.id, before);
  }
  @Get('work') work(@Req() req:any,@Query('query') query?:string,@Query('offset') offset?:string){return this.store.work.list(req.user.id,query,undefined,offset===undefined?0:Number(offset));}
  @Post('work') async saveWork(@Req() req:any,@Body() body:unknown){
    const input=z.object({key:z.uuid(),value:responsibilityInput}).strict().safeParse(body);
    if(!input.success)throw new BadRequestException('持续事项内容无效');
    const result=await this.store.work.save(req.user.id,input.data.key,input.data.value);
    if(['paused','completed','cancelled'].includes(result.state)){
      const tasks=await this.db.rows("SELECT id FROM tasks WHERE owner_id=$1 AND responsibility_id=$2 AND status='running'",[req.user.id,result.id]);
      for(const task of tasks)await this.tasks.cancel(req.user.id,task.id);
    }
    return result;
  }
  @Post('followups') followup(@Req() req:any,@Body() body:unknown){
    const input=z.object({key:z.uuid(),value:followupInput}).strict().safeParse(body);
    if(!input.success)throw new BadRequestException('跟进时间无效');
    return this.store.work.followup(req.user.id,input.data.key,input.data.value);
  }
  @Post('followups/cancel') cancelFollowup(@Req() req:any,@Body() body:unknown){
    const input=z.object({id:z.uuid()}).strict().safeParse(body);
    if(!input.success)throw new BadRequestException('跟进标识无效');
    return this.store.work.cancelFollowup(req.user.id,input.data.id);
  }
  @Post('notes/forget') forget(@Req() req:any,@Body() body:unknown){
    const input=z.object({id:z.uuid(),version:z.number().int().positive()}).strict().safeParse(body);
    if(!input.success)throw new BadRequestException('工作记录标识无效');
    return this.store.work.forget(req.user.id,input.data.id,input.data.version);
  }
  @Get('events') async stream(@Req() req:any,@Res() reply:FastifyReply,@Query('after') after?:string){
    const assistant=await this.store.get(req.user.id);
    if(!assistant)throw new BadRequestException('请先打开助手');
    let cursor=Number(req.headers['last-event-id']||after||0);
    if(!Number.isSafeInteger(cursor)||cursor<0)throw new BadRequestException('活动游标无效');
    reply.hijack();reply.raw.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-cache, no-transform','X-Accel-Buffering':'no'});
    reply.raw.write(': connected\n\n');
    let closed=false,busy=false,revision='';
    const close=()=>{closed=true;clearInterval(timer);reply.raw.end();};
    const send=async()=>{
      if(closed||busy)return;busy=true;
      try{
        // A long-lived stream must not outlive the authenticated login.
        if(!await this.auth.current(req.cookies?.zelos_session)){close();return;}
        const rows=await this.db.rows('SELECT sequence,kind,task_id,created FROM assistant_events WHERE assistant_id=$1 AND sequence>$2 ORDER BY sequence LIMIT 100',[assistant.id,cursor]);
        for(const row of rows){if(closed)break;cursor=Number(row.sequence);reply.raw.write(`id: ${cursor}\nevent: activity\ndata: ${JSON.stringify(row)}\n\n`);}
        const snapshot=await this.db.one(`SELECT a.updated,a.state,a.memory_version,max(t.updated) AS task_updated FROM assistants a LEFT JOIN tasks t ON t.assistant_id=a.id WHERE a.id=$1 GROUP BY a.id`,[assistant.id]);
        const next=JSON.stringify(snapshot);
        if(!closed&&next!==revision){revision=next;reply.raw.write(`event: refresh\ndata: {}\n\n`);}
        else if(!closed)reply.raw.write(': heartbeat\n\n');
      }catch{close();}finally{busy=false;}
    };
    const timer=setInterval(()=>void send(),1500);timer.unref();
    reply.raw.on('close',()=>{closed=true;clearInterval(timer);});void send();
  }
  @Post("actions") async action(@Req() req: any, @Body() body: unknown) {
    const parsed = actionSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException("助手操作无效");
    const { action, id, version } = parsed.data,
      owner = req.user.id;
    if (["stop_task", "cancel_wakeup"].includes(action) && !id)
      throw new BadRequestException("请指定要操作的任务或跟进");
    if (action === "stop_task") {
      const task = await this.tasks.get(owner, id || "", true),
        assistant = await this.store.get(owner);
      if (
        !assistant ||
        task.assistant_id !== assistant.id ||
        task.kind !== "assistant_background"
      )
        throw new BadRequestException("任务不属于云端助手");
      await this.tasks.cancel(owner, task.id);
      return { ok: true };
    }
    if (action === "cancel_wakeup") {
      return this.store.cancelWakeup(owner, id!);
    }
    await this.changeState(
      owner,
      action === "resume"
        ? "active"
        : action === "pause"
          ? "paused"
          : "disabled",
      version,
    );
    return this.store.get(owner);
  }
  private async changeState(owner: string, state: string, version?: number) {
    const ids = await this.db.transaction(async (tx) => {
      await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
      const previous = (
        await tx.query("SELECT * FROM assistants WHERE owner_id=$1", [owner])
      ).rows[0];
      if (!previous) return [];
      if (previous.state === state)
        return state === "disabled"
          ? (
              await tx.query(
                "SELECT id FROM tasks WHERE assistant_id=$1 AND status IN ('queued','running','waiting')",
                [previous.id],
              )
            ).rows.map((row) => row.id)
          : [];
      if (version !== undefined && version !== previous.version)
        throw new ConflictException("助手状态已变化，请刷新后重试");
      if (
        state === "active" &&
        (
          await tx.query(
            "SELECT id FROM tasks WHERE assistant_id=$1 AND status='running' LIMIT 1",
            [previous.id],
          )
        ).rows.length
      )
        throw new ConflictException("助手正在停止执行，请稍后恢复");
      if (state === "disabled") {
        await revokeAssistantAuthorization(tx, owner);
        return (
          await tx.query(
            "SELECT id FROM tasks WHERE assistant_id=$1 AND status IN ('queued','running','waiting')",
            [previous.id],
          )
        ).rows.map((row) => row.id);
      }
      const assistant = (
        await tx.query(
          `UPDATE assistants SET state=$2,version=version+1,updated=now() WHERE owner_id=$1 RETURNING *`,
          [owner, state],
        )
      ).rows[0];
      if (state === "active") {
        await tx.query("UPDATE tasks SET assistant_version=$2,stop_requested_at=NULL WHERE id=$1", [
          assistant.main_task_id,
          assistant.authorization_version,
        ]);
        // Re-enabling the assistant never replays interrupted tools or old grants.
        await tx.query(
          "UPDATE tasks SET status='completed',error=NULL,agent_state=agent_state-'question' WHERE id=$1 AND status NOT IN ('queued','running')",
          [assistant.main_task_id],
        );
        return [];
      }
      return (
        await tx.query(
          "SELECT id FROM tasks WHERE assistant_id=$1 AND status IN ('queued','running','waiting')",
          [assistant.id],
        )
      ).rows.map((row) => row.id);
    });
    for (const id of ids) await this.tasks.cancel(owner, id);
    if(state!=='active')await this.browser.suspend(owner);
  }
}
