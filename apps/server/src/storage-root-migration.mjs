import {resolve,relative,isAbsolute,dirname} from 'node:path';
import {lstat,rename} from 'node:fs/promises';
import {storageLocation} from './storage-governance.mjs';
import {openStorageLedger,safeStorageDirectory} from './storage-ledger.mjs';
import {resolveStorageBudget} from './storage-budget.mjs';
const key=path=>process.platform==='win32'?resolve(path).toLowerCase():resolve(path);
const inside=(root,path)=>{const p=relative(root,path);return !isAbsolute(p)&&p!=='..'&&!p.startsWith('../')&&!p.startsWith('..\\');};
const fail=(code,message)=>Object.assign(Error(message),{code});
async function identity(path){await safeStorageDirectory(path);const stat=await lstat(path,{bigint:true});return `${stat.dev}:${stat.ino}`;}
const present=path=>lstat(path).then(()=>true,error=>{if(error.code==='ENOENT')return false;throw error;});
const active=new Set();
function idle(ledger,root){
 const db=ledger.db;
 if(db.prepare("SELECT 1 FROM operations WHERE root=? AND status IN ('held','overdrawn') LIMIT 1").get(root)||db.prepare('SELECT 1 FROM resource_mutations WHERE root=? LIMIT 1').get(root)||db.prepare('SELECT 1 FROM storage_maintenance_locks WHERE root=?').get(root)||db.prepare("SELECT 1 FROM resources WHERE root=? AND state NOT IN ('ready','deleted','superseded') LIMIT 1").get(root)||db.prepare("SELECT 1 FROM resource_leases l JOIN resources r ON r.id=l.resource WHERE r.root=? AND l.state='active' LIMIT 1").get(root))throw fail('STORAGE_ROOT_BUSY','目录迁移等待写入、资源消费者及回收结束');
}
/** Explicit host operation; same-volume rename preserves every child identity.
 * Coordinator stays outside the moved tree. Persist intent before the rename. */
