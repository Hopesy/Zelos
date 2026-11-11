import {createHash} from 'node:crypto';
import {join,resolve} from 'node:path';
import {mkdir,lstat,readFile,readdir,open} from './guarded-fs.mjs';
import {safeStorageDirectory,openStorageLedger} from './storage-ledger.mjs';
import {StorageResourceUse} from './storage-resource-lifecycle.mjs';
import {StorageResources} from './storage-resources.mjs';
import {requestStorageMaintenance} from './storage-maintenance-events.mjs';

const fail=()=>Object.assign(Error('进程资源租约恢复记录待核对'),{code:'STORAGE_INVALID_SCOPE'});
const hash=value=>createHash('sha256').update(value).digest('hex');
async function root(context){await safeStorageDirectory(context.privateRoot);const value=await lstat(context.privateRoot,{bigint:true});if(`${value.dev}:${value.ino}`!==context.privateIdentity)throw fail();return join(context.privateRoot,'resource-uses');}
/** Journal each coordinator before acquisition; every dependency lease carries
 * the same immutable Job identity, including leases acquired just before a crash. */
export function processResourceUse(name,context){
 let pending=Promise.resolve();
 const record=async reference=>{
  const directory=await root(context),coordinator=resolve(reference.coordinator),bytes=JSON.stringify({version:1,coordinator});
  if(Buffer.byteLength(bytes)>8192)throw fail();await mkdir(directory,{recursive:true});await safeStorageDirectory(directory);
  const path=join(directory,hash(coordinator)+'.json');
  try{const file=await open(path,'wx',0o600);try{await file.writeFile(bytes);await file.sync();}finally{await file.close();}}
  catch(error){if(error.code!=='EEXIST')throw error;const stat=await lstat(path);if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||stat.size!==Buffer.byteLength(bytes)||await readFile(path,'utf8')!==bytes)throw fail();}
 };
 return new StorageResourceUse({consumer:'process:'+name,writer:'external',generation:name,onRetain:reference=>{
  const work=pending.then(()=>record(reference));pending=work.catch(()=>{});return work;
 }});
}
/** The caller has already awaited OS zero-members proof. Retain journals until
 * private cleanup so a failed cross-coordinator release retries idempotently. */
export async function releaseProcessResources(name,context){
 const directory=await root(context);let names;
 try{await safeStorageDirectory(directory);names=await readdir(directory);}catch(error){if(error.code==='ENOENT')return;throw error;}
 if(names.length>32)throw fail();
 const coordinators=[];
 for(const file of names){if(!/^[a-f0-9]{64}\.json$/.test(file))throw fail();const path=join(directory,file),stat=await lstat(path);if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||stat.size>8192)throw fail();
  const record=JSON.parse(await readFile(path,'utf8'));if(record.version!==1||typeof record.coordinator!=='string'||hash(resolve(record.coordinator))+'.json'!==file)throw fail();
  coordinators.push(resolve(record.coordinator));
 }
 for(const coordinator of coordinators){await safeStorageDirectory(coordinator);await lstat(join(coordinator,'control.sqlite'));
  const ledger=await openStorageLedger(coordinator);try{new StorageResources(ledger).releaseGeneration(name);}finally{ledger.close();}
  requestStorageMaintenance({coordinator,reason:'resource-released'});
 }
}
