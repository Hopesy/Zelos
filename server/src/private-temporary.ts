import {mkdtempSync,writeFileSync} from 'node:fs';
import {readdir,lstat,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,relative,isAbsolute} from 'node:path';
const marker='.zelos-owner.json';
export function privateTemporary(kind:'plugin-wire'|'enterprise'){
 const directory=mkdtempSync(join(tmpdir(),'zelos-'+kind+'-'));
 writeFileSync(join(directory,marker),JSON.stringify({format:'zelos-private-temporary-v1',pid:process.pid}),{mode:0o600,flag:'wx'});
 return directory;
}
/** Only known, marked directories of dead owners are eligible. Live processes,
 * unreadable ownership records and symlinks are deliberately left alone. */
export async function sweepPrivateTemporary(root=tmpdir()){
 const base=resolve(root);let removed=0;
 for(const name of await readdir(base)){
  if(!/^zelos-(?:plugin-wire|enterprise)-[A-Za-z0-9]+$/.test(name))continue;
  const directory=resolve(base,name),inside=relative(base,directory);if(!inside||inside.startsWith('..')||isAbsolute(inside))continue;
  try{const stat=await lstat(directory);if(!stat.isDirectory()||stat.isSymbolicLink())continue;
   const ownership=join(directory,marker),record=await lstat(ownership);if(!record.isFile()||record.isSymbolicLink())continue;
   const owner=JSON.parse(await readFile(ownership,'utf8'));if(owner.format!=='zelos-private-temporary-v1'||!Number.isSafeInteger(owner.pid)||owner.pid<=0)continue;
   try{process.kill(owner.pid,0);continue;}catch(error:any){if(error.code!=='ESRCH')continue;}
   await rm(directory,{recursive:true,force:true,maxRetries:3,retryDelay:100});removed++;
  }catch{/* Another process may already have removed a stale directory. */}
 }
 return removed;
}
