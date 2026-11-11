import {createHash} from 'node:crypto';
import {join,resolve} from 'node:path';
import {createRequire} from 'node:module';
import {mkdirSync,writeFileSync} from 'node:fs';
import {ProcessStorage} from './storage-process.mjs';
import {mkdir} from './guarded-fs.mjs';
import {listExecutionStorage} from './storage-execution.mjs';
const managers=new Map();
const hash=value=>createHash('sha256').update(value).digest('hex').slice(0,24);
/** Trusted host coordinates, kept outside provider options and plugin messages. */
export function privateProcessStorage(context={}){
 const fixtureHome=!context.home&&process.env.ZELOS_TEST_TEMP?join(process.env.ZELOS_TEST_TEMP,'ph'):undefined;
 const home=resolve(context.home||fixtureHome||createRequire(import.meta.url)('../runtime-home.cjs').layout().dataDir);
 // Isolated standalone consumers must never enroll their test capsule's parent
 // as a shared legacy instance. Production callers pass authenticated homes.
 if(fixtureHome){mkdirSync(join(home,'state'),{recursive:true});try{writeFileSync(join(home,'state','layout.json'),JSON.stringify({version:3,scope:'local'}),{flag:'wx',mode:0o600});}catch(error){if(error.code!=='EEXIST')throw error;}}
 const ownerId=context.ownerId||'host-'+hash(home),stateDir=resolve(context.stateDir||join(home,'cache','private-processes',hash(ownerId)));
 const key=JSON.stringify([home,ownerId,stateDir]);let processes=managers.get(key);
 if(!processes){processes=new ProcessStorage(stateDir,{home,ownerId});managers.set(key,processes);}
 return {...context,processes,home,stateDir,ownerId};
}
export async function preparePrivateProcess(context={},env=process.env){
 const selected=privateProcessStorage(context),budget=await selected.processes.prepare({workspaceId:selected.workspaceId,taskId:selected.taskId,category:context.category||'plugin'},env);
 try{const root=budget.privateRoot;await mkdir(join(root,'host'));await mkdir(join(root,'worker'));
  const descriptor={home:selected.home,scope:budget.scope,root,identity:budget.context.privateIdentity,generation:budget.name,accountPaths:[selected.stateDir],paths:budget.context.paths};
  return {budget,descriptor};
 }catch(error){await budget.finish().catch(()=>{});throw error;}
}
export async function recoverPrivateProcesses(home){
 if(process.platform!=='win32')return;
 const records=await listExecutionStorage(home,{kind:'desktop-process'}),seen=new Set();
 for(const record of records){const ownerId=record.scope.ownerId,stateDir=join(resolve(home),'cache','private-processes',hash(ownerId));
  if(resolve(record.external.context?.executorState||'.').toLowerCase()!==stateDir.toLowerCase()||seen.has(ownerId))continue;seen.add(ownerId);
  try{await privateProcessStorage({home,ownerId}).processes.recover();}catch(error){if(error.code!=='STORAGE_OPERATION_BUSY')throw error;}
 }
}
export {wireAdmission} from './plugin-wire-storage.mjs';
