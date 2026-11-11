import { storage } from './storage.js';
import {Inject,Injectable,NotFoundException} from '@nestjs/common';
import {mkdir,realpath} from './guarded-fs.mjs';import {resolve} from 'node:path';import {randomUUID,createHash} from 'node:crypto';
import {Database} from './database.js';import {Config} from './config.js';import {WorkspacesService} from './workspaces.js';import {DeviceExecution} from './device-execution.js';import {taskWorkspaceRoot} from './workspace-catalog.js';import {PluginProcess,type PluginRequest} from './plugin-process.js';
import {pluginFetch} from './plugin-fetch.js';
import {sweepPrivateTemporary} from './private-temporary.js';
import {recoverPrivateProcesses} from './plugin-storage.mjs';
import {AccountPackageStore,type PackageChange} from './plugin-account-store.js';
import {sandboxIsolation} from './sandbox-policy.mjs';
import {executionDocker,managedExecution} from './managed-execution.mjs';
export {pluginSource} from './plugin-source.js';
type Slot={key:string;owner:string;workspace:string;signature:string;process?:PluginProcess;request:PluginRequest;catalog:any;owners:Set<string>;busy:number;closing:boolean;close:()=>Promise<void>};
export type PluginConnection={catalog:any;request:PluginRequest;signature:string;reload:()=>Promise<void>;stageReload:()=>Promise<PluginConnection>;activate:()=>Promise<void>;commit:()=>void;release:()=>Promise<void>};
@Injectable()
export class PluginPackages {
 private sessions=new Map<string,Slot>();private accounts:AccountPackageStore;
 private namespace:string;
 constructor(@Inject(Database)private db:Database,@Inject(Config)private config:Config,@Inject(WorkspacesService)private workspaces:WorkspacesService,@Inject(DeviceExecution)private devices:DeviceExecution){this.namespace=createHash('sha256').update(config.dataDir).digest('hex').slice(0,16);this.accounts=new AccountPackageStore(db,config,devices,(task,install)=>this.cloud(task,install),owner=>this.closeOwner(owner));}
 async onApplicationBootstrap(){
  await recoverPrivateProcesses(this.config.dataDir);
    if (process.env.NODE_ENV === 'cli') return;
  await sweepPrivateTemporary();
  await this.accounts.start();
  await this.db.query(`UPDATE workspace_catalog SET plugin_operation=plugin_operation||'{"status":"interrupted","error":"插件操作因服务重启中断；原已启用版本保留，请核对后重试"}'::jsonb WHERE plugin_operation->>'status'='running'`);
  try{const result=await executionDocker(['ps','-aq','--filter','label=zelos.plugin='+this.namespace],{windowsHide:true,timeout:3000});const ids=result.stdout.trim().split(/\s+/).filter(id=>/^[a-f0-9]{12,64}$/.test(id));if(ids.length)await executionDocker(['rm','-f',...ids],{windowsHide:true,timeout:10000});}catch{}
 }
 async onModuleDestroy(){await this.accounts.stop();await Promise.allSettled([...this.sessions.values()].map(slot=>slot.close()));}
 private directory(task:any){return storage.userPath(this.config.dataDir,task.owner_id,'plugins');}
 private async cloud(task:any,install=false){
  const root=taskWorkspaceRoot(this.config.dataDir,task),directory=this.directory(task);await mkdir(root,{recursive:true});await mkdir(directory,{recursive:true});
  if(await realpath(root)!==root||await realpath(directory)!==directory)throw Error('插件目录不能是符号链接');
  const input=resolve(root,'input');await mkdir(input,{recursive:true});
  if(install&&(!/^[a-f0-9-]{36}$/.test(task.id)||!/^[a-f0-9-]{36}$/.test(task.revision)))throw Error('插件安装版本无效');
  const installRoot=install?resolve(directory,task.id,task.revision):directory;await mkdir(installRoot,{recursive:true});if(await realpath(installRoot)!==installRoot)throw Error('插件安装目录不能是链接');
  const name='zelos-plugin-'+randomUUID(),mount=await this.workspaces.mount(root,'/work',install),pluginMount=await this.workspaces.mount(installRoot,install?`/account-plugins/${task.id}/${task.revision}`:'/account-plugins',!install),inputs=await this.workspaces.mount(input,'/work/input',true);
  const personal=storage.userPath(this.config.dataDir,task.owner_id,'personalPlugins');await mkdir(personal,{recursive:true});if(await realpath(personal)!==personal)throw Error('个人插件目录不能是符号链接');
  const inherited=install?[]:['--mount',await this.workspaces.mount(personal,'/personal-plugins',true)];
  return new PluginProcess('docker',['run','--rm','-i','--name',name,'--label','zelos.plugin='+this.namespace,...sandboxIsolation('plugin'),
   '--tmpfs','/tmp:rw,size=256m,uid=1000,gid=1000,mode=1777','--mount',mount,'--mount',pluginMount,'--mount',inputs,...inherited,...(install?['-e','ZELOS_INSTALLER_NETWORK=1']:[]),'--entrypoint','node',process.env.SANDBOX_IMAGE||'zelos-app:0.1.0','/opt/zelos/plugin-worker.mjs'],undefined,undefined,async()=>{await executionDocker(['rm','-f',name],{windowsHide:true,timeout:10000}).catch(error=>{if(managedExecution())throw error;});},install,{home:this.config.dataDir,ownerId:task.owner_id,workspaceId:task.workspace_id,taskId:task.id});
 }
 private async legacyWorkspace(owner:string,id?:string){if(id&&!await this.db.one('SELECT id FROM workspace_catalog WHERE id=$1 AND owner_id=$2',[id,owner]))throw new NotFoundException('工作空间不存在');}
 async list(owner:string,workspace?:string){await this.legacyWorkspace(owner,workspace);return this.accounts.list(owner);}
 async change(owner:string,inputOrWorkspace:PackageChange|string,legacyInput?:PackageChange){if(typeof inputOrWorkspace==='string')await this.legacyWorkspace(owner,inputOrWorkspace);return this.accounts.change(owner,typeof inputOrWorkspace==='string'?legacyInput!:inputOrWorkspace);}
 async cancel(owner:string,idOrWorkspace:string,legacyId?:string){if(legacyId)await this.legacyWorkspace(owner,idOrWorkspace);return this.accounts.cancel(owner,legacyId||idOrWorkspace);}
 async closeWorkspace(workspace:string){await Promise.all([...this.sessions.values()].filter(slot=>slot.workspace===workspace).map(slot=>slot.close()));}
 private async closeOwner(owner:string){await Promise.all([...this.sessions.values()].filter(slot=>slot.owner===owner).map(slot=>slot.close()));}
 async enabled(task:any){
  if(await this.db.one('SELECT task_id FROM task_resource_bindings WHERE task_id=$1 AND owner_id=$2',[task.id,task.owner_id]))return [];
  const rows=await this.accounts.enabled(task.owner_id,task.scene_context?.provider);
  const selected=new Set([...(task.scene_context?.skills||[]),...(task.subtask_spec?.agentDefinition?.skills||[]),
   ...(task.agent_state?.resourceChoices||[]).filter((value:any)=>value.kind==='skill').map((value:any)=>value.name),
   /^\/skill:([a-z0-9-]+)(?=\s|$)/.exec(task.prompt||'')?.[1]]);
  return rows.filter(row=>row.metadata?.contributions?.activation!=='on-demand'||row.id===task.scene_context?.provider?.packageId||
   row.metadata.contributions.scenes?.some((scene:any)=>scene.skills.some((name:string)=>selected.has(name))));
 }
 async prepare(task:any,packages:any[],signal:AbortSignal,resourcesOnly=false,flags:Record<string,string|boolean>={},staged=false):Promise<PluginConnection>{
  await this.accounts.prepare(task,packages,signal);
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
    return this.devices.call(task.owner_id,{id:randomUUID(),taskId:task.id,runId:sessionId,workspaceId:task.workspace_id,tool:'plugin_rpc',authorized:true,deadline:null,args:{sessionId,message,ownerId:task.owner_id}},callSignal,value=>reply(value,host,callSignal));
   }:process!.request;
   const close=async()=>{if(slot!.closing)return;slot!.closing=true;if(this.sessions.get(task.id)===slot)this.sessions.delete(task.id);if(slot!.busy)return;await dispose();};
   const dispose=async()=>{disposed=true;clearTimeout(pollTimer);hosts.clear();if(process)await process.close();else await this.devices.call(task.owner_id,{id:randomUUID(),taskId:task.id,runId:sessionId,workspaceId:task.workspace_id,tool:'plugin_close',authorized:true,deadline:null,args:{sessionId}},undefined).catch(()=>{});};
   slot={key:task.id,owner:task.owner_id,workspace:task.workspace_id,signature,process,request:async(...args)=>{slot!.busy++;try{return await request(...args);}finally{if(--slot!.busy===0&&slot!.closing)await dispose();}},catalog:undefined,owners:new Set(),busy:0,closing:false,close};
   if(!staged)this.sessions.set(task.id,slot);
   try{slot.catalog=await slot.request({type:'load',resourcesOnly,flags,cloud:!local,cwd:local?undefined:'/work',packages:packages.map(({id,revision,filters,scope})=>local?{id,revision,filters,scope}:{directory:(scope==='account'?'/account-plugins/':scope==='personal'?'/personal-plugins/':'/plugins/')+id+'/'+revision,filters})},signal,loadHost);
    if(previous&&slot.catalog.errors?.length)throw Error('插件新配置加载失败，保留之前版本：'+slot.catalog.errors.map((value:any)=>value.error).join('；'));
   }catch(error){await slot.close();if(previous&&!previous.closing)this.sessions.set(task.id,previous);throw error;}
   if(!staged)await previous?.close();
   if(local&&!resourcesOnly){pollTimer=setTimeout(poll,250);pollTimer.unref();}
  }
  if(!resourcesOnly&&slot.catalog.compatibility){await this.accounts.report(task.owner_id,slot.catalog.compatibility);await this.db.query('UPDATE workspace_catalog SET plugin_runtime=$3 WHERE id=$1 AND owner_id=$2',[task.workspace_id,task.owner_id,JSON.stringify(slot.catalog.compatibility)]);}
  slot.owners.add(token);const current=slot;
  return {catalog:current.catalog,request:current.request,signature,stageReload:()=>this.prepare(task,packages,signal,resourcesOnly,flags,true),activate:async()=>{if(current.closing)throw Error('插件加载已经取消');this.sessions.set(task.id,current);await previous?.close();},reload:async()=>{
   const local=!current.process;const next=await current.request({type:'load',resourcesOnly,flags,cloud:!local,cwd:local?undefined:'/work',packages:packages.map(({id,revision,filters,scope})=>local?{id,revision,filters,scope}:{directory:(scope==='account'?'/account-plugins/':scope==='personal'?'/personal-plugins/':'/plugins/')+id+'/'+revision,filters})},signal,loadHost);
   Object.assign(current.catalog,next);
   if(!resourcesOnly&&next.compatibility){await this.accounts.report(task.owner_id,next.compatibility);await this.db.query('UPDATE workspace_catalog SET plugin_runtime=$3 WHERE id=$1 AND owner_id=$2',[task.workspace_id,task.owner_id,JSON.stringify(next.compatibility)]);}
  },commit:()=>{current.owners=new Set([token]);},release:async()=>{current.owners.delete(token);if(!current.owners.size)await current.close();}};
 }
}
