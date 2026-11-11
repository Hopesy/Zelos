import {lstat,readdir,mkdir,open,rename,unlink,rmdir,statfs,chmod} from 'node:fs/promises';
import {join,dirname,resolve,relative,isAbsolute} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {storageLocation} from './storage-governance.mjs';
import {openStorageLedger,safeStorageDirectory} from './storage-ledger.mjs';
import {resolveStorageBudget,evaluateStorageBudget,evaluateStorageScopes,assertStorageRequirements} from './storage-budget.mjs';
import {inspectStorageResource} from './storage-resources.mjs';
import {inspectStorage} from './storage-inventory.mjs';
const fail=(code,message)=>Object.assign(Error(message),{code});
const key=path=>process.platform==='win32'?resolve(path).toLowerCase():resolve(path);
const inside=(base,path)=>{const p=relative(base,path);return !isAbsolute(p)&&p!=='..'&&!p.startsWith('../')&&!p.startsWith('..\\');};
const stat=path=>lstat(path,{bigint:true}).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
const identity=s=>`${s.dev}:${s.ino}`;
const stamp=s=>[identity(s),String(s.size),String(s.mtimeNs),String(s.ctimeNs)].join(':');
const active=new Set();
async function fileHash(path){await safeStorageDirectory(dirname(path));const before=await stat(path);if(!before?.isFile()||before.isSymbolicLink()||before.nlink!==1n)throw fail('STORAGE_UNSAFE_PATH','迁移文件需要普通独立文件');
 const fd=await open(path,'r');try{if(stamp(await fd.stat({bigint:true}))!==stamp(before))throw fail('STORAGE_ROOT_CHANGED','迁移文件已变化');const hash=createHash('sha256'),buffer=Buffer.alloc(256*1024);let offset=0;
  for(;;){const {bytesRead}=await fd.read(buffer,0,buffer.length,offset);if(!bytesRead)break;offset+=bytesRead;hash.update(buffer.subarray(0,bytesRead));}
  if(stamp(await fd.stat({bigint:true}))!==stamp(before)||stamp(await lstat(path,{bigint:true}))!==stamp(before))throw fail('STORAGE_ROOT_CHANGED','读取期间文件已变化');return hash.digest('hex');
 }finally{await fd.close();}}
async function inventory(root,{hash=true}={}){
 await safeStorageDirectory(root);const entries=[];let bytes=0,files=0;
 const walk=async(path,depth)=>{if(depth>64||entries.length>=20000)throw fail('STORAGE_MIGRATION_LIMIT','迁移清单达到目录上限');const info=await lstat(path,{bigint:true});
  if(info.isSymbolicLink()||!info.isFile()&&!info.isDirectory()||info.isFile()&&info.nlink!==1n)throw fail('STORAGE_UNSAFE_PATH','迁移清单含链接或特殊文件');
  const row={path:relative(root,path).replaceAll('\\','/'),kind:info.isFile()?'file':'directory',identity:identity(info),mode:Number(info.mode)&0o777};
  if(info.isFile()){row.bytes=Number(info.size);row.stamp=stamp(info);row.hash=hash?await fileHash(path):null;bytes+=row.bytes;files++;if(!Number.isSafeInteger(bytes))throw fail('STORAGE_OVERFLOW','迁移大小超过安全范围');}
  entries.push(row);if(info.isDirectory())for(const entry of (await readdir(path)).sort())await walk(join(path,entry),depth+1);
 };await walk(root,0);return {entries,bytes,files};
}
function sameContent(actual,expected){return actual.entries.length===expected.entries.length&&actual.entries.every((row,i)=>row.path===expected.entries[i].path&&row.kind===expected.entries[i].kind&&(row.kind!=='file'||row.hash===expected.entries[i].hash&&row.bytes===expected.entries[i].bytes));}
function idle(db,id){if(db.prepare("SELECT 1 FROM operations WHERE root=? AND status IN ('held','overdrawn')").get(id)||db.prepare('SELECT 1 FROM resource_mutations WHERE root=?').get(id)||db.prepare('SELECT 1 FROM storage_maintenance_locks WHERE root=?').get(id)||db.prepare("SELECT 1 FROM resources WHERE root=? AND state NOT IN ('ready','deleted','superseded')").get(id)||db.prepare("SELECT 1 FROM resource_leases l JOIN resources r ON r.id=l.resource WHERE r.root=? AND l.state='active'").get(id))throw fail('STORAGE_ROOT_BUSY','迁移等待写入、租约与回收结束');}
async function volume(path){const value=await statfs(path,{bigint:true});return {availableBytes:Number(value.bavail*value.bsize),measuredAt:new Date().toISOString()};}

