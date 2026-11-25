import { storage } from './storage.js';
import {BadRequestException,Body,ConflictException,Controller,Get,Inject,Injectable,Param,Post,Req,type OnApplicationBootstrap,type OnModuleDestroy} from '@nestjs/common';
import {randomUUID} from 'node:crypto';import {mkdir} from './guarded-fs.mjs';import {resolve} from 'node:path';import {z} from 'zod';
import {Database} from './database.js';import {Config} from './config.js';import {TasksService} from './tasks.js';import {WorkspacesService} from './workspaces.js';import {DeviceExecution} from './device-execution.js';import {taskWorkspaceRoot} from './workspace-catalog.js';import {FileCheckpoints} from './file-checkpoints.js';import {requireActiveWorkspace} from './workspace-lifecycle.js';
import {permissionDigest} from './tool-permissions.js';
import {reserveOwnedDirectoriesWrite} from './storage-owned-write.mjs';
import {storageAccountOwner} from './storage-account-index.mjs';
import {isolatedSubtask} from './subtask-workspace.js';

export const checkpointRequest=z.discriminatedUnion('action',[
 z.object({action:z.literal('capture'),label:z.string().trim().max(120).default('文件检查点'),idempotencyKey:z.uuid()}),
 z.object({action:z.literal('preview'),checkpointId:z.uuid(),idempotencyKey:z.uuid()}),
 z.object({action:z.literal('restore'),checkpointId:z.uuid(),version:z.string().regex(/^[a-f0-9]{64}$/),idempotencyKey:z.uuid()}),
]);
type Request=z.infer<typeof checkpointRequest>;
@Injectable()
export class FileCheckpointService implements OnApplicationBootstrap,OnModuleDestroy{
 private active=new Map<string,{controller:AbortController;done:Promise<void>}>();private closing=false;
 constructor(@Inject(Database)private db:Database,@Inject(Config)private config:Config,@Inject(WorkspacesService)private workspaces:WorkspacesService,@Inject(DeviceExecution)private devices:DeviceExecution){}
 async onApplicationBootstrap(){await this.db.query(`UPDATE tasks SET file_checkpoint_operation=file_checkpoint_operation||'{"status":"interrupted","error":"服务重启中断了文件操作，请先核对文件和恢复前检查点"}'::jsonb WHERE file_checkpoint_operation->>'status'='running'`);}
 async onModuleDestroy(){this.closing=true;for(const item of this.active.values())item.controller.abort();await Promise.allSettled([...this.active.values()].map(item=>item.done));}
 private async engine(task:any,args:any,signal?:AbortSignal){
  const workspace=task.workspace_id?await this.db.one('SELECT execution_target FROM workspace_catalog WHERE id=$1 AND owner_id=$2',[task.workspace_id,task.owner_id]):null;
  if(workspace?.execution_target==='desktop')return this.devices.call(task.owner_id,{id:args.idempotencyKey||randomUUID(),taskId:task.id,runId:args.idempotencyKey||'checkpoint-list',workspaceId:task.workspace_id,tool:'file_checkpoint',args,authorized:true,deadline:null},signal);
  const root=taskWorkspaceRoot(this.config.dataDir,task);await mkdir(root,{recursive:true});
  const historyId=task.workspace_id||task.id,workspaceId=task.workspace_id||(isolatedSubtask(task)?task.parent_task_id:task.id),historyPath=storage.userPath(this.config.dataDir,task.owner_id,'checkpoints',historyId);
  const budgetOwner=storageAccountOwner(this.config.dataDir,task.owner_id);
  const history=new FileCheckpoints(root,historyPath,task.owner_id+':'+historyId,(destination,request)=>reserveOwnedDirectoriesWrite(this.config.dataDir,{ownerId:budgetOwner,workspaceId,taskId:task.id},
   {...request,targetRoot:destination==='history'?historyPath:root,accountPaths:[storage.account(this.config.dataDir,task.owner_id)],workspacePaths:[storage.workspace(this.config.dataDir,task.owner_id,workspaceId),historyPath],taskPaths:[root,historyPath]}));
  if(args.action==='list')return history.list();
  return this.workspaces.withFrozenFiles(task,()=>args.action==='capture'?history.capture(args.label,args.idempotencyKey,signal):args.action==='preview'?history.preview(args.checkpointId,signal):history.restore(args.checkpointId,args.version,args.idempotencyKey,signal));
 }
 async list(task:any){const operation=(await this.db.one('SELECT file_checkpoint_operation FROM tasks WHERE id=$1',[task.id]))?.file_checkpoint_operation;return {checkpoints:await this.engine(task,{action:'list'}),operation:operation?.id?operation:null};}
 async status(task:any){return (await this.db.one('SELECT file_checkpoint_operation FROM tasks WHERE id=$1',[task.id]))?.file_checkpoint_operation||{};}
 async request(task:any,input:Request){
  if(this.closing)throw new ConflictException('服务正在关闭，请稍后重试');
  const decision=await this.db.transaction(async tx=>{
   await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[task.owner_id]);await requireActiveWorkspace(tx,task.owner_id,task.workspace_id);
   const duplicate=(await tx.query("SELECT data FROM events WHERE task_id=$1 AND type='file_checkpoint' AND data->>'id'=$2 ORDER BY id DESC LIMIT 1",[task.id,input.idempotencyKey])).rows[0]?.data;
   if(duplicate){if(permissionDigest(duplicate.request)!==permissionDigest(input))throw new ConflictException('文件操作标识已用于其他请求');return {operation:duplicate,duplicate:true};}
   const busy=(await tx.query(`SELECT id FROM tasks WHERE owner_id=$1 AND (id=$2 OR workspace_id=$3) AND (status='running' OR resource_refresh->>'status' IN ('running','cancelling') OR agent_state->'contextOperation'->>'status' IN ('running','cancelling','prepared') OR file_checkpoint_operation->>'status'='running') LIMIT 1`,[task.owner_id,task.id,task.workspace_id])).rows.length;
   const jobs=(await tx.query("SELECT id FROM integration_jobs WHERE owner_id=$1 AND status='running' AND (task_id=$2 OR request->>'workspaceId'=$3 OR task_id IN (SELECT id FROM tasks WHERE workspace_id=$3)) LIMIT 1",[task.owner_id,task.id,task.workspace_id])).rows.length;
   if(busy||jobs)throw new ConflictException('工作目录仍在使用，请等待执行结束后操作文件检查点');
   const operation={id:input.idempotencyKey,status:'running',request:input,startedAt:new Date().toISOString()};
   await tx.query('UPDATE tasks SET file_checkpoint_operation=$2 WHERE id=$1',[task.id,JSON.stringify(operation)]);await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'file_checkpoint',$2)",[task.id,JSON.stringify(operation)]);return {operation,duplicate:false};
  });
  if(!decision.duplicate){const controller=new AbortController(),operation:any=decision.operation;const done=(async()=>{
   try{operation.result=await this.engine(task,input,controller.signal);operation.status='completed';}
   catch(error:any){operation.status=controller.signal.aborted?'interrupted':'failed';operation.error=error instanceof Error?error.message:'文件检查点操作失败';if(/^STORAGE_/.test(error.code||''))operation.errorCode=error.code;}
   operation.finishedAt=new Date().toISOString();await this.db.transaction(async tx=>{await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[task.owner_id]);await tx.query("UPDATE tasks SET file_checkpoint_operation=$2 WHERE id=$1 AND file_checkpoint_operation->>'id'=$3",[task.id,JSON.stringify(operation),operation.id]);await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'file_checkpoint',$2)",[task.id,JSON.stringify(operation)]);});
  })().finally(()=>this.active.delete(operation.id));this.active.set(operation.id,{controller,done});void done.catch(error=>console.error('Checkpoint persistence:',error.message));}
  return decision.operation;
 }
 async cancel(task:any,id:string){const operation=await this.status(task);if(operation.id!==id)throw new ConflictException('文件操作已变化');this.active.get(id)?.controller.abort();return operation;}
}
@Controller('api/tasks/:id/checkpoints')
export class FileCheckpointsController{
 constructor(@Inject(TasksService)private tasks:TasksService,@Inject(FileCheckpointService)private checkpoints:FileCheckpointService){}
 @Get()async list(@Req()req:any,@Param('id')id:string){return this.checkpoints.list(await this.tasks.get(req.user.id,id,true));}
 @Get('status')async status(@Req()req:any,@Param('id')id:string){return this.checkpoints.status(await this.tasks.get(req.user.id,id,true));}
 @Post()async request(@Req()req:any,@Param('id')id:string,@Body()body:unknown){const input=checkpointRequest.safeParse(body);if(!input.success)throw new BadRequestException('文件检查点参数无效');return this.checkpoints.request(await this.tasks.get(req.user.id,id,true),input.data);}
 @Post('cancel')async cancel(@Req()req:any,@Param('id')id:string,@Body()body:unknown){const input=z.object({id:z.uuid()}).safeParse(body);if(!input.success)throw new BadRequestException('文件操作标识无效');return this.checkpoints.cancel(await this.tasks.get(req.user.id,id,true),input.data.id);}
}
