import { createRequire } from 'node:module';
import { resolve,join,relative,isAbsolute } from 'node:path';
import { storageLocation,reserveStorageWrite } from './storage-governance.mjs';
import { openStorageLedger,safeStorageDirectory } from './storage-ledger.mjs';
import { resolveStorageBudget } from './storage-budget.mjs';
import { runtimeRoot } from './executor/runtime-storage.mjs';
import { setTimeout as delay } from 'node:timers/promises';

const layout=createRequire(import.meta.url)('../storage-layout.cjs');
const inside=(root,path)=>{const part=relative(root,path);return !isAbsolute(part)&&part!=='..'&&!part.startsWith('..\\')&&!part.startsWith('../');};
const invalid=()=>Object.assign(Error('桌面存储范围与可信授权不一致'),{code:'STORAGE_INVALID_SCOPE'});

/** Identity comes from the authenticated desktop/CLI host, independently of tool arguments. */
export async function bindDesktopStorage(stateDir,{ownerId,home}={}) {
  layout.segment(ownerId);stateDir=await safeStorageDirectory(stateDir,{create:true});
  const location=await storageLocation(home||stateDir);
  if(!inside(location.root,stateDir))throw invalid();
  const policy=resolveStorageBudget(location.settings,{ownerId}),ledger=await openStorageLedger(location.directory);
  try{
    // A project containing the local home can already own the accounting root.
    // Keep the executor's exclusive scope bound to its original directory.
    const root=await ledger.registerAccountingRoot(location.root,{instanceId:location.instanceId,policy,widen:false});
    const measurements=[{scope:{},relativePath:relative(root.path,location.root)},{scope:{ownerId},relativePath:relative(root.path,stateDir),exclusive:true}];
    await ledger.registerScopePaths(root.id,measurements);
  } finally {ledger.close();}
  return location;
}

/** Private task snapshots and exact historical Zelos runtime namespaces; source project files stay outside these scopes.
 * @param {string} stateDir
 * @param {{ownerId:string,workspaceId:string,taskId:string,projectRoot:string}} scope
 * @param {{home?:string,taskRoot:string,workspaceLayout?:number,bytes:number,files?:number,signal?:AbortSignal}} options
 */
export async function reserveDesktopWorkspaceWrite(stateDir,{ownerId,workspaceId,taskId,projectRoot},{home,taskRoot,workspaceLayout=3,...write}) {
  for(const value of [ownerId,workspaceId,taskId])layout.segment(value);
  stateDir=resolve(stateDir);projectRoot=resolve(projectRoot);taskRoot=resolve(taskRoot);
  const base=await bindDesktopStorage(stateDir,{home,ownerId});
  const workspace=workspaceLayout===3?runtimeRoot(stateDir,projectRoot):join(projectRoot,workspaceLayout>=2?'.zelos/runtime':'.zelos-tasks');
  const expected=join(workspace,...(workspaceLayout>=2?['tasks',taskId]:[taskId]));
  if(relative(expected,taskRoot)!=='')throw invalid();
  await safeStorageDirectory(taskRoot,{create:true});
  const location=inside(base.root,workspace)?base:{...base,root:await safeStorageDirectory(workspace)};
  if(location.root!==base.root){
    const policy=resolveStorageBudget(base.settings,{ownerId}),ledger=await openStorageLedger(base.directory);
    try{
      const {id:rootId,path}=await ledger.registerAccountingRoot(base.root,{instanceId:base.instanceId,policy,widen:false});
      const measured=[{scope:{},relativePath:relative(path,base.root)},{scope:{ownerId},relativePath:relative(path,stateDir)}].filter(item=>{const name=item.scope.ownerId?'account':'instance';return policy.limits[name+'MiB']!==null||policy.limits[name+'Files']!==null;});
      for(let attempt=0;measured.length;attempt++)try{await ledger.measure(rootId,measured,{allowActive:true});break;}catch(error){if(error.code!=='STORAGE_MEASUREMENT_CHANGED'||attempt>=7)throw error;await delay(10*(attempt+1),undefined,{signal:write.signal});}
    } finally {ledger.close();}
  }
  const accountPath=inside(base.root,workspace)&&workspaceLayout===3?stateDir:workspace;
  const scope={ownerId,workspaceId,taskId};
  const measurements=[{scope:{},relativePath:''},{scope:{ownerId},relativePath:relative(location.root,accountPath),exclusive:true},
    {scope:{ownerId,workspaceId},relativePath:relative(location.root,workspace)},{scope,relativePath:relative(location.root,taskRoot)}];
  return reserveStorageWrite(location.root,{...write,scope,location,measurements});
}
