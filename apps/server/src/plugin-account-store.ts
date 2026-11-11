import { storage } from './storage.js';
import {BadRequestException,ConflictException,NotFoundException} from '@nestjs/common';
import {mkdir,readFile,writeFile,rename,rm,realpath} from './guarded-fs.mjs';
import {resolve,relative,isAbsolute} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import type {Database} from './database.js';
import type {Config} from './config.js';
import type {DeviceExecution} from './device-execution.js';
import {PluginProcess} from './plugin-process.js';
import {pluginSource,packageFiltersSchema,packageInstallationSchema} from './plugin-source.js';
import {harnessSettingsSchema} from './harness-settings.js';
import {validatePackageBundle} from './plugin-bundle.mjs';
import {captureInstalledPackage} from './plugin-install-worker.mjs';
import { writePluginIndex } from './resource-files.js';
import {PluginCleanup} from './plugin-cleanup.js';

export type PackageChange={action:'install'|'update'|'remove'|'enable'|'configure';id?:string;source?:string;enabled?:boolean;filters?:any;installation?:any;bundle?:any;idempotencyKey:string;scope?:string};
type Host={execution_target:string;id:string;device_id?:string};

/** Account configuration is durable. Installations are disposable caches per
 * execution environment; workspaces only supply a cwd while running a task. */
