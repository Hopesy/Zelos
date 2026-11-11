import {mkdtempSync,writeFileSync} from 'node:fs';
import {readdir,lstat,readFile} from './guarded-fs.mjs';
import {tmpdir} from 'node:os';
import {join,resolve,relative,isAbsolute} from 'node:path';
const marker='.zelos-owner.json';
export function privateTemporary(kind:'plugin-wire'|'enterprise'){
 const directory=mkdtempSync(join(tmpdir(),'zelos-'+kind+'-'));
 writeFileSync(join(directory,marker),JSON.stringify({format:'zelos-private-temporary-v1',pid:process.pid}),{mode:0o600,flag:'wx'});
 return directory;
}
/** V1 markers record only the parent PID. Retain these historical directories
 * until their producer tree and directory identity can be established. New
 * Windows generations recover through ProcessStorage's persisted Job record. */
export async function sweepPrivateTemporary(root=tmpdir()){
 const base=resolve(root);let removed=0;
 for(const name of await readdir(base)){
  if(!/^zelos-(?:plugin-wire|enterprise)-[A-Za-z0-9]+$/.test(name))continue;
  const directory=resolve(base,name),inside=relative(base,directory);if(!inside||inside.startsWith('..')||isAbsolute(inside))continue;
  try{const stat=await lstat(directory);if(!stat.isDirectory()||stat.isSymbolicLink())continue;
   const ownership=join(directory,marker),record=await lstat(ownership);if(!record.isFile()||record.isSymbolicLink())continue;
   const owner=JSON.parse(await readFile(ownership,'utf8'));if(owner.format!=='zelos-private-temporary-v1'||!Number.isSafeInteger(owner.pid)||owner.pid<=0)continue;
   try{process.kill(owner.pid,0);continue;}catch(error:any){if(error.code!=='ESRCH')continue;}
   // A dead parent can leave a detached model/plugin writer behind.
   continue;
  }catch{/* Another process may already have removed a stale directory. */}
 }
 return removed;
}
