import {join,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {lstat} from './guarded-fs.mjs';
import {reserveOwnedDirectoriesWrite} from './storage-owned-write.mjs';
import {safeStorageDirectory} from './storage-ledger.mjs';
import {storageLocation,reserveStorageWrite} from './storage-governance.mjs';
export function wireAdmission(descriptor){
 const directories=new Map();let binding;
 const changed=()=>Object.assign(Error('插件临时目录身份已变化'),{code:'STORAGE_ROOT_CHANGED'});
 const verify=async(directory)=>{await safeStorageDirectory(descriptor.root);const value=await lstat(descriptor.root,{bigint:true});if(`${value.dev}:${value.ino}`!==descriptor.identity)throw changed();
  if(directory){if(!['host','worker'].some(name=>resolve(directory)===join(descriptor.root,name)))throw changed();const value=await lstat(directory,{bigint:true}),id=`${value.dev}:${value.ino}`;if(!value.isDirectory()||value.isSymbolicLink()||directories.has(directory)&&directories.get(directory)!==id)throw changed();directories.set(directory,id);}
 };
 return {verify,reserve:async(bytes)=>{
  const external={kind:'plugin-wire',key:randomUUID(),name:descriptor.generation,path:descriptor.root,identity:descriptor.identity};
  // The immutable generation keeps its authenticated mappings. Subsequent
  // attachments reuse those mappings while refreshing policy and root identity.
  if(binding)return reserveStorageWrite(binding.location.root,{bytes,files:1,writer:'external',external,scope:descriptor.scope,measurements:binding.measurements,
   location:{...await storageLocation(descriptor.home),root:binding.location.root}});
  const held=await reserveOwnedDirectoriesWrite(descriptor.home,descriptor.scope,{targetRoot:descriptor.root,accountPaths:descriptor.accountPaths,
   workspacePaths:descriptor.scope.workspaceId?descriptor.paths:[],taskPaths:descriptor.scope.taskId?descriptor.paths:[],bytes,files:1,writer:'external',external});
  binding={location:held.location,measurements:held.measurements};return held;
 }};
}