/** Copy protocol is also selectable on one volume, so its crash recovery can be
 * exercised without mounting test disks. Every deletion follows source proof. */
export async function copyStorageRoot(home,from,to,{dryRun=false,signal,onProgress}={}){
 from=resolve(from);to=resolve(to);const location=await storageLocation(home,{create:false}),ledger=await openStorageLedger(location.directory,{readOnly:dryRun}),db=ledger.db;let lock;
 try{
  const old=db.prepare('SELECT * FROM storage_root_moves WHERE source=? AND destination=?').get(from,to),root=old?db.prepare('SELECT * FROM roots WHERE id=?').get(old.root):db.prepare('SELECT * FROM roots').all().find(row=>key(row.path)===key(from));
  if(!root||root.instance!==location.instanceId)throw fail('STORAGE_UNKNOWN_ROOT','请选择当前实例的登记根');
  const candidate=key(ledger.file)+'\0'+root.id;if(active.has(candidate))throw fail('STORAGE_ROOT_BUSY','迁移仍在运行');lock=candidate;active.add(lock);
  if(old?.phase==='completed'&&key(root.path)===key(to)&&identity(await lstat(to,{bigint:true}))===root.identity)return {status:'completed',mode:'copy',rootId:root.id,source:from,destination:to,reused:true};
  if(inside(from,to)||inside(to,from)||inside(from,ledger.file))throw fail('STORAGE_UNSAFE_PATH','迁移根需独立且协调账本保留在移动树之外');
  await safeStorageDirectory(dirname(to));const parent=await lstat(dirname(to),{bigint:true}),device=String(parent.dev),policy=resolveStorageBudget(location.settings);assertStorageRequirements(policy,{});
  for(const other of db.prepare('SELECT * FROM roots').all())if(other.id!==root.id&&(inside(other.path,to)||inside(to,other.path)))throw fail('STORAGE_OVERLAPPING_ROOT','目标与登记根重叠');
  const pending=db.prepare("SELECT * FROM storage_root_moves WHERE root=? AND phase='pending'").get(root.id);let context;
  if(pending){if(pending.source!==from||pending.destination!==to||!pending.context)throw fail('STORAGE_ROOT_MOVING','请先恢复原迁移');
   const actor=JSON.parse(pending.actor);if(actor.host!==ledger.actor.host)throw fail('STORAGE_ROOT_BUSY','原宿主状态待核对');
   if(actor.process!==ledger.actor.process){try{process.kill(actor.pid,0);throw fail('STORAGE_ROOT_BUSY','原迁移宿主仍在运行');}catch(error){if(error.code!=='ESRCH')throw error;}}
   context=JSON.parse(pending.context);if(context.mode!=='copy'||context.parentIdentity!==identity(parent))throw fail('STORAGE_ROOT_CHANGED','目标父目录已变化');
  }else{
   ledger.root(root.id);idle(db,root.id);await ledger.volume(root);if(await stat(to))throw fail('STORAGE_ROOT_CHANGED','目标已存在，请保留原内容');
   const manifest=await inventory(from);context={mode:'copy',stage:'copying',staging:join(dirname(to),'.zelos-move-'+randomUUID()),stageIdentity:null,parentIdentity:identity(parent),sourceIdentity:root.identity,device,bytes:manifest.bytes,files:manifest.files,copiedBytes:0,entries:manifest.entries};
   if(Buffer.byteLength(JSON.stringify(context))>8*1024*1024)throw fail('STORAGE_MIGRATION_LIMIT','迁移清单达到日志上限');
   if(!dryRun&&(policy.limits.instanceMiB!==null||policy.limits.instanceFiles!==null)){for(const item of db.prepare('SELECT * FROM roots WHERE instance=?').all(root.instance))await ledger.measure(item.id,[{scope:{},relativePath:''}],{allowActive:true});root.revision=ledger.root(root.id).revision;}
  }
  const report={status:dryRun?'ready':'completed',mode:'copy',rootId:root.id,source:from,destination:to,bytes:context.bytes,files:context.files};
  const available=await volume(dirname(to));
  if(dryRun){if(!pending){const rejection=ledger.admit({...root,device},{},context.bytes,context.files,{...policy,limits:{...policy.limits,instanceMiB:null,instanceFiles:null}},available,{record:false});if(rejection)throw fail('STORAGE_BUDGET_EXCEEDED','目标卷复制预算不足');
    if(policy.limits.instanceMiB!==null||policy.limits.instanceFiles!==null){let bytes=0,files=0;for(const item of db.prepare('SELECT * FROM roots WHERE instance=?').all(root.instance)){const report=await inspectStorage(item.path,{kind:'development',countLinks:true,maxEntries:200000,timeoutMs:30000});if(report.status!=='complete')throw fail('STORAGE_MEASUREMENT_INCOMPLETE','预演需要完整实例库存');bytes+=report.uniqueFileBytes;files+=report.files;}
     const held=ledger.usage(root,{}).instance,decision=evaluateStorageScopes(policy,{instance:{status:'complete',measuredAt:new Date().toISOString(),bytes,files,reservedBytes:held.reservedBytes,reservedFiles:held.reservedFiles}},{requestBytes:context.bytes,requestFiles:context.files});if(decision.admission==='refuse')throw fail('STORAGE_BUDGET_EXCEEDED','实例复制峰值预算不足');}
   }return report;}
  const save=()=>{db.prepare('UPDATE storage_root_moves SET context=? WHERE root=? AND actor=?').run(JSON.stringify(context),root.id,JSON.stringify(ledger.actor));};
  ledger.transaction(()=>{idle(db,root.id);const current=db.prepare('SELECT * FROM roots WHERE id=?').get(root.id);if(current.revision!==root.revision)throw fail('STORAGE_MEASUREMENT_CHANGED','迁移期间根登记变化');
   const other=db.prepare("SELECT * FROM storage_root_moves WHERE root=? AND phase='pending'").get(root.id);if(other&&other.actor!==pending?.actor)throw fail('STORAGE_ROOT_BUSY','另一宿主已接管迁移');
   for(const move of db.prepare("SELECT * FROM storage_root_moves WHERE root<>? AND phase='pending'").all(root.id))if(inside(to,move.destination)||inside(move.destination,to)||inside(from,move.source)||inside(move.source,from))throw fail('STORAGE_ROOT_BUSY','迁移范围已有代次占用');
   if(!pending&&ledger.admit({...root,device},{},context.bytes,context.files,policy,available))throw fail('STORAGE_BUDGET_EXCEEDED','目标卷或实例复制预算不足');
   db.prepare("INSERT INTO storage_root_moves(root,source,destination,identity,actor,phase,started_at,context) VALUES(?,?,?,?,?,'pending',?,?) ON CONFLICT(root) DO UPDATE SET actor=excluded.actor,phase='pending',context=excluded.context,source=excluded.source,destination=excluded.destination,identity=excluded.identity,started_at=excluded.started_at").run(root.id,from,to,context.sourceIdentity,JSON.stringify(ledger.actor),Date.now(),JSON.stringify(context));
  });
  await onProgress?.({phase:'prepared',...report});
  const check=async()=>{signal?.throwIfAborted();await safeStorageDirectory(dirname(to));if(identity(await lstat(dirname(to),{bigint:true}))!==context.parentIdentity)throw fail('STORAGE_ROOT_CHANGED','目标父目录已变化');
   const reserved=ledger.copyReservations().filter(move=>move.device===device).reduce((sum,move)=>sum+Math.max(0,move.bytes-move.copiedBytes),0)+db.prepare("SELECT COALESCE(SUM(MAX(0,o.bytes-o.observed_bytes)),0) AS n FROM operations o JOIN roots r ON r.id=o.root WHERE r.device=? AND o.status='held'").get(device).n;
   const thresholds={...policy.volume};for(const row of db.prepare('SELECT policy FROM roots WHERE device=?').all(device))for(const [name,value] of Object.entries(JSON.parse(row.policy)))thresholds[name]=Math.max(thresholds[name],value);
   const decision=evaluateStorageBudget({...policy,volume:thresholds,limits:{...policy.limits,instanceMiB:null}},{volume:await volume(dirname(to)),scanStatus:'complete',bytes:0,reservedBytes:reserved,previousState:db.prepare('SELECT state FROM volumes WHERE device=?').get(device)?.state||'normal'});if(decision.admission==='refuse')throw fail('STORAGE_BUDGET_EXCEEDED','目标卷复制余量不足');};
  if(context.stage==='copying'){
   if(identity(await lstat(from,{bigint:true}))!==context.sourceIdentity)throw fail('STORAGE_ROOT_CHANGED','源目录身份已变化');
   let stage=await stat(context.staging);if(!stage){await mkdir(context.staging,{mode:0o700});stage=await lstat(context.staging,{bigint:true});}
   await safeStorageDirectory(context.staging);if(context.stageIdentity&&identity(stage)!==context.stageIdentity)throw fail('STORAGE_ROOT_CHANGED','复制暂存目录已变化');
   if(!context.stageIdentity&&(await readdir(context.staging)).length)throw fail('STORAGE_ROOT_CHANGED','暂存目录内容需要核对');context.stageIdentity=identity(stage);save();
   const known=new Set(context.entries.map(row=>row.path));const partial=await inventory(context.staging,{hash:false});if(partial.entries.some(row=>!known.has(row.path)))throw fail('STORAGE_ROOT_CHANGED','暂存目录含新增文件');
   let copied=0;
   for(const row of context.entries){signal?.throwIfAborted();if(!row.path)continue;const src=join(from,row.path),dst=join(context.staging,row.path);await safeStorageDirectory(dirname(src));await safeStorageDirectory(dirname(dst));
    if(identity(await lstat(src,{bigint:true}))!==row.identity)throw fail('STORAGE_ROOT_CHANGED','源文件身份已变化');
    if(row.kind==='directory'){await mkdir(dst).catch(error=>{if(error.code!=='EEXIST')throw error;});await safeStorageDirectory(dst);continue;}
    if(stamp(await lstat(src,{bigint:true}))!==row.stamp)throw fail('STORAGE_ROOT_CHANGED','源文件内容已变化');await check();
    const existing=await stat(dst);if(existing&&(!existing.isFile()||existing.isSymbolicLink()||existing.nlink!==1n||Number(existing.size)>row.bytes))throw fail('STORAGE_ROOT_CHANGED','目标文件需要核对');
    if(existing&&Number(existing.size)===row.bytes&&await fileHash(dst)===row.hash){copied+=row.bytes;context.copiedBytes=copied;save();continue;}
    const input=await open(src,'r');let output;try{output=await open(dst,existing?'r+':'wx',0o600);
     const initial=await output.stat({bigint:true});if(existing&&identity(initial)!==identity(existing)||stamp(await input.stat({bigint:true}))!==row.stamp)throw fail('STORAGE_ROOT_CHANGED','文件句柄已变化');
     const buffer=Buffer.alloc(256*1024),prior=Buffer.alloc(buffer.length);let offset=0;const hash=createHash('sha256');
     while(offset<row.bytes){await check();const {bytesRead}=await input.read(buffer,0,Math.min(buffer.length,row.bytes-offset),offset);if(!bytesRead)throw fail('STORAGE_ROOT_CHANGED','源文件已截短');hash.update(buffer.subarray(0,bytesRead));
      const overlap=Math.min(bytesRead,Math.max(0,Number(initial.size)-offset));if(overlap){const got=await output.read(prior,0,overlap,offset);if(got.bytesRead!==overlap||!prior.subarray(0,overlap).equals(buffer.subarray(0,overlap)))throw fail('STORAGE_ROOT_CHANGED','暂存内容与源文件不符');}
      for(let pos=overlap;pos<bytesRead;){const written=await output.write(buffer,pos,bytesRead-pos,offset+pos);if(!written.bytesWritten)throw Error('复制写入停止');pos+=written.bytesWritten;}offset+=bytesRead;
     }
     await output.sync();if(hash.digest('hex')!==row.hash||stamp(await input.stat({bigint:true}))!==row.stamp||identity(await lstat(dst,{bigint:true}))!==identity(initial))throw fail('STORAGE_ROOT_CHANGED','复制内容核验失败');await output.chmod(row.mode);
    }finally{await input.close();await output?.close();}
    copied+=row.bytes;context.copiedBytes=copied;save();await onProgress?.({phase:'copied-file',path:row.path,bytes:copied,...report});
   }
   const source=await inventory(from),target=await inventory(context.staging);if(!sameContent(source,context)||source.entries.some((row,i)=>row.identity!==context.entries[i].identity)||!sameContent(target,context))throw fail('STORAGE_ROOT_CHANGED','完整复制核验失败');
   for(const row of [...context.entries].reverse())if(row.kind==='directory')await chmod(join(context.staging,row.path),row.mode);
   context.stage='publishing';save();
  }
  if(context.stage==='publishing'){
   await check();const stage=await stat(context.staging),destination=await stat(to);
   if(stage){if(identity(stage)!==context.stageIdentity||destination)throw fail('STORAGE_ROOT_CHANGED','发布目录身份待核对');await rename(context.staging,to);}
   if(identity(await lstat(to,{bigint:true}))!==context.stageIdentity)throw fail('STORAGE_ROOT_CHANGED','发布目标身份变化');
   await onProgress?.({phase:'moved',...report});const source=await inventory(from),target=await inventory(to);if(!sameContent(source,context)||source.entries.some((row,i)=>row.identity!==context.entries[i].identity)||!sameContent(target,context))throw fail('STORAGE_ROOT_CHANGED','切换前完整核验失败');
   const resources=[];for(const row of db.prepare("SELECT * FROM resources WHERE root=? AND state='ready'").all(root.id))resources.push({row,info:await inspectStorageResource(join(to,row.path))});
   ledger.transaction(()=>{idle(db,root.id);for(const {row,info} of resources)db.prepare('UPDATE resources SET identity=?,physical_key=?,fingerprint=?,stable_fingerprint=?,bytes=?,files=? WHERE id=?').run(info.identity,info.physicalKey,info.fingerprint,info.stableFingerprint,info.bytes,info.files,row.id);
    db.prepare('UPDATE roots SET path=?,device=?,identity=?,revision=revision+1 WHERE id=?').run(to,device,context.stageIdentity,root.id);db.prepare("UPDATE usage SET measured_at='' WHERE root=?").run(root.id);context.stage='cleanup';save();});
   await onProgress?.({phase:'committed',...report});
  }
  if(context.stage==='cleanup'){
   if(identity(await lstat(to,{bigint:true}))!==context.stageIdentity||!sameContent(await inventory(to),context))throw fail('STORAGE_ROOT_CHANGED','目标回读需要核对');
   const original=await stat(from);if(original){await safeStorageDirectory(from);if(identity(original)!==context.sourceIdentity)throw fail('STORAGE_ROOT_CHANGED','原目录已被替换');
    for(const row of [...context.entries].reverse()){signal?.throwIfAborted();const path=join(from,row.path),info=await stat(path);if(!info)continue;await safeStorageDirectory(dirname(path));if(identity(info)!==row.identity)throw fail('STORAGE_ROOT_CHANGED','原目录项已被替换');
     if(row.kind==='file'){if(await fileHash(path)!==row.hash)throw fail('STORAGE_ROOT_CHANGED','原文件内容已变化');await unlink(path);}else await rmdir(path);
    }
   }
   context.stage='complete';context.entries=[];ledger.transaction(()=>{save();db.prepare("UPDATE storage_root_moves SET phase='completed' WHERE root=?").run(root.id);});
  }
  return report;
 }finally{if(lock)active.delete(lock);ledger.close();}
}

export {inventory as transferInventory,fileHash as transferFileHash,sameContent as transferSameContent};
