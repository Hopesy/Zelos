import {lstat} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import {storageLocation} from './storage-governance.mjs';
import {openStorageLedger,safeStorageDirectory} from './storage-ledger.mjs';
const fail=(code,message)=>Object.assign(Error(message),{code});

/** Forget a proven missing, idle root. Filesystem contents are never removed. */
export async function forgetStorageRoot(home,rootId,{dryRun=false}={}){
 const location=await storageLocation(home,{create:false}),ledger=await openStorageLedger(location.directory,{readOnly:dryRun}),db=ledger.db;
 try{
  const root=db.prepare('SELECT * FROM roots WHERE id=?').get(rootId);
  if(!root){const old=db.prepare('SELECT * FROM storage_root_removals WHERE id=? AND instance=?').get(rootId,location.instanceId);if(old)return {status:'removed',rootId,path:old.path,reused:true};throw fail('STORAGE_UNKNOWN_ROOT','请选择当前实例的登记根');}
  if(root.instance!==location.instanceId)throw fail('STORAGE_UNKNOWN_ROOT','请选择当前实例的登记根');
  ledger.root(rootId);
  const absent=async()=>{if(await lstat(root.path).catch(error=>{if(error.code==='ENOENT')return null;throw error;}))throw fail('STORAGE_ROOT_PRESENT','目录仍然存在，请保留其登记');
    let parent=dirname(root.path),info;while(!info){info=await lstat(parent,{bigint:true}).catch(error=>{if(error.code==='ENOENT')return null;throw error;});if(!info){const next=dirname(parent);if(next===parent)throw fail('STORAGE_VOLUME_UNAVAILABLE','原存储卷需要恢复连接');parent=next;}}
    await safeStorageDirectory(parent);if(String(info.dev)!==root.device)throw fail('STORAGE_VOLUME_UNAVAILABLE','原存储卷需要恢复连接');};
  const idle=()=>{ledger.root(rootId);if(db.prepare("SELECT 1 FROM operations WHERE root=? AND status IN ('held','overdrawn')").get(rootId)||db.prepare('SELECT 1 FROM resource_mutations WHERE root=?').get(rootId)||db.prepare('SELECT 1 FROM storage_maintenance_locks WHERE root=?').get(rootId)||db.prepare("SELECT 1 FROM resource_leases l JOIN resources r ON r.id=l.resource WHERE r.root=? AND l.state='active'").get(rootId))throw fail('STORAGE_ROOT_BUSY','目录仍有写入、租约或维护');
    if(db.prepare('SELECT 1 FROM resource_refs f JOIN resources r ON r.id=f.resource WHERE r.root=?').get(rootId)||db.prepare('SELECT 1 FROM resource_edges e JOIN resources child ON child.id=e.child JOIN resources parent ON parent.id=e.parent WHERE child.root=? AND parent.root<>?').get(rootId,rootId)||db.prepare("SELECT 1 FROM resources WHERE root=? AND (pinned=1 OR offline=1 OR state NOT IN ('ready','deleted','superseded'))").get(rootId))throw fail('STORAGE_RESOURCE_REFERENCED','目录仍有保留引用或待恢复资源');};
  await absent();idle();const summary={resources:db.prepare('SELECT COUNT(*) AS n FROM resources WHERE root=?').get(rootId).n,operations:db.prepare('SELECT COUNT(*) AS n FROM operations WHERE root=?').get(rootId).n};
  if(dryRun)return {status:'ready',rootId,path:root.path,...summary};
  await absent();return ledger.transaction(()=>{
   idle();if(ledger.root(rootId).revision!==root.revision)throw fail('STORAGE_MEASUREMENT_CHANGED','目录登记已变化');
   for(const table of ['resource_refs','resource_leases','resource_gc_entries'])db.prepare(`DELETE FROM ${table} WHERE resource IN (SELECT id FROM resources WHERE root=?)`).run(rootId);
   db.prepare('DELETE FROM resource_edges WHERE parent IN (SELECT id FROM resources WHERE root=?) OR child IN (SELECT id FROM resources WHERE root=?)').run(rootId,rootId);
   for(const table of ['resources','resource_areas','usage','scope_paths','storage_owner_projects','storage_root_moves','operations','storage_gc_runs','storage_maintenance_schedule'])db.prepare(`DELETE FROM ${table} WHERE root=?`).run(rootId);
   db.prepare('DELETE FROM roots WHERE id=?').run(rootId);
   db.prepare('INSERT INTO storage_root_removals VALUES(?,?,?,?,?,?,?)').run(rootId,root.path,root.instance,root.device,root.identity,Date.now(),JSON.stringify(summary));
   db.prepare('DELETE FROM storage_root_removals WHERE id IN (SELECT id FROM storage_root_removals ORDER BY removed_at DESC LIMIT -1 OFFSET 1024)').run();
   return {status:'removed',rootId,path:root.path,...summary};
  });
 }finally{ledger.close();}
}
