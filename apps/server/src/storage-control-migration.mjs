import {lstat,readFile,writeFile,rename,readdir,rmdir} from 'node:fs/promises';
import {resolve,dirname,join,relative,isAbsolute} from 'node:path';
import {hostname} from 'node:os';
import {randomUUID} from 'node:crypto';
import lockfile from 'proper-lockfile';
import {openStorageLedger,safeStorageDirectory} from './storage-ledger.mjs';
import {assertHomeMigrationIdle,saveMigrationRecord,saveMigrationRecordSync} from './storage-home-migration.mjs';
import {prepareTreeTransfer,publishTreeTransfer,cleanupTreeTransfer,transferSnapshot,transferBudget} from './storage-tree-transfer.mjs';
import {resolveStorageBudget} from './storage-budget.mjs';
const fail=(code,message)=>Object.assign(Error(message),{code});
const stat=p=>lstat(p,{bigint:true}).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
const identity=s=>`${s.dev}:${s.ino}`;
const inside=(a,b)=>{const p=relative(a,b);return !isAbsolute(p)&&p!=='..'&&!p.startsWith('../')&&!p.startsWith('..\\');};
const json=async p=>JSON.parse(await readFile(p,'utf8'));
const active=new Set();
function dead(pid){try{process.kill(pid,0);return false;}catch(e){if(e.code==='ESRCH')return true;throw e;}}

/** Move the entire shared coordinator. Root IDs, scopes and resource relations
 * remain in one database; operators update ZELOS_STORAGE_CONTROL_DIR together. */
