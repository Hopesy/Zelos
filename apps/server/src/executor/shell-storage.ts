import {createHash} from 'node:crypto';
import {join,resolve} from 'node:path';
import {lstat} from 'node:fs/promises';
import type {DeviceCall} from '../device-execution.js';
import {createExecutionStorage,listExecutionStorage} from '../storage-execution.mjs';
import {reserveOwnedDirectoriesWrite} from '../storage-owned-write.mjs';
import {safeStorageDirectory} from '../storage-ledger.mjs';
import {newProcessOwnerName,processOwnerContext,recoverOwnedProcess} from '../native-process-owner.mjs';
import {processResourceUse,releaseProcessResources} from '../storage-process-resources.mjs';
import {capabilityCache} from '../storage-paths.mjs';

type Guard=Awaited<ReturnType<typeof createExecutionStorage>>;
type Identity={home:string;ownerId:string};
const normalized=(path:string)=>process.platform==='win32'?resolve(path).toLowerCase():resolve(path);

/** Directory admission and process ownership share the same durable generation.
 * The host supplies identity; the tool contributes no account or control path. */
export class ShellStorage {
 private recovery?:Promise<void>;
 private recovering=new Map<string,Guard>();
 private active=new Set<string>();
 private resources=new Map<string,ReturnType<typeof processResourceUse>>();
 private initialized=false;
 constructor(private stateDir:string,private identity:Identity){}
 private reserve(scope:{ownerId:string;workspaceId:string;taskId:string},paths:{project:string;logs:string;temporary:string}){
  return ({taskRoot,...request}:any)=>reserveOwnedDirectoriesWrite(this.identity.home,scope,{...request,targetRoot:taskRoot,
   accountPaths:[this.stateDir,paths.project],workspacePaths:Object.values(paths),taskPaths:Object.values(paths)});
 }
 recover(){
  if(process.platform!=='win32')return Promise.resolve();
  if(this.initialized&&!this.recovering.size)return Promise.resolve();
  return this.recovery??=this.reconcile().then(()=>{this.initialized=true;}).finally(()=>{this.recovery=undefined;});
 }
 retryPending(){return this.recovering.size?this.recover():Promise.resolve();}
 private async reconcile(){
  const records=await listExecutionStorage(this.identity.home,{kind:'desktop-shell'}),stopped=new Map<string,Promise<unknown>>();
  // A committed settlement may lose its acknowledgement. Its live handle still
  // needs closing even though discovery already sees a terminal receipt.
  for(const guard of this.recovering.values())if(!records.some(record=>record.operationId===guard.operationId))records.push({operationId:guard.operationId,scope:guard.scope,external:guard.external});
  for(const record of records){
   const {external,scope,operationId}=record,context=external.context;
   if(!context?.executorState||normalized(context.executorState)!==normalized(this.stateDir))continue;
   if(this.active.has(operationId))continue;
   if(scope.ownerId!==this.identity.ownerId||scope.taskId!==context.taskId||scope.workspaceId!==context.workspaceId||
    normalized(context.paths?.logs||'')!==normalized(join(this.stateDir,'command-logs',scope.taskId))||
    normalized(context.paths?.temporary||'')!==normalized(join(this.stateDir,'logs',scope.taskId))||
    !Object.values(context.paths).some(path=>typeof path==='string'&&normalized(path)===normalized(external.path)))throw Object.assign(Error('Shell 恢复目录归属待核对'),{code:'STORAGE_INVALID_SCOPE'});
   let guard=this.recovering.get(operationId);
   if(!guard){
    guard=await createExecutionStorage(this.identity.home,{...external,root:external.path,scope},{reserve:this.reserve(scope,context.paths),record});
    this.recovering.set(operationId,guard);
   }
   const key=JSON.stringify([external.name,context.sessionId]);
   const remove=()=>{let proof=stopped.get(key);if(!proof){proof=(async()=>{
    await recoverOwnedProcess({name:external.name,sessionId:context.sessionId});
    if(context.privateRoot){
     if(normalized(context.privateRoot)!==normalized(join(context.paths.logs,'.resources-'+createHash('sha256').update(external.name).digest('hex').slice(0,24))))throw Object.assign(Error('Shell 资源恢复目录无效'),{code:'STORAGE_INVALID_SCOPE'});
     await this.resources.get(external.name)?.close({reclaimed:false});await releaseProcessResources(external.name,context);this.resources.delete(external.name);
    }
   })();stopped.set(key,proof);}return proof;};
   await guard.stop(remove,'failed');this.recovering.delete(operationId);
  }
 }
 async prepare(call:DeviceCall,project:string,env:NodeJS.ProcessEnv){
  await this.recover();
  const scope={ownerId:this.identity.ownerId,workspaceId:call.workspaceId,taskId:call.taskId};
  const paths={project:resolve(project),logs:join(this.stateDir,'command-logs',call.taskId),temporary:join(this.stateDir,'logs',call.taskId)};
  for(const path of Object.values(paths))await safeStorageDirectory(path,{create:true});
  const name=newProcessOwnerName(),owner=await processOwnerContext(env);
  let resourceContext: {privateRoot:string;privateIdentity:string}|undefined;
  if(call.shellSandbox){const privateRoot=join(paths.logs,'.resources-'+createHash('sha256').update(name).digest('hex').slice(0,24));await safeStorageDirectory(privateRoot,{create:true});const info=await lstat(privateRoot,{bigint:true});resourceContext={privateRoot,privateIdentity:`${info.dev}:${info.ino}`};}
  const context={...owner,...resourceContext,executorState:resolve(this.stateDir),taskId:call.taskId,runId:call.runId,workspaceId:call.workspaceId,paths};
  const guards:Guard[]=[];
  try{
   for(const [area,root] of Object.entries(paths)){
    const key=createHash('sha256').update(JSON.stringify([context.executorState,call.taskId,call.runId,call.workspaceId,paths.project,area])).digest('hex');
    guards.push(await createExecutionStorage(this.identity.home,{key,name,root,scope,kind:'desktop-shell',context},
      {reserve:this.reserve(scope,paths),chunkBytes:262144,chunkFiles:16}));
   }
  }catch(error){
   // No process has started yet. A failed admission releases only these new records.
   const cleanup=await Promise.allSettled(guards.map(async guard=>{
    try{await guard.stop(async()=>{},'failed');}catch(failure){this.recovering.set(guard.operationId,guard);throw failure;}
   }));
   const failures=cleanup.filter((value):value is PromiseRejectedResult=>value.status==='rejected');
   if(failures.length)throw new AggregateError([error,...failures.map(value=>value.reason)],'Shell 准入后的预算结算待恢复');throw error;
  }
  for(const guard of guards)this.active.add(guard.operationId);
  const active=this.active,recovering=this.recovering;
  const resources=resourceContext?processResourceUse(name,context):undefined;if(resources)this.resources.set(name,resources);
  const releaseResources=async()=>{if(resources){await resources.close({reclaimed:false});await releaseProcessResources(name,context);this.resources.delete(name);}};
  return {name,guards,resources,cache:capabilityCache(this.stateDir),signal:AbortSignal.any([...guards.map(guard=>guard.signal),...resources?[resources.signal]:[]]),
   start(onViolation:(error:unknown)=>Promise<void>){for(const guard of guards)guard.start(onViolation);},
   async stop(remove:()=>Promise<unknown>){
    const settled=new Set<string>();
    try{await remove();await releaseResources();for(const guard of guards){await guard.stop(async()=>{});active.delete(guard.operationId);recovering.delete(guard.operationId);settled.add(guard.operationId);}}
    catch(error){for(const guard of guards)if(!settled.has(guard.operationId)){active.delete(guard.operationId);recovering.set(guard.operationId,guard);}throw error;}
   },
   recover:()=>recoverOwnedProcess({name,...owner},env),
  };
 }
}
