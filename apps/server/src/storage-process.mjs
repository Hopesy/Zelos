import { createHash, randomUUID } from 'node:crypto';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { mkdir, readdir, rm, rmdir, lstat } from './guarded-fs.mjs';
import { safeStorageDirectory } from './storage-ledger.mjs';
import { createExecutionStorage, listExecutionStorage } from './storage-execution.mjs';
import { reserveOwnedDirectoriesWrite } from './storage-owned-write.mjs';
import { newProcessOwnerName, processOwnerContext, recoverOwnedProcess, startOwnedProcess } from './native-process-owner.mjs';
import {processResourceUse,releaseProcessResources} from './storage-process-resources.mjs';
import {startSandboxedProcess} from './windows-sandbox.mjs';
import {capabilityCache} from './storage-paths.mjs';

const normalized=path=>process.platform==='win32'?resolve(path).toLowerCase():resolve(path);
const inside=(root,path)=>{const part=relative(root,path);return !isAbsolute(part)&&part!=='..'&&!part.startsWith('..\\')&&!part.startsWith('../');};
const fail=()=>Object.assign(Error('外部进程的存储归属待核对'),{code:'STORAGE_INVALID_SCOPE'});
const identity=async path=>{await safeStorageDirectory(path);const value=await lstat(path,{bigint:true});return `${value.dev}:${value.ino}`;};
const active=new Set();
const scopeDigest=scope=>createHash('sha256').update(JSON.stringify(scope)).digest();

/** Host-owned Office/Skill/MCP generations share the existing directory ledger
 * and OS owner. No business command, protocol or Pi tool loop lives here. */
