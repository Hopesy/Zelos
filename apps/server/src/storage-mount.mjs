import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {lstat} from 'node:fs/promises';
import {resolve,relative,isAbsolute} from 'node:path';
const execute=promisify(execFile);
const fail=(code,message)=>Object.assign(Error(message),{code});

// Linux st_dev is allocated at mount time. The filesystem ID and directory
// inode survive Docker Desktop's VM reboot and identify the same volume root.
export async function storageFilesystemId(path){
  if(process.platform!=='linux')return null;
  const {stdout}=await execute('stat',['-f','--format=%i','--',path],{timeout:5000,windowsHide:true});
  const value=stdout.trim();
  if(!/^[a-f0-9]{8,32}$/i.test(value)||/^0+$/.test(value))throw fail('STORAGE_MEASUREMENT_INVALID','文件系统身份读取失败');
  return value.toLowerCase();
}

export async function recoverStorageMount(ledger,root,info){
  const filesystem=await storageFilesystemId(root.path);
  if(ledger.readOnly||!root.filesystem_id||root.filesystem_id!==filesystem||root.identity.split(':')[1]!==String(info.ino))
    throw fail('STORAGE_ROOT_CHANGED','存储根身份已变化');
  const quiet=()=>{
    if(ledger.db.prepare("SELECT 1 FROM operations WHERE root=? AND status IN ('held','overdrawn')").get(root.id)||
      ledger.db.prepare('SELECT 1 FROM resource_mutations WHERE root=?').get(root.id)||
      ledger.db.prepare('SELECT 1 FROM storage_maintenance_locks WHERE root=?').get(root.id)||
      ledger.db.prepare("SELECT 1 FROM resource_leases l JOIN resources r ON r.id=l.resource WHERE r.root=? AND l.state='active'").get(root.id)||
      ledger.db.prepare("SELECT 1 FROM storage_root_moves WHERE root=? AND phase='pending'").get(root.id)||
      ledger.db.prepare("SELECT 1 FROM resources WHERE root=? AND state NOT IN ('ready','deleted','superseded')").get(root.id))
      throw fail('STORAGE_ROOT_BUSY','卷重新挂载前的写入或资源维护需要先恢复');
  };
  quiet();
  const {inspectStorageResource}=await import('./storage-resources.mjs');
  const resources=[];
  for(const row of ledger.db.prepare("SELECT * FROM resources WHERE root=? AND state='ready'").all(root.id)){
    const path=resolve(root.path,row.path),rel=relative(root.path,path);
    if(!rel||isAbsolute(rel)||rel==='..'||rel.startsWith('../'))throw fail('STORAGE_UNSAFE_RESOURCE','资源超出存储根');
    const next=await inspectStorageResource(path);
    if(next.identity.split(':')[1]!==row.identity.split(':')[1]||next.device!==String(info.dev))throw fail('STORAGE_ROOT_CHANGED','卷资源身份已变化');
    resources.push({id:row.id,info:next});
  }
  const final=await lstat(root.path,{bigint:true});
  if(final.dev!==info.dev||final.ino!==info.ino)throw fail('STORAGE_ROOT_CHANGED','卷恢复期间目录发生变化');
  return ledger.transaction(()=>{
    const current=ledger.root(root.id);
    if(current.identity===`${info.dev}:${info.ino}`)return current;
    if(current.identity!==root.identity||current.revision!==root.revision)throw fail('STORAGE_MEASUREMENT_CHANGED','卷恢复期间账目发生变化');
    quiet();
    for(const {id,info:r} of resources)ledger.db.prepare('UPDATE resources SET identity=?,physical_key=?,fingerprint=?,stable_fingerprint=?,bytes=?,files=? WHERE id=?').run(r.identity,r.physicalKey,r.fingerprint,r.stableFingerprint,r.bytes,r.files,id);
    ledger.db.prepare('UPDATE roots SET identity=?,device=?,revision=revision+1 WHERE id=?').run(`${info.dev}:${info.ino}`,String(info.dev),root.id);
    ledger.db.prepare("UPDATE usage SET measured_at='' WHERE root=?").run(root.id);
    return ledger.root(root.id);
  });
}