export class AccountPackageStore {
 private active=new Map<string,{controller:AbortController;done:Promise<void>}>();
 private preparing=new Map<string,Promise<any>>();
 private stopping=false;
 private cleanup:PluginCleanup;
 constructor(private db:Database,private config:Config,private devices:DeviceExecution,
  private cloud:(task:any,install?:boolean)=>Promise<PluginProcess>,private closeOwner:(owner:string)=>Promise<void>){this.cleanup=new PluginCleanup(db,devices);}
 async start(){
  await this.db.query(`UPDATE pi_package_state SET operation=operation||'{"status":"interrupted","error":"扩展操作因服务重启中断，原版本已保留，可重试"}'::jsonb WHERE operation->>'status'='running'`);
  await this.migrate();
  await this.cleanup.start();
 }
 async stop(){this.stopping=true;for(const item of this.active.values())item.controller.abort();await Promise.allSettled([...this.active.values()].map(item=>item.done));await this.cleanup.stop();await Promise.allSettled(this.preparing.values());}
 private base(owner:string){return storage.userPath(this.config.dataDir,owner,'plugins');}
 private async publishIndex(owner:string){
  if(!storage.unified(this.config.dataDir)||process.env.NODE_ENV==='cli')return;
  await writePluginIndex(storage.account(this.config.dataDir,owner),await this.db.rows("SELECT * FROM pi_packages WHERE owner_id=$1 AND scope='account' ORDER BY created",[owner]));
 }
 private async readIndex(owner:string){
  if(!storage.unified(this.config.dataDir)||process.env.NODE_ENV==='cli')return;
  if((await this.db.one("SELECT operation->>'status' AS status FROM pi_package_state WHERE owner_id=$1",[owner]))?.status==='running')return;
  const file=resolve(storage.account(this.config.dataDir,owner),'plugins','installed.json');
  const value=await readFile(file,'utf8').then(JSON.parse).catch((error:any)=>{if(error.code==='ENOENT')return null;throw error;});
  if(!value){await this.publishIndex(owner);return;}
  if(value.version!==1||!Array.isArray(value.packages))throw Error('插件安装清单格式无效');
  const rows=await this.db.rows("SELECT id,source,revision,enabled,filters FROM pi_packages WHERE owner_id=$1 AND scope='account'",[owner]);
  for(const item of value.packages){
   const row=rows.find(row=>row.id===item.id);if(!row)throw Error('插件清单包含尚未安装的包，请通过安装入口导入');
   if(item.source!==row.source||item.revision!==row.revision)throw Error('插件清单版本已变化，请通过安装入口更新');
   if(typeof item.enabled!=='boolean')throw Error('插件启用状态无效');const filters=packageFiltersSchema.parse(item.filters||{});
   if(item.enabled!==row.enabled||JSON.stringify(filters)!==JSON.stringify(row.filters))await this.db.query('UPDATE pi_packages SET enabled=$3,filters=$4,updated=now() WHERE id=$1 AND owner_id=$2',[row.id,owner,item.enabled,JSON.stringify(filters)]);
  }
 }
 async migrate(owner?:string){
  const owners=owner?[{owner_id:owner}]:await this.db.rows("SELECT DISTINCT owner_id FROM pi_packages WHERE scope IN ('workspace','personal')");
  for(const {owner_id}of owners)await this.db.transaction(async tx=>{
   await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[owner_id]);
   const old=(await tx.query("SELECT p.*,w.device_id,COALESCE(w.execution_target,p.execution_target) AS execution_target FROM pi_packages p LEFT JOIN workspace_catalog w ON w.id=p.workspace_id WHERE p.owner_id=$1 AND p.scope IN ('workspace','personal') ORDER BY p.updated DESC,p.created DESC,p.id",[owner_id])).rows;
   for(const source of new Set(old.map(row=>row.source))){
    const group=old.filter(row=>row.source===source),prior=(await tx.query("SELECT * FROM pi_packages WHERE owner_id=$1 AND scope='account' AND source=$2",[owner_id,source])).rows[0],chosen=prior||group[0];
    const legacy=group.map(row=>({id:row.id,revision:row.revision,workspace:row.workspace_id,scope:row.scope,target:row.execution_target,device:row.device_id}));
    // Keep conflicting historical records and their files for recovery. Only
    // the most recently configured package becomes the account default.
    for(const row of group)await tx.query("UPDATE pi_packages SET scope='legacy',workspace_id=NULL,metadata=metadata||jsonb_build_object('legacyInstallation',$2::jsonb) WHERE id=$1",[row.id,JSON.stringify(legacy.find(location=>location.id===row.id))]);
    // Never silently fall back to a different older local package when the
    // selected version's host is offline. Its snapshot can be recovered later.
    const metadata={...chosen.metadata,development:false,legacy:prior?chosen.metadata?.legacy||[]:[legacy[0]]};
    await tx.query("UPDATE pi_packages SET scope='account',workspace_id=NULL,execution_target='account',revision=$2,metadata=$3 WHERE id=$1",[chosen.id,prior?chosen.revision:randomUUID(),JSON.stringify(metadata)]);
   }
  });
  if(owner)await this.readIndex(owner);
 }
 async list(owner:string){
  await this.migrate(owner);
  const rows=await this.db.rows("SELECT id,source,revision,enabled,filters,metadata,created,updated FROM pi_packages WHERE owner_id=$1 AND scope='account' ORDER BY created DESC",[owner]);
  const state=await this.db.one('SELECT operation,runtimes FROM pi_package_state WHERE owner_id=$1',[owner]);
  return {packages:rows.map(({metadata,...row})=>({...row,metadata:{resources:metadata.resources,contributions:metadata.contributions,restoreRequired:metadata.restoreRequired},effective_enabled:row.enabled,effective_filters:row.filters})),operation:state?.operation||{},runtimes:Object.values(state?.runtimes||{}),cleanup:await this.cleanup.list(owner)};
 }
 private revisionPath(owner:string,id:string,revision:string){
  if(![id,revision].every(value=>/^[a-f0-9-]{36}$/.test(value)))throw Error('插件固定版本标识无效');
  return resolve(this.base(owner),'.revisions',id,revision+'.json');
 }
 private async remember(row:any){
  if(!row?.id||!row.revision)return;
  const file=this.revisionPath(row.owner_id,row.id,row.revision),directory=resolve(file,'..');await mkdir(directory,{recursive:true});
  if(await realpath(directory)!==directory)throw Error('插件版本目录包含链接');
  const temp=file+'.'+randomUUID()+'.tmp';await writeFile(temp,JSON.stringify(row),{flag:'wx',mode:0o600});await rename(temp,file);
 }
 async enabled(owner:string,pin?:{packageId:string;revision:string}){
  await this.migrate(owner);
  const rows=await this.db.rows("SELECT * FROM pi_packages WHERE owner_id=$1 AND scope='account' AND enabled=true AND NOT COALESCE((metadata->>'restoreRequired')::boolean,false) ORDER BY created",[owner]);
  if(pin){
   const index=rows.findIndex(row=>row.id===pin.packageId);if(index<0)throw new ConflictException('任务所需插件已停用或移除，请启用原插件后继续');
   if(rows[index].revision!==pin.revision){
    const saved=await readFile(this.revisionPath(owner,pin.packageId,pin.revision),'utf8').then(JSON.parse).catch(()=>null);
    if(!saved||saved.owner_id!==owner||saved.id!==pin.packageId||saved.revision!==pin.revision)throw new ConflictException('任务的固定插件版本暂不可用，请恢复原版本');
    rows[index]={...saved,enabled:true};
   }
  }
  return rows;
 }
 async report(owner:string,value:any){await this.db.query("INSERT INTO pi_package_state(owner_id,runtimes) VALUES($1,jsonb_build_object($2::text,$3::jsonb)) ON CONFLICT(owner_id) DO UPDATE SET runtimes=pi_package_state.runtimes||EXCLUDED.runtimes",[owner,value.target,JSON.stringify(value)]);}
 private async host(owner:string):Promise<Host>{
  const spaces=await this.db.rows("SELECT id,device_id,execution_target FROM workspace_catalog WHERE owner_id=$1 AND execution_target='desktop' AND archived_at IS NULL AND deleted_at IS NULL ORDER BY updated DESC",[owner]);
  return spaces.find(space=>space.device_id&&this.devices.online(space.device_id))||{id:'_account',execution_target:this.config.localRuntime?'host':'cloud'};
 }
 private async invoke(owner:string,host:Host,tool:string,args:any,signal?:AbortSignal){return this.devices.call(owner,{id:randomUUID(),taskId:args.id||randomUUID(),runId:'account-plugins',workspaceId:host.id,tool,authorized:true,deadline:null,args:{...args,scope:'account',ownerId:owner}},signal);}
 private async bundle(row:any,signal?:AbortSignal){
  if(row.bundle)return validatePackageBundle(row.bundle);
  for(const legacy of row.metadata?.legacy||[]){
   if(legacy.target==='cloud'){
    const original=resolve(this.config.dataDir,'plugins',row.owner_id,legacy.scope==='personal'?'_personal':legacy.workspace,legacy.id,legacy.revision);
    let dir=storage.unified(this.config.dataDir)?resolve(storage.account(this.config.dataDir,row.owner_id),'plugins',legacy.scope==='personal'?'legacy':'workspaces',...(legacy.scope==='personal'?[]:[storage.segment(legacy.workspace)]),legacy.id,legacy.revision):original;
    if(dir!==original&&!await realpath(dir).catch((error:any)=>{if(error.code==='ENOENT')return null;throw error;}))dir=original;
    try{
     if(await realpath(dir)!==dir)throw Error('旧扩展目录包含链接');
     const cwd=storage.workspace(this.config.dataDir,row.owner_id,legacy.workspace||'_account'),prefix=(legacy.scope==='personal'?'/personal-plugins/':'/plugins/')+legacy.id+'/'+legacy.revision;
     const value=await captureInstalledPackage(dir,cwd,prefix);await this.db.query('UPDATE pi_packages SET bundle=$2 WHERE id=$1 AND owner_id=$3',[row.id,JSON.stringify(value),row.owner_id]);return value;
    }catch(error){if((error as any).code!=='ENOENT')throw error;}
   }else{
    const spaces=await this.db.rows("SELECT id,device_id,execution_target FROM workspace_catalog WHERE owner_id=$1 AND execution_target='desktop' AND deleted_at IS NULL AND archived_at IS NULL ORDER BY (id=$2) DESC",[row.owner_id,legacy.workspace]);
    for(const host of spaces.filter(space=>space.device_id&&this.devices.online(space.device_id))){try{
     const value=validatePackageBundle(await this.invoke(row.owner_id,host,'plugin_export',{id:legacy.id,revision:legacy.revision},signal));await this.db.query('UPDATE pi_packages SET bundle=$2 WHERE id=$1 AND owner_id=$3',[row.id,JSON.stringify(value),row.owner_id]);return value;
    }catch(error){if(signal?.aborted)throw error;}}
   }
  }
  if(!row.source.startsWith('local:'))return undefined;
  throw new BadRequestException('旧本地扩展的源文件暂不可用，请打开原本地环境，或重新导入此扩展包');
 }
 private async install(row:any,host:Host,signal:AbortSignal,ensure=false){
  const environment=host.execution_target==='desktop'?'desktop:'+host.device_id:host.execution_target,key=[row.owner_id,row.id,row.revision,environment].join(':');
  const pending=this.preparing.get(key);if(pending)return pending;
  const run=(async()=>{
   const directory=resolve(this.base(row.owner_id),row.id,row.revision);
   if(ensure&&host.execution_target!=='desktop'){
    const deployed=await this.db.one('SELECT metadata FROM pi_package_deployments WHERE package_id=$1 AND environment=$2 AND revision=$3',[row.id,environment,row.revision]);
    if(deployed&&await readFile(resolve(directory,'settings.json')).then(()=>true,()=>false))return deployed.metadata;
   }
   const installation=row.installation?JSON.parse(this.config.decrypt(row.installation)):{},model=await this.db.one('SELECT options FROM models WHERE user_id=$1',[row.owner_id]);
   const npmCommand=harnessSettingsSchema.parse(model?.options?.harness||{}).npmCommand;
   const bundle=row.bundle||((row.source.startsWith('local:')||row.metadata?.legacy?.length)?await this.bundle(row,signal):undefined),source=row.metadata?.resolvedSource||row.source;
   let metadata;
   if(host.execution_target==='desktop')metadata=await this.invoke(row.owner_id,host,'plugin_install',{id:row.id,revision:row.revision,source,installation:{...installation,development:false},npmCommand,bundle,ensure},signal);
   else{
    await mkdir(directory,{recursive:true});let process:PluginProcess|undefined,installed=false;
    try{const local=host.execution_target==='host';process=local?PluginProcess.local(directory,true,{home:this.config.dataDir,ownerId:row.owner_id}):await this.cloud({id:row.id,revision:row.revision,owner_id:row.owner_id,workspace_id:'_account'},true);metadata=await process.request({type:'install',cwd:local?directory:'/work',directory:local?directory:'/account-plugins/'+row.id+'/'+row.revision,source,installation:{...installation,development:false},npmCommand,bundle},signal);installed=true;}
    finally{await process?.close();if(!installed)await this.removeDirectory(this.base(row.owner_id),row.id,row.revision);}
   }
   signal.throwIfAborted();
   // A new install is persisted after validation. Lazy deployments already
   // have a catalogue row and may record their cache immediately.
   if(ensure)await this.db.query('INSERT INTO pi_package_deployments(package_id,environment,revision,metadata) VALUES($1,$2,$3,$4) ON CONFLICT(package_id,environment) DO UPDATE SET revision=$3,metadata=$4',[row.id,environment,row.revision,JSON.stringify(metadata)]);
   return metadata;
  })();this.preparing.set(key,run);try{return await run;}finally{this.preparing.delete(key);}
 }
 async prepare(task:any,rows:any[],signal:AbortSignal){
  if(!rows.some(row=>row.scope==='account'))return;
  const host=await this.db.one('SELECT id,execution_target,device_id FROM workspace_catalog WHERE id=$1 AND owner_id=$2',[task.workspace_id,task.owner_id]);if(!host)throw new NotFoundException('工作空间不存在');
  for(const row of rows){signal.throwIfAborted();if(row.scope==='account')await this.install(row,host,signal,true);}
 }
 async change(owner:string,input:PackageChange){
  await this.migrate(owner);if(this.stopping)throw new ConflictException('服务正在关闭');
  const source=input.action==='install'?pluginSource(input.source):undefined;
  const filters=input.filters===undefined?undefined:packageFiltersSchema.parse(input.filters),installation=input.installation===undefined?undefined:packageInstallationSchema.parse(input.installation);
  if(installation?.development)throw new BadRequestException('扩展包统一使用源文件快照，请重新导入以更新本地代码');
  let bundle:any;
  if(input.bundle)try{bundle=validatePackageBundle(input.bundle);}catch(error){throw new BadRequestException((error as Error).message);}
  if(bundle&&!source?.startsWith('local:'))throw new BadRequestException('只有本地扩展包可以上传源文件');
  const hash=createHash('sha256').update(JSON.stringify(input)).digest('hex');
  const operation=await this.db.transaction(async tx=>{
   await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[owner]);
   const previous=(await tx.query('SELECT operation FROM pi_package_state WHERE owner_id=$1',[owner])).rows[0]?.operation;
   if(previous?.id===input.idempotencyKey){if(previous.requestHash!==hash)throw new ConflictException('操作标识已使用');return {...previous,duplicate:true};}
   if(previous?.status==='running')throw new ConflictException('扩展包操作仍在执行');
   const row=(await tx.query("SELECT * FROM pi_packages WHERE owner_id=$1 AND scope='account' AND "+(input.action==='install'?'source=$2':'id=$2'),[owner,source||input.id])).rows[0];
   if(input.action!=='install'&&!row)throw new NotFoundException('扩展包不存在');
   if(input.action==='install'&&source?.startsWith('local:')&&!bundle&&!row?.bundle&&!row?.metadata?.legacy?.length)throw new BadRequestException('请使用“导入本地包”选择扩展源文件');
   if(input.action==='enable'&&input.enabled&&row.metadata?.restoreRequired)throw new ConflictException('请先重新安装此扩展包');
   const busy=(await tx.query(`SELECT id FROM tasks WHERE owner_id=$1 AND (status IN ('running','queued','waiting') OR resource_refresh->>'status' IN ('running','cancelling') OR file_checkpoint_operation->>'status'='running' OR agent_state->'contextOperation'->>'status' IN ('running','cancelling','prepared')) LIMIT 1`,[owner])).rows.length;
   const jobs=(await tx.query("SELECT id FROM integration_jobs WHERE owner_id=$1 AND status IN ('running','queued') LIMIT 1",[owner])).rows.length;
   if(busy||jobs)throw new ConflictException('请等待正在执行的任务结束后更改扩展包');
   const value={id:input.idempotencyKey,status:'running',request:{action:input.action},requestHash:hash,packageId:row?.id||randomUUID(),source:source||row.source,revision:randomUUID(),startedAt:new Date().toISOString()};
   await tx.query('INSERT INTO pi_package_state(owner_id,operation) VALUES($1,$2) ON CONFLICT(owner_id) DO UPDATE SET operation=$2',[owner,JSON.stringify(value)]);return value;
  });
  if(operation.duplicate)return operation;
  const controller=new AbortController();
  const done=(async()=>{
   let staged:{row:any;host:Host}|undefined,committed=false;
   try{
    await this.closeOwner(owner);controller.signal.throwIfAborted();
    const prior=await this.db.one('SELECT * FROM pi_packages WHERE id=$1 AND owner_id=$2',[operation.packageId,owner]);
    if(['install','update'].includes(input.action)){
     const local=operation.source.startsWith('local:');
     const row={...prior,id:operation.packageId,owner_id:owner,source:operation.source,revision:operation.revision,bundle:bundle||(local?prior?.bundle:undefined),metadata:{legacy:local?prior?.metadata?.legacy:undefined},installation:installation===undefined?prior?.installation||'':this.config.encrypt(JSON.stringify(installation))};
     if(row.source.startsWith('local:'))row.bundle=await this.bundle(row,controller.signal);
     const host=await this.host(owner);staged={row,host};const metadata=await this.install(row,host,controller.signal);
     controller.signal.throwIfAborted();
     await this.remember(prior);
     await this.remember({...row,scope:'account',execution_target:'account',metadata,filters:filters??prior?.filters??{}});
     await this.db.transaction(async tx=>{
      await tx.query("INSERT INTO pi_packages(id,owner_id,source,revision,scope,execution_target,metadata,installation,filters,bundle) VALUES($1,$2,$3,$4,'account','account',$5,$6,$7,$8) ON CONFLICT(id) DO UPDATE SET revision=$4,metadata=$5,installation=$6,filters=$7,bundle=$8,updated=now()",[row.id,owner,row.source,row.revision,JSON.stringify(metadata),row.installation,JSON.stringify(filters??prior?.filters??{}),row.bundle?JSON.stringify(row.bundle):null]);
      await tx.query('INSERT INTO pi_package_deployments(package_id,environment,revision,metadata) VALUES($1,$2,$3,$4) ON CONFLICT(package_id,environment) DO UPDATE SET revision=$3,metadata=$4',[row.id,host.execution_target==='desktop'?'desktop:'+host.device_id:host.execution_target,row.revision,JSON.stringify(metadata)]);
     });
     committed=true;
    }else if(input.action==='enable')await this.db.query('UPDATE pi_packages SET enabled=$2,updated=now() WHERE id=$1',[operation.packageId,input.enabled]);
    else if(input.action==='configure')await this.db.query('UPDATE pi_packages SET filters=$2,updated=now() WHERE id=$1',[operation.packageId,JSON.stringify(filters)]);
    else{
     await this.removeDirectory(this.base(owner),operation.packageId);
     await this.removeRevisionRecords(owner,operation.packageId);
     await this.db.transaction(async tx=>{
      await this.cleanup.enqueue(tx,owner,operation.packageId);
      await tx.query('DELETE FROM pi_packages WHERE id=$1 AND owner_id=$2',[operation.packageId,owner]);
     });
     await this.cleanup.sweep();
    }
    operation.status='completed';
   }catch(error){
    operation.status=controller.signal.aborted?'interrupted':'failed';Object.assign(operation,{error:String((error as Error).message).slice(0,2000)});
    if(staged&&!committed)try{
     await this.removeDirectory(this.base(owner),staged.row.id,staged.row.revision);
     await this.removeRevisionRecords(owner,staged.row.id,staged.row.revision);
     if(staged.host.execution_target==='desktop'){
      await this.cleanup.enqueue(this.db,owner,staged.row.id,staged.row.revision,staged.host.device_id);
      await this.cleanup.sweep();
     }
    }catch(cleanup){Object.assign(operation,{cleanupError:String((cleanup as Error).message).slice(0,1000)});}
   }
   finally{try{await this.publishIndex(owner);}catch(error){operation.status='failed';Object.assign(operation,{error:'插件索引写入失败：'+String((error as Error).message).slice(0,1000)});}Object.assign(operation,{finishedAt:new Date().toISOString()});await this.db.query('UPDATE pi_package_state SET operation=$2 WHERE owner_id=$1',[owner,JSON.stringify(operation)]);}
  })().finally(()=>this.active.delete(operation.id));
  this.active.set(operation.id,{controller,done});void done.catch(error=>console.error('Account package operation:',error.message));return operation;
 }
 async cancel(owner:string,id:string){const row=await this.db.one('SELECT operation FROM pi_package_state WHERE owner_id=$1',[owner]);if(row?.operation?.id!==id)throw new ConflictException('扩展操作已变化');this.active.get(id)?.controller.abort();return row.operation;}
 private async removeRevisionRecords(owner:string,id:string,revision?:string){
  // revisionPath validates both identifiers before computing a cache path.
  const file=this.revisionPath(owner,id,revision||id),target=revision?file:resolve(file,'..');
  await this.removeCachePath(target);
 }
 private async removeCachePath(target:string){
  const actual=await realpath(target).catch((error:any)=>{if(error.code==='ENOENT')return null;throw error;});
  if(!actual)return;
  if(actual!==target)throw Error('扩展清理目录包含链接');
  await rm(target,{recursive:true,force:true,maxRetries:3,retryDelay:100});
 }
 private async removeDirectory(base:string,id:string,revision?:string){
  if(!/^[a-f0-9-]{36}$/.test(id)||revision&&!/^[a-f0-9-]{36}$/.test(revision))throw Error('扩展目录无效');
  const target=resolve(base,id,...revision?[revision]:[]),inside=relative(base,target);if(!inside||inside.startsWith('..')||isAbsolute(inside))throw Error('扩展目录无效');
  await this.removeCachePath(target);
 }
}