export class ProcessStorage {
  constructor(stateDir,{home=stateDir,ownerId='executor-'+createHash('sha256').update(resolve(stateDir)).digest('hex')}={}) {
    this.stateDir=resolve(stateDir);this.home=home;this.ownerId=ownerId;this.pending=new Map();this.resourceUses=new Map();
  }
  reserve(scope,paths){return ({taskRoot,...request})=>reserveOwnedDirectoriesWrite(this.home,scope,{...request,targetRoot:taskRoot,
    accountPaths:[this.stateDir,...paths],workspacePaths:scope.workspaceId?paths:[],taskPaths:scope.taskId?paths:[]});}
  async clean(context){
    const root=context.privateRoot,parts=relative(join(this.stateDir,'process-jobs'),root).split(/[\\/]/),digest=scopeDigest(context.scope);
    // Base64url keeps the same 96-bit scope and UUID entropy while shortening
    // native-tool paths. Retain recovery for the earlier hexadecimal layout.
    const valid=parts.length===2&&(parts[0]===digest.subarray(0,12).toString('base64url')&&/^[A-Za-z0-9_-]{22}$/.test(parts[1])||
      parts[0]===digest.toString('hex').slice(0,24)&&/^[a-f0-9-]{36}$/.test(parts[1]));
    if(!valid||await identity(root)!==context.privateIdentity)throw fail();
    // The root stays present until all directory reservations are settled.
    for(const name of await readdir(root))await rm(join(root,name),{recursive:true,force:true,maxRetries:3});
    if(await identity(root)!==context.privateIdentity)throw fail();
  }
  recover(){
    if(process.platform!=='win32')return Promise.resolve();
    if(this.initialized&&!this.pending.size)return Promise.resolve();
    return this.recovery??=this.reconcile().then(()=>{this.initialized=true;}).finally(()=>{this.recovery=undefined;});
  }
  async reconcile(){
    const records=await listExecutionStorage(this.home,{kind:'desktop-process'}),groups=new Map();
    for(const guard of this.pending.values())if(!records.some(record=>record.operationId===guard.operationId))records.push({operationId:guard.operationId,scope:guard.scope,external:guard.external});
    for(const record of records){
      const context=record.external.context;
      if(normalized(context?.executorState||'.')!==normalized(this.stateDir)||active.has(record.operationId))continue;
      if(record.scope.ownerId!==this.ownerId||context.ownerId!==this.ownerId||JSON.stringify(context.scope)!==JSON.stringify(record.scope)||!Array.isArray(context.paths)||context.paths.length>8||
        !context.paths.includes(record.external.path)||!inside(this.stateDir,context.privateRoot)||!context.paths.some(path=>inside(path,context.privateRoot)))throw fail();
      let guard=this.pending.get(record.operationId);
      if(!guard){guard=await createExecutionStorage(this.home,{...record.external,root:record.external.path,scope:record.scope},{record,reserve:this.reserve(record.scope,context.paths)});this.pending.set(record.operationId,guard);}
      const key=record.external.name;let group=groups.get(key);if(!group){group={context,guards:[],name:key};groups.set(key,group);}group.guards.push(guard);
    }
    for(const group of groups.values()){
      let proof;
      const remove=()=>proof??=(async()=>{await recoverOwnedProcess({name:group.name,sessionId:group.context.sessionId});await this.resourceUses.get(group.name)?.close({reclaimed:false});await releaseProcessResources(group.name,group.context);await this.clean(group.context);})();
      for(const guard of group.guards)await guard.stop(remove,'failed');
      await rmdir(group.context.privateRoot).catch(error=>{if(error.code!=='ENOENT')throw error;});
      for(const guard of group.guards)this.pending.delete(guard.operationId);
      this.resourceUses.delete(group.name);
    }
  }
  /** identity and paths are supplied by the authenticated host, never tool args.
   * @param {{taskId?:string,workspaceId?:string,project?:string,paths?:string[],category?:string}} input
   */
  async prepare({taskId,workspaceId,project,paths:additional=[],category='tool'},env=process.env){
    await this.recover();
    const scope={ownerId:this.ownerId,...workspaceId?{workspaceId}:{},...taskId?{taskId}:{}};
    const runRoot=join(this.stateDir,'process-jobs',scopeDigest(scope).subarray(0,12).toString('base64url'));
    await safeStorageDirectory(runRoot,{create:true});
    const privateRoot=join(runRoot,Buffer.from(randomUUID().replaceAll('-',''),'hex').toString('base64url'));await mkdir(privateRoot);
    const temporary=join(privateRoot,'tmp');
    const candidates=[project,...additional,runRoot].filter(Boolean).map(resolvePath=>resolve(resolvePath));
    const paths=[...new Set(candidates)].sort((a,b)=>a.length-b.length).filter((path,index,all)=>!all.slice(0,index).some(parent=>inside(parent,path)));
    const guards=[];let context,name;
    try{
      await mkdir(temporary);
      for(const path of paths)await safeStorageDirectory(path,{create:true});
      name=newProcessOwnerName();context={...await processOwnerContext(env),executorState:this.stateDir,ownerId:this.ownerId,privateRoot,
        privateIdentity:await identity(privateRoot),paths,category,scope};
      for(const root of paths){
        const key=createHash('sha256').update(JSON.stringify([name,root])).digest('hex');
        const guard=await createExecutionStorage(this.home,{key,name,root,scope,kind:'desktop-process',context},
          {reserve:this.reserve(scope,paths),chunkBytes:262144,chunkFiles:16});
        guards.push(guard);active.add(guard.operationId);
      }
    }catch(error){
      let cleanup;const remove=()=>cleanup??=context?this.clean(context):Promise.resolve();
      for(const guard of guards)try{await guard.stop(remove,'failed');active.delete(guard.operationId);}catch{active.delete(guard.operationId);this.pending.set(guard.operationId,guard);}
      if(!guards.some(guard=>this.pending.has(guard.operationId))){await safeStorageDirectory(privateRoot);await rm(privateRoot,{recursive:true,force:true});}
      throw error;
    }
    const resources=processResourceUse(name,context),signal=AbortSignal.any([...guards.map(guard=>guard.signal),resources.signal]);let finishing,finished=false,owner,launchAttempted=false;
    this.resourceUses.set(name,resources);
    const stop=()=>owner?owner.stop():launchAttempted?recoverOwnedProcess({name,sessionId:context.sessionId},env):Promise.resolve();
    return {name,privateRoot,temporary,scope,context,guards,resources,signal,env:{...env,TEMP:temporary,TMP:temporary,TMPDIR:temporary},
      check:async()=>{for(const guard of guards)await guard.check();},
      start:onViolation=>{for(const guard of guards)guard.start(onViolation);},
      stop,
      launch:async options=>{
        if(launchAttempted)throw Error('外部进程代次已经启动');launchAttempted=true;
        const combined=options.signal?AbortSignal.any([options.signal,signal]):signal;
        for(const guard of guards)guard.start(()=>stop());
        const {filesystem,...launch}=options;
        owner=await (filesystem?startSandboxedProcess:startOwnedProcess)({...launch,...(filesystem?{filesystem,cache:capabilityCache(this.stateDir),resources}:{}),name,env:{...(options.env||env),TEMP:temporary,TMP:temporary,TMPDIR:temporary},signal:combined});
        return owner;
      },
      finish:(remove=stop,outcome='completed')=>{
        if(finished)return Promise.resolve();
        return finishing??=(async()=>{
          let stopped;const cleanup=()=>stopped??=(async()=>{await remove();await resources.close({reclaimed:false});await releaseProcessResources(name,context);await this.clean(context);})();
          try{
            for(const guard of guards){await guard.stop(cleanup,outcome);active.delete(guard.operationId);this.pending.delete(guard.operationId);}
            await rmdir(privateRoot).catch(error=>{if(error.code!=='ENOENT')throw error;});this.resourceUses.delete(name);finished=true;
          }catch(error){for(const guard of guards){active.delete(guard.operationId);this.pending.set(guard.operationId,guard);}throw error;}
        })().finally(()=>{finishing=undefined;});
      },
    };
  }
}
