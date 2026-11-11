import {lstat,readdir,readFile,writeFile,rename,unlink,rmdir} from 'node:fs/promises';
import {join,resolve,relative} from 'node:path';
import {randomUUID} from 'node:crypto';
import {reserveStorageWrite} from './storage-governance.mjs';
import {safeStorageDirectory} from './storage-ledger.mjs';
import {listExecutionStorage} from './storage-execution.mjs';
import {inspectStorage} from './storage-inventory.mjs';

const pending=()=>Object.assign(Error('升级助手运行或结果待核对，暂存文件及额度已保留'),{code:'UPDATE_RECOVERY_PENDING'});
const invalid=()=>Object.assign(Error('升级暂存目录归属已变化'),{code:'STORAGE_ROOT_CHANGED'});
const identity=async directory=>{await safeStorageDirectory(directory);const stat=await lstat(directory,{bigint:true});return `${stat.dev}:${stat.ino}`;};
const json=async path=>{const stat=await lstat(path);if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||stat.size>65536)throw invalid();return JSON.parse((await readFile(path,'utf8')).replace(/^\uFEFF/,''));};
async function save(directory,value){const temporary=join(directory,'stage-'+randomUUID()+'.tmp');await writeFile(temporary,JSON.stringify(value),{flag:'wx',mode:0o600});await rename(temporary,join(directory,'stage.json'));}
async function verify(home,record){
 const context=record.external.context,directory=record.external.path,part=relative(join(resolve(home),'cache','updates'),directory);
 if(!/^[a-f0-9-]{36}$/.test(part)||context.id!==part||record.external.identity!==await identity(directory))throw invalid();
 return directory;
}
async function readState(directory){try{return await json(join(directory,'stage.json'));}catch(error){if(error.code==='ENOENT'&&!(await readdir(directory)).length)return {phase:'preparing'};throw error;}}
async function reclaimable(directory,record){
 const state=await readState(directory);
 if(['preparing','prepared','cleaning'].includes(state.phase))return;
 if(!['launching','handed-off'].includes(state.phase))throw pending();
 // A terminal result is written only after the installer has exited and payload
 // verification or rollback has finished. PID reuse conservatively retains it.
 const result=await json(join(directory,'result.json')).catch(error=>{if(error.code==='ENOENT')throw pending();throw error;});
 if(!['installed','rolled-back'].includes(result.status)||result.installerSha256!==record.external.context.sha256)throw pending();
 const ready=await readFile(join(directory,'ready'),'utf8').catch(()=> '');const pid=Number(ready.trim());
 if(!Number.isSafeInteger(pid)||pid<=0)throw pending();
 try{process.kill(pid,0);throw pending();}catch(error){if(error.code!=='ESRCH')throw error;}
}
async function clean(home,record){
 const directory=await verify(home,record);await reclaimable(directory,record);
 await save(directory,{phase:'cleaning'});
 const entries=await readdir(directory);for(const name of entries){const file=await lstat(join(directory,name));if(!file.isFile()||file.isSymbolicLink()||file.nlink!==1)throw invalid();}
 for(const name of entries.sort((a,b)=>Number(a==='stage.json')-Number(b==='stage.json'))){if(await identity(directory)!==record.external.identity)throw invalid();await unlink(join(directory,name));}
}
async function attach(home,record){return reserveStorageWrite(home,{bytes:0,files:0,operationId:record.operationId,writer:'external',external:record.external,resume:true});}

/** Fixed updater inputs are admitted together; the allowance covers bounded
 * helper metadata/logs. Installation payload/backup remain in their own lifecycle. */
export async function prepareUpdateStorage(home,{bytes,files,sha256,installer}){
 home=resolve(home);const id=randomUUID(),directory=join(home,'cache','updates',id);
 await safeStorageDirectory(directory,{create:true});
 const record={operationId:'desktop-update:'+id,scope:{},external:{kind:'desktop-update',key:id,name:id,path:directory,identity:await identity(directory),context:{id,sha256,installer}}};
 let reservation;
 try{reservation=await reserveStorageWrite(home,{bytes:bytes+1048576,files:files+12,operationId:record.operationId,writer:'external',external:record.external});await save(directory,{phase:'preparing'});}
 catch(error){if(reservation)await reservation.detach();else await rmdir(directory).catch(()=>{});throw error;}
 let state='preparing',closed=false;
 const release=async()=>{if(closed)return;await clean(home,record);await reservation.finish({actualBytes:0,actualFiles:0,keepOnError:true});closed=true;await rmdir(directory);};
 return {directory,record,home,signal:reservation.signal,
  async prepared(){await verify(home,record);await save(directory,{phase:'prepared'});state='prepared';const usage=await inspectStorage(directory,{kind:'development'});if(usage.status!=='complete')throw invalid();await reservation.observe({actualBytes:usage.bytes,actualFiles:usage.files});await reservation.check();},
  async launching(){if(state!=='prepared')throw pending();await verify(home,record);await reservation.check();await save(directory,{phase:'launching'});state='launching';},
  async handedOff(){await verify(home,record);await save(directory,{phase:'handed-off'});state='handed-off';await reservation.detach();closed=true;},
  async cancel(){if(closed)return;try{await release();}catch(error){await reservation.detach();closed=true;throw error;}},
 };
}

/** Returns pending records for bounded startup retries; live/uncertain helpers
 * keep both files and reservation. Historical system-TEMP folders stay intact. */
export async function recoverUpdateStorage(home){
 const records=await listExecutionStorage(home,{kind:'desktop-update'}),result={recovered:0,pending:0};
 for(const record of records){let reservation;
  try{const directory=await verify(home,record);reservation=await attach(home,record);await clean(home,record);await reservation.finish({actualBytes:0,actualFiles:0,keepOnError:true});reservation=undefined;await rmdir(directory);result.recovered++;}
  catch(error){if(reservation)await reservation.detach();if(['UPDATE_RECOVERY_PENDING','STORAGE_OPERATION_BUSY'].includes(error.code)){result.pending++;continue;}throw error;}
 }
 return result;
}