export async function relocateStorageRoot(home,from,to,{dryRun=false,onProgress,copy=false,signal}={}){
 from=resolve(from);to=resolve(to);const location=await storageLocation(home,{create:false}),ledger=await openStorageLedger(location.directory,{readOnly:dryRun});let activeKey;
 try{
  const old=ledger.db.prepare('SELECT * FROM storage_root_moves WHERE source=? AND destination=?').get(from,to);
  const root=old?ledger.db.prepare('SELECT * FROM roots WHERE id=?').get(old.root):ledger.db.prepare('SELECT * FROM roots').all().find(row=>key(row.path)===key(from));
  if(!root||root.instance!==location.instanceId)throw fail('STORAGE_UNKNOWN_ROOT','请选择本实例已登记的目录');
  if(copy||old?.context||String((await lstat(dirname(to),{bigint:true})).dev)!==root.device)return await (await import('./storage-root-copy.mjs')).copyStorageRoot(home,from,to,{dryRun,onProgress,signal});
  const operationKey=key(ledger.file)+'\0'+root.id;if(active.has(operationKey))throw fail('STORAGE_ROOT_BUSY','该目录迁移仍在运行');activeKey=operationKey;active.add(activeKey);
  if(old?.phase==='completed'&&key(root.path)===key(to)&&await identity(to)===root.identity)return {status:'completed',rootId:root.id,source:from,destination:to,reused:true};
  if(inside(from,to)||inside(to,from)||inside(from,ledger.file))throw fail('STORAGE_UNSAFE_PATH','迁移根需相互独立，协调账本应保留在迁移目录之外');
  await safeStorageDirectory(dirname(to));if(String((await lstat(dirname(to),{bigint:true})).dev)!==root.device)throw fail('STORAGE_CROSS_VOLUME','当前迁移需要同一文件系统');
  for(const other of ledger.db.prepare('SELECT * FROM roots').all())if(other.id!==root.id&&(inside(other.path,to)||inside(to,other.path)))throw fail('STORAGE_OVERLAPPING_ROOT','迁移目标与其他登记根重叠');
  const pending=ledger.db.prepare("SELECT * FROM storage_root_moves WHERE root=? AND phase='pending'").get(root.id);
  if(pending){
   if(pending.source!==from||pending.destination!==to)throw fail('STORAGE_ROOT_MOVING','请先恢复该目录的原迁移');
   const actor=JSON.parse(pending.actor);if(actor.host!==ledger.actor.host)throw fail('STORAGE_ROOT_BUSY','原迁移宿主状态待核对');
   if(actor.process!==ledger.actor.process){try{process.kill(actor.pid,0);throw fail('STORAGE_ROOT_BUSY','原迁移宿主仍在运行');}catch(error){if(error.code!=='ESRCH')throw error;}}
  }
  const sourceExists=await present(from),destinationExists=await present(to);
  if(sourceExists){if(destinationExists)throw fail('STORAGE_ROOT_CHANGED','迁移目标已存在，保留两侧内容');if(await identity(from)!==root.identity)throw fail('STORAGE_ROOT_CHANGED','迁移源身份已变化');}
  else if(!pending||!destinationExists||await identity(to)!==root.identity)throw fail('STORAGE_ROOT_CHANGED','迁移目录身份待核对');
  idle(ledger,root.id);
  const report={status:dryRun?'ready':'completed',rootId:root.id,source:from,destination:to,resources:ledger.db.prepare('SELECT COUNT(*) AS n FROM resources WHERE root=?').get(root.id).n};
  if(dryRun)return report;
  ledger.transaction(()=>{
   idle(ledger,root.id);const current=ledger.db.prepare('SELECT * FROM roots WHERE id=?').get(root.id);if(current.revision!==root.revision||current.identity!==root.identity)throw fail('STORAGE_MEASUREMENT_CHANGED','迁移期间目录登记已变化');
   const conflict=ledger.db.prepare("SELECT * FROM storage_root_moves WHERE root=? AND phase='pending'").get(root.id);if(conflict&&conflict.actor!==pending?.actor)throw fail('STORAGE_ROOT_BUSY','另一个宿主已接管迁移');
   for(const move of ledger.db.prepare("SELECT * FROM storage_root_moves WHERE root<>? AND phase='pending'").all(root.id))if(inside(to,move.destination)||inside(move.destination,to))throw fail('STORAGE_ROOT_BUSY','迁移目标已有其他代次占用');
   ledger.db.prepare("INSERT INTO storage_root_moves(root,source,destination,identity,actor,phase,started_at) VALUES(?,?,?,?,?,'pending',?) ON CONFLICT(root) DO UPDATE SET source=excluded.source,destination=excluded.destination,identity=excluded.identity,actor=excluded.actor,phase='pending',started_at=excluded.started_at,context=NULL").run(root.id,from,to,root.identity,JSON.stringify(ledger.actor),Date.now());
  });
  await onProgress?.({phase:'prepared',...report});
  if(sourceExists){if(await identity(from)!==root.identity||await present(to))throw fail('STORAGE_ROOT_CHANGED','移动前目录已变化');await safeStorageDirectory(dirname(to));await rename(from,to);}
  await onProgress?.({phase:'moved',...report});
  if(await present(from)||await identity(to)!==root.identity)throw fail('STORAGE_ROOT_CHANGED','移动后的目录身份待核对');
  ledger.transaction(()=>{
   idle(ledger,root.id);const move=ledger.db.prepare('SELECT * FROM storage_root_moves WHERE root=?').get(root.id);if(move.phase!=='pending'||move.actor!==JSON.stringify(ledger.actor))throw fail('STORAGE_ROOT_BUSY','迁移记录已变化');
   ledger.db.prepare('UPDATE roots SET path=?,revision=revision+1 WHERE id=?').run(to,root.id);
   ledger.db.prepare("UPDATE usage SET measured_at='' WHERE root=?").run(root.id);
   ledger.db.prepare("UPDATE storage_root_moves SET phase='completed' WHERE root=?").run(root.id);
  });
  return report;
 }finally{if(activeKey)active.delete(activeKey);ledger.close();}
}
/** Changes accounting coordinates only; all original files and resource IDs stay in place. */
export async function consolidateStorageRoots(home,parent,{dryRun=false}={}){
 parent=await safeStorageDirectory(parent);const location=await storageLocation(home,{create:false}),ledger=await openStorageLedger(location.directory,{readOnly:dryRun});
 try{
  const children=ledger.db.prepare('SELECT * FROM roots').all().filter(root=>inside(parent,root.path));
  if(!children.length||children.some(root=>root.instance!==location.instanceId))throw fail('STORAGE_UNKNOWN_ROOT','请选择本实例登记根的共同父目录');
  for(const root of children){idle(ledger,root.id);await ledger.volume(ledger.root(root.id));}
  if(dryRun)return {status:'ready',parent,roots:children.map(root=>root.id)};
  const root=await ledger.registerAccountingRoot(parent,{instanceId:location.instanceId,policy:resolveStorageBudget(location.settings),migrateResources:true});
  return {status:'completed',parent,rootId:root.id,mergedRoots:children.filter(child=>child.id!==root.id).length};
 }finally{ledger.close();}
}
