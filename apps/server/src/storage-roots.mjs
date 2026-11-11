import { lstat } from 'node:fs/promises';
import { resolve, relative, isAbsolute, join } from 'node:path';
import { safeStorageDirectory } from './storage-ledger.mjs';
import { storageLocation } from './storage-governance.mjs';
import { storagePathHints } from './storage-paths.mjs';

export const storagePathKey = path => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path);
export const insideStoragePath = (base,path) => { const value=relative(base,path);return !isAbsolute(value)&&value!=='..'&&!value.startsWith('..\\')&&!value.startsWith('../'); };

/** Fixed known paths only; discovering state never initializes coordinators or enrolls unknown directories. */
export async function discoverStorageRoots(path,{signal}={}) {
  path=resolve(path);const locations=new Map(),missing=[],errors=[];
  try{await safeStorageDirectory(path);}catch(error){return {path,locations:[],missing:error.code==='ENOENT'?[path]:[],errors:error.code==='ENOENT'?[]:[{path,code:error.code||'STORAGE_ROOT_ERROR'}]};}
  for(const hint of new Set(storagePathHints(path).map(value=>resolve(value)))) {
    signal?.throwIfAborted();
    try {
      const location=await storageLocation(hint,{create:false});
      await safeStorageDirectory(location.directory);
      const file=await lstat(join(location.directory,'control.sqlite'));
      if(!file.isFile()||file.isSymbolicLink()||file.nlink!==1)throw Object.assign(Error('协调账本类型无效'),{code:'STORAGE_UNSAFE_PATH'});
      const key=storagePathKey(location.directory);
      let group=locations.get(key);if(!group){group={directory:location.directory,scopes:[]};locations.set(key,group);}
      if(!group.scopes.some(value=>storagePathKey(value)===storagePathKey(location.root)))group.scopes.push(location.root);
    } catch(error) {if(error.code==='ENOENT')missing.push(hint);else errors.push({path:hint,code:String(error.code||'STORAGE_DISCOVERY_ERROR').slice(0,100)});}
  }
  return {path,locations:[...locations.values()],missing,errors};
}
