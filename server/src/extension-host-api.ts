import { BadRequestException, ConflictException, Body, Controller, Get, Inject, Param, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { TasksService } from './tasks.js';
import { Database } from './database.js';
import { ExtensionHost, editorInput } from './extension-host.js';
import {ModelsService} from './models.js';
import {requireContextIdle} from './agent-context-state.js';
import {thinkingLevelSchema} from './agent-policy.js';
import {AgentService} from './agent.js';
import {ModelAccounts} from './model-accounts.js';
import {sessionModelCatalog} from './session-model.js';

@Controller('api/tasks/:id')
export class ExtensionHostController {
  constructor(@Inject(TasksService) private tasks: TasksService, @Inject(Database) private db: Database, @Inject(ExtensionHost) private host: ExtensionHost,@Inject(ModelsService)private models:ModelsService,@Inject(AgentService)private agent:AgentService,@Inject(ModelAccounts)private accounts:ModelAccounts) {}
  private async publishModels(owner:string,id:string,runtime:ReturnType<AgentService['modelRuntime']>){const catalog=await sessionModelCatalog(runtime,this.agent.runtimeSettings(id));await this.db.query('UPDATE tasks SET model_catalog=$2 WHERE id=$1 AND owner_id=$3',[id,JSON.stringify(catalog),owner]);return catalog;}
  private async requireModelIdle(owner:string,id:string){const task=await this.tasks.get(owner,id,true);if(['running','queued','waiting'].includes(task.status))throw new ConflictException('请等待当前执行结束后调整模型账号或刷新目录');await requireContextIdle(this.db,id);}
  @Post('model-login')async loginModel(@Req()req:any,@Param('id')id:string,@Body()body:unknown){
    await this.requireModelIdle(req.user.id,id);const input=z.object({provider:z.string().min(1).max(200),type:z.enum(['oauth','api_key'])}).strict().safeParse(body);if(!input.success)throw new BadRequestException('供应商登录参数无效');
    const runtime=this.agent.modelRuntime(id);if(input.data.provider==='zelos'||!runtime.getProvider(input.data.provider))throw new BadRequestException('该供应商在当前会话中不可用');
    return this.accounts.start(req.user.id,input.data.provider,input.data.type,runtime,async()=>{await this.publishModels(req.user.id,id,runtime);});
  }
  @Post('model-catalog/refresh')async refreshModels(@Req()req:any,@Param('id')id:string){await this.requireModelIdle(req.user.id,id);const runtime=this.agent.modelRuntime(id),result=await runtime.refresh({allowNetwork:true,signal:AbortSignal.timeout(30000)});return {...await this.publishModels(req.user.id,id,runtime),warning:result.errors.size?'部分供应商未能更新，已保留上次模型列表':undefined};}
  @Get('model-catalog')async modelCatalog(@Req()req:any,@Param('id')id:string){await this.tasks.get(req.user.id,id,true);const row=await this.db.one('SELECT model_catalog FROM tasks WHERE id=$1',[id]);return {...row.model_catalog,available:this.host.catalog(id).available};}
  @Get('model-accounts')async modelAccounts(@Req()req:any,@Param('id')id:string){await this.tasks.get(req.user.id,id,true);const row=await this.db.one('SELECT model_catalog FROM tasks WHERE id=$1',[id]);return this.accounts.list(req.user.id,row.model_catalog?.providers||[],this.host.catalog(id).available);}
  @Post('model-selection')async selectModel(@Req()req:any,@Param('id')id:string,@Body()body:unknown){
    await this.tasks.get(req.user.id,id,true);const input=z.object({provider:z.string().min(1).max(200),model:z.string().min(1).max(200),thinkingLevel:thinkingLevelSchema.optional()}).strict().safeParse(body);
    if(!input.success)throw new BadRequestException('模型选择无效');
    const selected=await this.models.require(req.user.id,input.data.model,input.data.thinkingLevel,input.data.provider,id);
    await this.db.transaction(async tx=>{await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[req.user.id]);await requireContextIdle(tx,id);
      const changed=await tx.query("UPDATE tasks SET model=$2,model_provider=$3,thinking_level=$4,updated=now() WHERE id=$1 AND status NOT IN ('running','queued','waiting') RETURNING id",[id,selected.model,input.data.provider,selected.options?.thinkingLevel||'high']);if(!changed.rows.length)throw new ConflictException('请等待当前执行结束后切换模型');
      await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'model_selection',$2)",[id,JSON.stringify({model:selected.model,provider:input.data.provider,thinkingLevel:selected.options?.thinkingLevel||'high'})]);});
    return this.tasks.get(req.user.id,id,true);
  }
  @Get('extension-commands') async commands(@Req() req: any, @Param('id') id: string) {
    await this.tasks.get(req.user.id, id, true);
    const row=await this.db.one('SELECT plugin_bootstrap FROM tasks WHERE id=$1',[id]),{previous:preserved,...operation}=row.plugin_bootstrap||{};
    const live = {...this.host.catalog(id),operation}; if (live.available) return live;
    const previous = await this.db.one("SELECT data FROM events WHERE task_id=$1 AND type='extension_commands' ORDER BY id DESC LIMIT 1", [id]);
    return { ...live, ...(previous ? { commands: previous.data.commands, version: previous.data.version } : {}) };
  }
  @Post('extensions/prepare')prepare(@Req()req:any,@Param('id')id:string){return this.tasks.preparePlugins(req.user.id,id);}
  @Post('extension-completions') async complete(@Req() req: any, @Param('id') id: string, @Body() body: unknown) {
    await this.tasks.get(req.user.id, id, true);
    const input = z.object({ text: z.string().max(256000), caret: z.number().int().nonnegative().max(256000), force: z.boolean().optional() }).safeParse(body);
    if (!input.success || input.data.caret > input.data.text.length) throw new BadRequestException('补全位置无效');
    try { return await this.host.complete(id, input.data.text, input.data.caret, AbortSignal.timeout(10000), input.data.force); }
    catch (error: any) { throw new BadRequestException(error.name === 'TimeoutError' ? '插件补全超时，请重试' : error.message || '插件补全失败'); }
  }
  @Post('extension-editor') async editor(@Req() req: any, @Param('id') id: string, @Body() body: unknown) {
    await this.tasks.get(req.user.id, id, true);
    const input = editorInput.safeParse(body); if (!input.success) throw new BadRequestException('输入框状态无效');
    return this.host.sync(id, input.data);
  }
}

@Controller('api/workspaces/:id/plugins')
export class PluginReadinessController{
 constructor(@Inject(TasksService)private tasks:TasksService){}
 @Post('prepare')prepare(@Req()req:any,@Param('id')id:string,@Body()body:unknown){const input=z.object({idempotencyKey:z.uuid()}).strict().safeParse(body);if(!input.success)throw new BadRequestException('加载请求无效');return this.tasks.prepareWorkspacePlugins(req.user.id,id,input.data.idempotencyKey);}
}