export async function relocateStorageControl(from,to,{copy=false,dryRun=false,onProgress,signal}={}){
 from=resolve(from);to=resolve(to);if(inside(from,to)||inside(to,from))throw fail('STORAGE_UNSAFE_PATH','协调账本源与目标需要独立目录');
 const journal=from+'.zelos-control-move.json',guard=to+'.zelos-control-target.json',mutex=journal+'.lock',key=process.platform==='win32'?from.toLowerCase():from;
 if(active.has(key))throw fail('STORAGE_CONTROL_BUSY','协调账本迁移正在运行');active.add(key);let unlock,newRecord=false;
 try{
  await safeStorageDirectory(dirname(from));await safeStorageDirectory(dirname(to));let record=await json(journal).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
  if(record&&(record.source!==from||record.destination!==to||record.version!==1))throw fail('STORAGE_CONTROL_MOVING','请使用原路径恢复协调账本迁移');
  if(record?.status==='completed'){if(identity(await lstat(to,{bigint:true}))!==(record.copy?.stageIdentity||record.identity))throw fail('STORAGE_ROOT_CHANGED','目标协调目录身份变化');return {...record,reused:true};}
  if(record&&(record.actor.host!==hostname()||record.actor.pid!==process.pid&&!dead(record.actor.pid)))throw fail('STORAGE_CONTROL_BUSY','原迁移进程仍需核对');
  if(dryRun&&record)return {...record,status:'recovery-required'};
  if(!record){
   await safeStorageDirectory(from);if(await stat(to))throw fail('STORAGE_ROOT_CHANGED','迁移目标已有内容');
   const ledger=await openStorageLedger(from,{readOnly:true});let policy=resolveStorageBudget({});let roots;
   try{assertHomeMigrationIdle(ledger.db);roots=ledger.db.prepare('SELECT * FROM roots').all();for(const root of roots){if(inside(from,root.path)||inside(to,root.path)||inside(root.path,to)||inside(root.path,from))throw fail('STORAGE_UNSAFE_PATH','共享协调目录需位于登记根之外');for(const [name,value]of Object.entries(JSON.parse(root.policy)))policy.volume[name]=Math.max(policy.volume[name]||0,value);}}finally{ledger.close();}
   const source=await lstat(from,{bigint:true}),parent=await lstat(dirname(to),{bigint:true});copy ||= source.dev!==parent.dev;
   if(dryRun){const manifest=await transferSnapshot(from);if(copy)await transferBudget(to,manifest,policy);return {status:'ready',mode:copy?'copy':'rename',source:from,destination:to,bytes:manifest.bytes,files:manifest.files,roots:roots.length};}
   newRecord=true;record={version:1,id:randomUUID(),source:from,destination:to,identity:identity(source),parentIdentity:identity(parent),mode:copy?'copy':'rename',status:'pending',phase:'prepared',actor:{pid:process.pid,host:hostname()},startedAt:new Date().toISOString(),policy,roots:roots.length};
  }else if(await stat(mutex)){await safeStorageDirectory(mutex);if((await readdir(mutex)).length)throw fail('STORAGE_ROOT_CHANGED','迁移锁含未知内容');await rmdir(mutex);}
  unlock=await lockfile.lock(journal,{realpath:false,lockfilePath:mutex,stale:30000,retries:0});record.actor={pid:process.pid,host:hostname()};if(newRecord){const fence=await openStorageLedger(from);try{fence.transaction(()=>{assertHomeMigrationIdle(fence.db);saveMigrationRecordSync(journal,record);});}finally{fence.close();}}else await saveMigrationRecord(journal,record);
  const prior=await json(guard).catch(e=>{if(e.code==='ENOENT')return null;throw e;});if(prior&&(prior.id!==record.id||prior.journal!==journal))throw fail('STORAGE_ROOT_CHANGED','目标标记属于其他迁移');if(!prior)await writeFile(guard,JSON.stringify({id:record.id,journal}),{flag:'wx',mode:0o600,flush:true});
  await onProgress?.({phase:'prepared'});if(identity(await lstat(dirname(to),{bigint:true}))!==record.parentIdentity)throw fail('STORAGE_ROOT_CHANGED','目标父目录身份变化');
  if(record.phase==='prepared'){
   const source=await stat(from);if(source){if(identity(source)!==record.identity)throw fail('STORAGE_ROOT_CHANGED','原协调目录身份变化');
    if(!record.copy){const ledger=await openStorageLedger(from,{migrationId:record.id});try{ledger.transaction(()=>assertHomeMigrationIdle(ledger.db));ledger.db.exec('PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode=DELETE;');}finally{ledger.close();}}
   }
   if(record.mode==='copy'){
    if(!record.copy){record.copy=await prepareTreeTransfer(from,to);await transferBudget(to,record.copy,record.policy);await saveMigrationRecord(journal,record);}
    await publishTreeTransfer(from,to,record.copy,{save:()=>saveMigrationRecord(journal,record),check:()=>transferBudget(to,record.copy,record.policy,{remaining:record.copy.bytes-record.copy.copiedBytes}),onProgress,signal});
   }else if(source){if(await stat(to))throw fail('STORAGE_ROOT_CHANGED','目标已有内容');await rename(from,to);}
   if(identity(await lstat(to,{bigint:true}))!==(record.copy?.stageIdentity||record.identity))throw fail('STORAGE_ROOT_CHANGED','目标协调目录身份变化');await onProgress?.({phase:'moved'});
   const ledger=await openStorageLedger(to,{readOnly:true,migrationId:record.id});try{assertHomeMigrationIdle(ledger.db);if(ledger.db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok'||ledger.db.prepare('PRAGMA foreign_key_check').all().length)throw fail('STORAGE_ROOT_CHANGED','目标账本关系或完整性核验失败');}finally{ledger.close();}
   if(record.copy)record.copy.finalManifest=await transferSnapshot(to);record.phase='cleanup';await saveMigrationRecord(journal,record);
  }
  if(record.copy){await onProgress?.({phase:'cleanup'});await cleanupTreeTransfer(from,to,record.copy,{signal});record.copy.entries=[];delete record.copy.finalManifest;}
  record.phase='completed';record.status='completed';record.completedAt=new Date().toISOString();record.next={ZELOS_STORAGE_CONTROL_DIR:to};await saveMigrationRecord(journal,record);return record;
 }finally{await unlock?.();active.delete(key);}
}
