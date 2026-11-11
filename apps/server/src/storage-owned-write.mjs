import {resolve,relative,isAbsolute} from 'node:path';
import {storageLocation,reserveStorageWrite} from './storage-governance.mjs';
import {openStorageLedger,safeStorageDirectory} from './storage-ledger.mjs';
import {resolveStorageBudget} from './storage-budget.mjs';

const inside=(root,path)=>{const part=relative(root,path);return !isAbsolute(part)&&part!=='..'&&!part.startsWith('../')&&!part.startsWith('..\\');};

/** Host-owned directory mapping. Arguments come from authenticated records and
 * validated grants; budget registration grants no reclamation authority.
 * @param {string} home
 * @param {{ownerId:string,workspaceId?:string,taskId?:string}} scope
 * @param {{targetRoot:string,accountPaths:string[],workspacePaths?:string[],taskPaths?:string[],exclusiveAccountPaths?:boolean,bytes:number,files?:number,signal?:AbortSignal,operationId?:string,writer?:'host'|'external',external?:object,window?:boolean,resume?:boolean}} options
 */
export async function reserveOwnedDirectoriesWrite(home,scope,{targetRoot,accountPaths,workspacePaths=[],taskPaths=[],exclusiveAccountPaths=false,...write}){
  const location=await storageLocation(home),policy=resolveStorageBudget(location.settings,{ownerId:scope.ownerId});
  const ledger=await openStorageLedger(location.directory);
  let target,measurements;
  try{
    ledger.validateScope(scope);
    if(!scope.ownerId||!Array.isArray(accountPaths)||!accountPaths.length||!Array.isArray(workspacePaths)||!Array.isArray(taskPaths)||
      !scope.workspaceId&&workspacePaths.length||!scope.taskId&&taskPaths.length)throw Object.assign(Error('宿主写入目录归属无效'),{code:'STORAGE_INVALID_SCOPE'});
    const entries=[...accountPaths.map(path=>({path,scope:{ownerId:scope.ownerId},exclusive:exclusiveAccountPaths})),
      ...workspacePaths.map(path=>({path,scope:{ownerId:scope.ownerId,workspaceId:scope.workspaceId}})),...taskPaths.map(path=>({path,scope}))];
    if(entries.length>32||entries.some(item=>typeof item.path!=='string'))throw Object.assign(Error('宿主写入目录清单无效'),{code:'STORAGE_INVALID_SCOPE'});
    targetRoot=resolve(targetRoot);
    if(!accountPaths.some(path=>inside(resolve(path),targetRoot))||scope.workspaceId&&!workspacePaths.some(path=>inside(resolve(path),targetRoot))||scope.taskId&&!taskPaths.some(path=>inside(resolve(path),targetRoot)))throw Object.assign(Error('写入位置缺少完整归属'),{code:'STORAGE_INVALID_SCOPE'});
    for(const path of [...new Set([location.root,...entries.map(item=>resolve(item.path)),targetRoot])].sort((a,b)=>a.length-b.length)){
      write.signal?.throwIfAborted();await safeStorageDirectory(path,{create:true});
      await ledger.registerAccountingRoot(path,{instanceId:location.instanceId,policy});
    }
    const roots=ledger.db.prepare('SELECT * FROM roots WHERE instance=?').all(location.instanceId);
    for(const root of roots){
      const plans=[{scope:{},relativePath:''},...entries.filter(item=>inside(root.path,resolve(item.path))).map(item=>({...item,relativePath:relative(root.path,resolve(item.path))}))];
      // Only the central home and declared directories are enrolled by this call.
      if(plans.length===1&&!inside(root.path,location.root))continue;
      await ledger.registerScopePaths(root.id,plans);
      if(inside(root.path,targetRoot)){target=root;measurements=plans;}
    }
    if(!target)throw Object.assign(Error('写入目录登记已变化'),{code:'STORAGE_MEASUREMENT_CHANGED'});
  }finally{ledger.close();}
  return reserveStorageWrite(target.path,{...write,scope,location:{...location,root:target.path},measurements});
}
