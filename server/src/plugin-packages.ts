import {Inject,Injectable,BadRequestException,ConflictException,NotFoundException} from '@nestjs/common';
import {mkdir,rm,realpath} from 'node:fs/promises';import {resolve,relative,isAbsolute} from 'node:path';import {execFile} from 'node:child_process';import {promisify} from 'node:util';import {randomUUID,createHash} from 'node:crypto';
import {Database} from './database.js';import {Config} from './config.js';import {WorkspacesService} from './workspaces.js';import {DeviceExecution} from './device-execution.js';import {taskWorkspaceRoot} from './workspace-catalog.js';import {PluginProcess,type PluginRequest} from './plugin-process.js';import {requireActiveWorkspace} from './workspace-lifecycle.js';
import {pluginFetch} from './plugin-fetch.js';
import {pluginSource,packageFiltersSchema,packageInstallationSchema,type PackageFilters,type PackageInstallation} from './plugin-source.js';
import {harnessSettingsSchema} from './harness-settings.js';
import {sweepPrivateTemporary} from './private-temporary.js';
export {pluginSource} from './plugin-source.js';
const exec=promisify(execFile);
type Slot={key:string;workspace:string;signature:string;process?:PluginProcess;request:PluginRequest;catalog:any;owners:Set<string>;busy:number;closing:boolean;close:()=>Promise<void>};
export type PluginConnection={catalog:any;request:PluginRequest;signature:string;reload:()=>Promise<void>;stageReload:()=>Promise<PluginConnection>;activate:()=>Promise<void>;commit:()=>void;release:()=>Promise<void>};
@Injectable()
export class PluginPackages {
 private sessions=new Map<string,Slot>();private active=new Map<string,{controller:AbortController;done:Promise<void>}>();private stopping=false;
 private namespace:string;
 constructor(@Inject(Database)private db:Database,@Inject(Config)private config:Config,@Inject(WorkspacesService)private workspaces:WorkspacesService,@Inject(DeviceExecution)private devices:DeviceExecution){this.namespace=createHash('sha256').update(config.dataDir).digest('hex').slice(0,16);}
 async onApplicationBootstrap(){
  await sweepPrivateTemporary();
  await this.db.query(`UPDATE workspace_catalog SET plugin_operation=plugin_operation||'{"status":"interrupted","error":"插件操作因服务重启中断；原已启用版本保留，请核对后重试"}'::jsonb WHERE plugin_operation->>'status'='running'`);
  try{const result=await exec('docker',['ps','-aq','--filter','label=zelos.plugin='+this.namespace],{windowsHide:true,timeout:3000});const ids=result.stdout.trim().split(/\s+/).filter(id=>/^[a-f0-9]{12,64}$/.test(id));if(ids.length)await exec('docker',['rm','-f',...ids],{windowsHide:true,timeout:10000});}catch{}
 }
 async onModuleDestroy(){this.stopping=true;for(const item of this.active.values())item.controller.abort();await Promise.allSettled([...this.active.values()].map(item=>item.done));await Promise.allSettled([...this.sessions.values()].map(slot=>slot.close()));}
 private directory(task:any){return resolve(this.config.dataDir,'plugins',task.owner_id,task.plugin_scope==='personal'?'_personal':task.workspace_id);}
 private async cloud(task:any,install=false){
  const root=taskWorkspaceRoot(this.config.dataDir,task),directory=this.directory(task);await mkdir(root,{recursive:true});await mkdir(directory,{recursive:true});
  if(await realpath(root)!==root||await realpath(directory)!==directory)throw Error('插件目录不能是符号链接');
  const input=resolve(root,'input');await mkdir(input,{recursive:true});
  const name='zelos-plugin-'+randomUUID(),mount=await this.workspaces.mount(root,'/work',install),storage=await this.workspaces.mount(directory,task.plugin_scope==='personal'?'/personal-plugins':'/plugins',!install),inputs=await this.workspaces.mount(input,'/work/input',true);
  const personal=resolve(this.config.dataDir,'plugins',task.owner_id,'_personal');await mkdir(personal,{recursive:true});if(await realpath(personal)!==personal)throw Error('个人插件目录不能是符号链接');
  const inherited=install?[]:['--mount',await this.workspaces.mount(personal,'/personal-plugins',true)];
  const network:string[]=[];if(install&&process.env.PLUGIN_GIT_PROXY){const proxy=new URL(process.env.PLUGIN_GIT_PROXY);if(!['http:','https:'].includes(proxy.protocol)||proxy.username||proxy.password)throw Error('插件安装代理需使用无内嵌凭据的 HTTP(S) 地址');network.push('-e','GIT_CONFIG_COUNT=1','-e','GIT_CONFIG_KEY_0=http.proxy','-e','GIT_CONFIG_VALUE_0='+proxy.href);}
  return new PluginProcess('docker',['run','--rm','-i','--name',name,'--label','zelos.plugin='+this.namespace,'--network',install?'bridge':'none','--read-only','--cap-drop','ALL','--security-opt','no-new-privileges','--pids-limit','128','--memory','768m','--cpus','1',
   '--tmpfs','/tmp:rw,size=256m,uid=1000,gid=1000,mode=1777','--mount',mount,'--mount',storage,'--mount',inputs,...inherited,...network,'--entrypoint','node',process.env.SANDBOX_IMAGE||'zelos-runtime:0.1.0','/opt/zelos/plugin-worker.mjs'],undefined,undefined,async()=>{await exec('docker',['rm','-f',name],{windowsHide:true,timeout:10000}).catch(()=>{});});
 }
 async list(owner:string,workspace:string){
  const row=await this.db.one('SELECT id,execution_target,plugin_operation,plugin_runtime FROM workspace_catalog WHERE id=$1 AND owner_id=$2',[workspace,owner]);if(!row)throw new NotFoundException('工作空间不存在');
  return {packages:await this.rows(owner,workspace,row.execution_target),operation:row.plugin_operation,runtime:row.plugin_runtime};
 }
 private async rows(owner:string,workspace:string,target:string){
  const values=await this.db.rows(`SELECT p.id,p.source,p.revision,p.enabled,p.metadata,p.filters,p.scope,(p.installation<>'') AS configured_installation,p.created,p.updated,o.enabled AS override_enabled,o.filters AS override_filters FROM pi_packages p LEFT JOIN pi_package_overrides o ON o.package_id=p.id AND o.workspace_id=$2 AND o.owner_id=$1 WHERE p.owner_id=$1 AND (p.workspace_id=$2 OR p.scope='personal' AND p.execution_target=$3) ORDER BY p.created`,[owner,workspace,target]);
  const local=new Set(values.filter(item=>item.scope!=='personal').map(item=>item.source));
  return values.map(item=>({...item,inherited:item.scope==='personal',shadowed:item.scope==='personal'&&local.has(item.source),effective_enabled:item.override_enabled??item.enabled,effective_filters:item.override_filters??item.filters}));
 }
 async override(owner:string,workspace:string,value:{id:string;enabled?:boolean|null;filters?:PackageFilters|null}){
  await this.db.transaction(async tx=>{await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[owner]);const space=await requireActiveWorkspace(tx,owner,workspace);const row=(await tx.query("SELECT id FROM pi_packages WHERE id=$1 AND owner_id=$2 AND scope='personal' AND execution_target=$3",[value.id,owner,space!.execution_target])).rows[0];if(!row)throw new NotFoundException('个人插件不存在');
   const busy=(await tx.query(`SELECT id FROM tasks WHERE workspace_id=$1 AND (status IN ('running','queued') OR resource_refresh->>'status' IN ('running','cancelling') OR file_checkpoint_operation->>'status'='running' OR agent_state->'contextOperation'->>'status' IN ('running','cancelling','prepared')) LIMIT 1`,[workspace])).rows.length;
   const jobs=(await tx.query("SELECT id FROM integration_jobs WHERE owner_id=$1 AND status IN ('running','queued') AND (request->>'workspaceId'=$2 OR task_id IN (SELECT id FROM tasks WHERE workspace_id=$2)) LIMIT 1",[owner,workspace])).rows.length;
   if(busy||jobs)throw new ConflictException('请等待当前工作空间的执行结束');
   const prior=(await tx.query('SELECT * FROM pi_package_overrides WHERE workspace_id=$1 AND package_id=$2',[workspace,value.id])).rows[0];
   const enabled=value.enabled===undefined?prior?.enabled??null:value.enabled,filters=value.filters===undefined?prior?.filters??null:value.filters;
   await tx.query(`INSERT INTO pi_package_overrides(owner_id,workspace_id,package_id,enabled,filters) VALUES($1,$2,$3,$4,$5) ON CONFLICT(workspace_id,package_id) DO UPDATE SET enabled=$4,filters=$5`,[owner,workspace,value.id,enabled,filters===null?null:JSON.stringify(filters)]);
  });await this.closeWorkspace(workspace);return this.list(owner,workspace);
 }
 async change(owner:string,workspace:string,input:{action:'install'|'update'|'remove'|'enable'|'configure';scope?:'workspace'|'personal';id?:string;source?:string;enabled?:boolean;filters?:PackageFilters;installation?:PackageInstallation;idempotencyKey:string}){
  const source=input.action==='install'?pluginSource(input.source):undefined;
  const requestedInstallation=input.installation===undefined?undefined:packageInstallationSchema.parse(input.installation),filters=input.filters===undefined?undefined:packageFiltersSchema.parse(input.filters);
  const requestHash=createHash('sha256').update(JSON.stringify(input)).digest('hex'),safeRequest={...input,...(input.installation?{installation:{...input.installation,token:input.installation.token?'[configured]':undefined}}:{})};
  const operation=await this.db.transaction(async tx=>{
   await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[owner]);const previous=(await tx.query('SELECT plugin_operation FROM workspace_catalog WHERE id=$1 AND owner_id=$2',[workspace,owner])).rows[0]?.plugin_operation;
   if(!previous)throw new NotFoundException('工作空间不存在');
   if(previous.id===input.idempotencyKey){if(previous.requestHash?previous.requestHash!==requestHash:JSON.stringify(previous.request)!==JSON.stringify(input))throw new ConflictException('插件操作标识已使用');return {...previous,duplicate:true};}
   if(previous.status==='running')throw new ConflictException('插件操作仍在执行');
   const space=(await requireActiveWorkspace(tx,owner,workspace))!;
   const row=input.action==='install'?(await tx.query("SELECT * FROM pi_packages WHERE owner_id=$1 AND source=$2 AND (workspace_id=$3 AND scope='workspace' AND $4='workspace' OR scope='personal' AND execution_target=$5 AND $4='personal')",[owner,source,workspace,input.scope||'workspace',space.execution_target])).rows[0]:(await tx.query("SELECT * FROM pi_packages WHERE owner_id=$1 AND id=$2 AND (workspace_id=$3 OR scope='personal' AND execution_target=$4)",[owner,input.id,workspace,space.execution_target])).rows[0];
   const scope=input.action==='install'?input.scope||'workspace':row?.scope||'workspace';
   if(scope==='personal'&&(requestedInstallation?.development||row?.metadata?.development))throw new BadRequestException('开发模式仅在当前工作空间使用；个人插件请安装独立快照');
   const conflicts=(await tx.query("SELECT id FROM workspace_catalog WHERE owner_id=$1 AND plugin_operation->>'status'='running' AND ($2='personal' OR plugin_operation->>'scope'='personal') LIMIT 1",[owner,scope])).rows.length;if(conflicts)throw new ConflictException('个人插件正在更新，请稍后重试');
   const busy=(await tx.query(`SELECT id FROM tasks WHERE owner_id=$2 AND (workspace_id=$1 OR $3='personal') AND (status IN ('running','queued') OR resource_refresh->>'status' IN ('running','cancelling') OR file_checkpoint_operation->>'status'='running' OR agent_state->'contextOperation'->>'status' IN ('running','cancelling','prepared')) LIMIT 1`,[workspace,owner,scope])).rows.length;
   const jobs=(await tx.query("SELECT id FROM integration_jobs WHERE owner_id=$1 AND status IN ('running','queued') AND ($3='personal' OR request->>'workspaceId'=$2 OR task_id IN (SELECT id FROM tasks WHERE workspace_id=$2)) LIMIT 1",[owner,workspace,scope])).rows.length;
   if(busy||jobs)throw new ConflictException('请等待当前工作空间的执行结束后更改插件');
   if(input.action!=='install'&&!row)throw new NotFoundException('插件包不存在');
   if(input.action==='enable'&&input.enabled&&row.metadata?.restoreRequired)throw new ConflictException('请先重新安装此插件包');
   const value={id:input.idempotencyKey,status:'running',request:safeRequest,requestHash,startedAt:new Date().toISOString(),packageId:row?.id||randomUUID(),source:source||row.source,revision:randomUUID(),target:space.execution_target,scope};
   await tx.query('UPDATE workspace_catalog SET plugin_operation=$2 WHERE id=$1',[workspace,JSON.stringify(value)]);return value;
  });
  if(operation.duplicate)return operation;if(this.stopping)throw Error('服务正在关闭');
  const controller=new AbortController(),task={id:operation.packageId,owner_id:owner,workspace_id:workspace,plugin_scope:operation.scope};
  const done=(async()=>{
   let process:PluginProcess|undefined;
   try{
    if(operation.scope==='personal'){for(const row of await this.db.rows('SELECT id FROM workspace_catalog WHERE owner_id=$1',[owner]))await this.closeWorkspace(row.id);}else await this.closeWorkspace(workspace);
    if(['install','update'].includes(input.action)){
     const previous=await this.db.one('SELECT installation FROM pi_packages WHERE id=$1 AND owner_id=$2',[operation.packageId,owner]);
     const installation=requestedInstallation??(previous?.installation?JSON.parse(this.config.decrypt(previous.installation)):{});
     const model=await this.db.one('SELECT options FROM models WHERE user_id=$1',[owner]);
     const npmCommand=harnessSettingsSchema.parse(model?.options?.harness||{}).npmCommand;
     let metadata;
     if(operation.target==='desktop')metadata=await this.devices.call(owner,{id:operation.id,taskId:task.id,runId:operation.id,workspaceId:workspace,tool:'plugin_install',authorized:true,deadline:null,args:{id:operation.packageId,revision:operation.revision,source:operation.source,npmCommand,installation,scope:operation.scope}},controller.signal);
     else{const directory=resolve(this.directory(task),operation.packageId,operation.revision);await mkdir(directory,{recursive:true});process=await this.cloud(task,true);metadata=await process.request({type:'install',cwd:'/work',directory:(operation.scope==='personal'?'/personal-plugins/':'/plugins/')+operation.packageId+'/'+operation.revision,source:operation.source,npmCommand,installation},controller.signal);}
     await this.db.query('INSERT INTO pi_packages(id,owner_id,workspace_id,source,revision,metadata,installation,filters,scope,execution_target) VALUES($1,$2,$3,$4,$5,$6,$7,COALESCE($8::jsonb,\'{}\'::jsonb),$9,$10) ON CONFLICT(id) DO UPDATE SET revision=$5,metadata=$6,installation=$7,filters=COALESCE($8::jsonb,pi_packages.filters),updated=now()',[operation.packageId,owner,operation.scope==='personal'?null:workspace,operation.source,operation.revision,JSON.stringify(metadata),Object.keys(installation).length?this.config.encrypt(JSON.stringify(installation)):'',filters?JSON.stringify(filters):null,operation.scope,operation.target]);
    }else if(input.action==='enable')await this.db.query('UPDATE pi_packages SET enabled=$2,updated=now() WHERE id=$1',[operation.packageId,input.enabled]);
    else if(input.action==='configure')await this.db.query('UPDATE pi_packages SET filters=$2,updated=now() WHERE id=$1',[operation.packageId,JSON.stringify(filters||{})]);
    else{
     if(operation.target==='desktop')await this.devices.call(owner,{id:operation.id,taskId:task.id,runId:operation.id,workspaceId:workspace,tool:'plugin_remove',authorized:true,deadline:null,args:{id:operation.packageId,scope:operation.scope}},controller.signal);
     else await this.removeDirectory(this.directory(task),operation.packageId);
     await this.db.query('DELETE FROM pi_packages WHERE id=$1',[operation.packageId]);
    }
    operation.status='completed';
   }catch(error){operation.status=controller.signal.aborted?'interrupted':'failed';Object.assign(operation,{error:(error as Error).message.slice(0,2000)});}
   finally{await process?.close();if(operation.status!=='completed'&&operation.target!=='desktop'&&['install','update'].includes(input.action))await this.removeDirectory(resolve(this.directory(task),operation.packageId),operation.revision).catch(()=>{});Object.assign(operation,{finishedAt:new Date().toISOString()});await this.db.query('UPDATE workspace_catalog SET plugin_operation=$2 WHERE id=$1',[workspace,JSON.stringify(operation)]);}
  })().finally(()=>this.active.delete(operation.id));this.active.set(operation.id,{controller,done});void done.catch(error=>console.error('Plugin operation persistence:',error.message));return operation;
 }
 private async removeDirectory(base:string,id:string){const target=resolve(base,id),inside=relative(base,target);if(!/^[a-f0-9-]{36}$/.test(id)||inside.startsWith('..')||isAbsolute(inside))throw Error('插件目录无效');await rm(target,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
 async cancel(owner:string,workspace:string,id:string){const {operation}=await this.list(owner,workspace);if(operation.id!==id)throw new ConflictException('插件操作已变化');this.active.get(id)?.controller.abort();return operation;}
 async closeWorkspace(workspace:string){await Promise.all([...this.sessions.values()].filter(slot=>slot.workspace===workspace).map(slot=>slot.close()));}
 async enabled(task:any){const space=await this.db.one('SELECT execution_target FROM workspace_catalog WHERE id=$1 AND owner_id=$2',[task.workspace_id,task.owner_id]);if(!space)return [];return (await this.rows(task.owner_id,task.workspace_id,space.execution_target)).filter(row=>row.effective_enabled&&!row.shadowed).map(row=>({...row,filters:row.effective_filters}));}
 async prepare(task:any,packages:any[],signal:AbortSignal,resourcesOnly=false,flags:Record<string,string|boolean>={},staged=false):Promise<PluginConnection>{
  const network=pluginFetch(signal),loadHost=(call:any)=>{if(String(call.method).startsWith('fetch.'))return network(call.method,call.args);throw Error('插件加载期间尚不能操作会话');};
  const signature=JSON.stringify({resourcesOnly,flags,packages:packages.map(({id,revision,filters,metadata})=>({id,revision,filters,...(metadata?.development?{generation:randomUUID()}:{})}))}),token=randomUUID();let slot=this.sessions.get(task.id);
  const previous=slot&&(staged||slot.signature!==signature||slot.closing)?slot:undefined;
  if(previous)slot=undefined;
  if(!slot){
   const workspace=await this.db.one('SELECT execution_target FROM workspace_catalog WHERE id=$1',[task.workspace_id]);const local=workspace?.execution_target==='desktop';
   const process=local?undefined:await this.cloud(task);const sessionId=randomUUID();
   const hosts=new Map<string,NonNullable<Parameters<PluginRequest>[2]>>();let pollTimer:ReturnType<typeof setTimeout>|undefined,disposed=false;
   const reply=async(value:any,host?:Parameters<PluginRequest>[2],callSignal?:AbortSignal)=>{
    if(value?.type!=='host')return;let response;try{if(!host)throw Error('插件会话已结束');response={value:await host(value)};}catch(error){response={error:(error as Error).message};}
    await this.devices.call(task.owner_id,{id:randomUUID(),taskId:task.id,runId:sessionId,workspaceId:task.workspace_id,tool:'plugin_reply',authorized:true,deadline:null,args:{sessionId,id:value.id,...response}},callSignal);
   };
   const poll=async()=>{if(disposed)return;try{
    const values=await this.devices.call(task.owner_id,{id:randomUUID(),taskId:task.id,runId:sessionId,workspaceId:task.workspace_id,tool:'plugin_poll',authorized:true,deadline:Date.now()+10000,args:{sessionId}},undefined);
    for(const value of values||[])void reply(value,hosts.get(value.contextKey)).catch(()=>{});
   }catch{}finally{if(!disposed){pollTimer=setTimeout(poll,250);pollTimer.unref();}}};
   const request:PluginRequest=local?async(message,callSignal,host)=>{
    if(host&&message.snapshot?.sessionId)hosts.set(message.snapshot.sessionId,host);
    return this.devices.call(task.owner_id,{id:randomUUID(),taskId:task.id,runId:sessionId,workspaceId:task.workspace_id,tool:'plugin_rpc',authorized:true,deadline:null,args:{sessionId,message}},callSignal,value=>reply(value,host,callSignal));
   }:process!.request;
   const close=async()=>{if(slot!.closing)return;slot!.closing=true;if(this.sessions.get(task.id)===slot)this.sessions.delete(task.id);if(slot!.busy)return;await dispose();};
   const dispose=async()=>{disposed=true;clearTimeout(pollTimer);hosts.clear();if(process)await process.close();else await this.devices.call(task.owner_id,{id:randomUUID(),taskId:task.id,runId:sessionId,workspaceId:task.workspace_id,tool:'plugin_close',authorized:true,deadline:null,args:{sessionId}},undefined).catch(()=>{});};
   slot={key:task.id,workspace:task.workspace_id,signature,process,request:async(...args)=>{slot!.busy++;try{return await request(...args);}finally{if(--slot!.busy===0&&slot!.closing)await dispose();}},catalog:undefined,owners:new Set(),busy:0,closing:false,close};
   if(!staged)this.sessions.set(task.id,slot);
   try{slot.catalog=await slot.request({type:'load',resourcesOnly,flags,cloud:!local,cwd:local?undefined:'/work',packages:packages.map(({id,revision,filters,scope})=>local?{id,revision,filters,scope}:{directory:(scope==='personal'?'/personal-plugins/':'/plugins/')+id+'/'+revision,filters})},signal,loadHost);
    if(previous&&slot.catalog.errors?.length)throw Error('插件新配置加载失败，保留之前版本：'+slot.catalog.errors.map((value:any)=>value.error).join('；'));
   }catch(error){await slot.close();if(previous&&!previous.closing)this.sessions.set(task.id,previous);throw error;}
   if(!staged)await previous?.close();
   if(local&&!resourcesOnly){pollTimer=setTimeout(poll,250);pollTimer.unref();}
  }
  if(!resourcesOnly&&slot.catalog.compatibility)await this.db.query('UPDATE workspace_catalog SET plugin_runtime=$3 WHERE id=$1 AND owner_id=$2',[task.workspace_id,task.owner_id,JSON.stringify(slot.catalog.compatibility)]);
  slot.owners.add(token);const current=slot;
  return {catalog:current.catalog,request:current.request,signature,stageReload:()=>this.prepare(task,packages,signal,resourcesOnly,flags,true),activate:async()=>{if(current.closing)throw Error('插件加载已经取消');this.sessions.set(task.id,current);await previous?.close();},reload:async()=>{
   const local=!current.process;const next=await current.request({type:'load',resourcesOnly,flags,cloud:!local,cwd:local?undefined:'/work',packages:packages.map(({id,revision,filters,scope})=>local?{id,revision,filters,scope}:{directory:(scope==='personal'?'/personal-plugins/':'/plugins/')+id+'/'+revision,filters})},signal,loadHost);
   Object.assign(current.catalog,next);
   if(!resourcesOnly&&next.compatibility)await this.db.query('UPDATE workspace_catalog SET plugin_runtime=$3 WHERE id=$1 AND owner_id=$2',[task.workspace_id,task.owner_id,JSON.stringify(next.compatibility)]);
  },commit:()=>{current.owners=new Set([token]);},release:async()=>{current.owners.delete(token);if(!current.owners.size)await current.close();}};
 }
}
