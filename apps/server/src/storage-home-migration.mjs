import {prepareTreeTransfer,publishTreeTransfer,cleanupTreeTransfer,transferSnapshot,transferBudget,restoreTransferMetadata} from './storage-tree-transfer.mjs';
import {inspectStorage} from './storage-inventory.mjs';
import {resolveStorageBudget} from './storage-budget.mjs';
import {writeFileSync,renameSync,readFileSync,unlinkSync} from 'node:fs';
import {lstat,readFile,writeFile,mkdir,rename,readdir,unlink,rmdir} from 'node:fs/promises';
import {resolve,dirname,join,relative,isAbsolute} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {hostname} from 'node:os';
import {parseEnv} from 'node:util';
import lockfile from 'proper-lockfile';
import {openStorageLedger,safeStorageDirectory} from './storage-ledger.mjs';
import {SqliteDatabase} from './sqlite-database.mjs';
import {sqliteCatalog} from './sqlite-catalog.mjs';
import {inspectStorageResource} from './storage-resources.mjs';

const fail=(code,message)=>Object.assign(Error(message),{code});
const key=p=>process.platform==='win32'?resolve(p).toLowerCase():resolve(p);
const inside=(a,b)=>{const p=relative(a,b);return !isAbsolute(p)&&p!=='..'&&!p.startsWith('../')&&!p.startsWith('..\\');};
const stat=p=>lstat(p,{bigint:true}).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
const identity=s=>`${s.dev}:${s.ino}`;
const json=async p=>JSON.parse(await readFile(p,'utf8'));
async function textFile(path,text){const tmp=path+'.'+randomUUID()+'.tmp';try{await writeFile(tmp,text,{flag:'wx',mode:0o600,flush:true});await rename(tmp,path);}finally{await unlink(tmp).catch(e=>{if(e.code!=='ENOENT')throw e;});}}
const save=(path,value)=>textFile(path,JSON.stringify(value,null,2)+'\n');
export function saveMigrationRecordSync(path,value){const tmp=path+'.'+randomUUID()+'.tmp';try{writeFileSync(tmp,JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600,flush:true});renameSync(tmp,path);}finally{try{unlinkSync(tmp);}catch(e){if(e.code!=='ENOENT')throw e;}}}
function freezeControl(record,journal){if(inside(record.source,record.controlDirectory))return;const path=record.controlDirectory+'.zelos-control-freeze.json';let previous;try{previous=JSON.parse(readFileSync(path,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}if(previous&&previous.id!==record.id){const old=JSON.parse(readFileSync(previous.journal,'utf8'));if(old.id!==previous.id||old.status!=='completed')throw fail('STORAGE_CONTROL_MOVING','共享协调账本已有迁移');}saveMigrationRecordSync(path,{id:record.id,journal});}
const quote=n=>'"'+n.replaceAll('"','""')+'"';
const live=pid=>{try{process.kill(pid,0);return true;}catch(e){if(e.code==='ESRCH')return false;throw e;}};
const active=new Set();
async function desktopIdle(root){const owner=await json(join(root,'state','desktop-owner.json')).catch(e=>{if(e.code==='ENOENT')return null;throw e;});if(owner&&(owner.host!==hostname()||live(owner.pid)))throw fail('STORAGE_HOME_BUSY','请先退出使用此目录的桌面应用');}
function idle(db){
 for(const sql of ["SELECT 1 FROM operations WHERE status IN ('held','overdrawn')","SELECT 1 FROM resource_leases WHERE state='active'",'SELECT 1 FROM resource_mutations','SELECT 1 FROM storage_maintenance_locks',"SELECT 1 FROM storage_root_moves WHERE phase='pending'","SELECT 1 FROM resources WHERE state NOT IN ('ready','deleted','superseded')"])
  if(db.prepare(sql).get())throw fail('STORAGE_HOME_BUSY','迁移等待写入、租约、维护及待恢复资源结束');
}
async function control(root,callback,{readOnly=false,migrationId,directory}={}){const dir=directory||join(root,'state','storage-control');if(!await stat(join(dir,'control.sqlite')))return;const ledger=await openStorageLedger(dir,{readOnly,migrationId});try{return await callback(ledger);}finally{ledger.close();}}
async function list(root){const files=[],pending=[root];let count=0;while(pending.length){const path=pending.pop(),s=await lstat(path);if(++count>200000)throw fail('STORAGE_MIGRATION_LIMIT','迁移清单达到条目上限');if(s.isSymbolicLink()||!s.isFile()&&!s.isDirectory())throw fail('STORAGE_UNSAFE_PATH','整根迁移请先整理链接或特殊文件');if(s.isDirectory()){if(relative(root,path).split(/[\\/]/).length>64)throw fail('STORAGE_MIGRATION_LIMIT','迁移目录层级过深');for(const n of await readdir(path))pending.push(join(path,n));}else files.push(path);}return files;}
function rebase(value,from,to){return typeof value==='string'&&isAbsolute(value)&&inside(from,value)?join(to,relative(from,value)):value;}
// Configuration fields and native session headers only. Business messages and
// tool payloads retain their bytes and their historical meaning.
function paths(value,from,to,field){if(Array.isArray(value))return value.map(v=>typeof v==='string'&&['skills','extensions','resources'].includes(field)?rebase(v,from,to):paths(v,from,to));if(!value||typeof value!=='object')return value;return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,typeof v==='string'&&/^(path|cwd|root|directory|home|dataDir|workspaceDirectory|configurationDirectory|sessionPath|session_path|parentSession|filePath|sourcePath|targetPath|outputPath|inputPath|controlDirectory|resources|runtime|config)$/.test(k)?rebase(v,from,to):paths(v,from,to,k)]));}
async function rebaseDatabase(root,from,to){
 const file=join(root,'state','state.sqlite');if(!await stat(file))return {scopes:0,rows:0};const db=new SqliteDatabase(file);let rows=0;
 try{await db.transaction(async()=>{for(const scope of db.db.prepare('SELECT name,source_hash FROM _zelos_scopes').all()){
   if(scope.source_hash!==sqliteCatalog.sourceHash)throw fail('STORAGE_LEDGER_VERSION','请先使用当前版本升级本地数据库');
   for(const [table,columns] of Object.entries({files:['path'],tasks:['session_path'],artifact_shares:['path'],cloud_environments:['root'],skills:['package_path'],mcp_servers:['extension_path']})){
    const name=quote(scope.name+'__'+table),hasDevice=sqliteCatalog.tables[table].columns.some(c=>c.name==='device_id');
    for(const row of db.db.prepare(`SELECT rowid AS migration_row,${columns.map(quote).join(',')} FROM ${name}${hasDevice?' WHERE device_id IS NULL':''}`).all())for(const col of columns){const next=rebase(row[col],from,to);if(next!==row[col]){db.db.prepare(`UPDATE ${name} SET ${quote(col)}=? WHERE rowid=?`).run(next,row.migration_row);rows++;}}
   }
  }if(db.db.prepare('PRAGMA foreign_key_check').all().length)throw Error('迁移数据库关系校验失败');});
  return {scopes:db.db.prepare('SELECT COUNT(*) AS n FROM _zelos_scopes').get().n,rows};
 }finally{await db.close();}
}
async function rebaseFiles(root,from,to){let changed=0;for(const file of await list(root)){
 const rel=relative(root,file).replaceAll('\\','/');
 const header=file.endsWith('.jsonl')&&/(^|\/)sessions\//.test(rel);
 const config=/(^|\/)cache\/capabilities\/prepared\/[^/]+\.json$/.test(rel)||rel==='settings.json'||rel==='executor.json'||/^state\/cli-sessions\/[^/]+\.json$/.test(rel)||/^state\/devices\/[^/]+\.json$/.test(rel)||/(^|\/)session\.json$/.test(rel);
 if(!header&&!config&&rel!=='.env')continue;
 if((await lstat(file)).size>32*1024*1024)throw fail('STORAGE_MIGRATION_LIMIT','迁移元数据超过32MiB，请先整理');
 const before=await readFile(file,'utf8');let after;
 if(rel==='.env'){const env=parseEnv(before);after=before.split('\n').map(line=>{const name=line.match(/^\s*(?:export\s+)?(DATA_DIR|ZELOS_STORAGE_CONTROL_DIR|ZELOS_HOME|ZELOS_USER_DATA|ZELOS_OFFICE_ROOT|ZELOS_CAPABILITY_CACHE)\s*=/)?.[1];if(!name)return line;const next=rebase(env[name],from,to);return next===env[name]?line:name+'='+JSON.stringify(next.replaceAll('\\','/'));}).join('\n');}
 else if(header){after=before.split('\n').map(line=>{let value;try{value=JSON.parse(line);}catch{return line;}if(value.type!=='session')return line;const next={...value,cwd:rebase(value.cwd,from,to),parentSession:rebase(value.parentSession,from,to)};return JSON.stringify(next)===JSON.stringify(value)?line:JSON.stringify(next);}).join('\n');}
 else after=JSON.stringify(paths(JSON.parse(before),from,to),null,2)+'\n';
 if(after!==before){await textFile(file,after);changed++;}
 }return changed;}

async function instanceBaseline(from,directory,instanceId,manifest,migrationId){
 let instanceBytes=manifest.bytes,instanceFiles=manifest.files;
 await control(from,async ledger=>{for(const row of ledger.db.prepare('SELECT path FROM roots WHERE instance=?').all(instanceId))if(!inside(from,row.path)){
  const scan=await inspectStorage(row.path,{kind:'development',countLinks:true,maxEntries:200000,timeoutMs:10000});if(scan.status!=='complete')throw fail('STORAGE_MEASUREMENT_INCOMPLETE','整根复制需要完整实例库存');instanceBytes+=scan.uniqueFileBytes;instanceFiles+=scan.files;
 }},{directory,readOnly:true,migrationId});return {instanceBytes,instanceFiles};
}
/** Offline v3 home transfer. Same-volume rename preserves native ACLs, streams
 * and file identities. Journals live outside both trees and gate startup. */
export async function relocateAgentHome(from,to,{dryRun=false,copy=false,onProgress,signal}={}){
 from=resolve(from);to=resolve(to);if(inside(from,to)||inside(to,from))throw fail('STORAGE_UNSAFE_PATH','迁移源与目标请使用独立目录');
 const journal=from+'.zelos-home-move.json',targetGuard=to+'.zelos-home-target.json',mutex=journal+'.lock';
 if(active.has(key(from)))throw fail('STORAGE_HOME_BUSY','整根迁移正在执行');active.add(key(from));let unlock,serviceUnlock,controlDirectory;
 try{
  await safeStorageDirectory(dirname(from));await safeStorageDirectory(dirname(to));
  let record=await json(journal).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
  if(record&&(record.source!==from||record.destination!==to||record.version!==1))throw fail('STORAGE_HOME_MOVING','请使用原源目录和目标目录恢复迁移');
  if(record?.phase==='completed'){if(identity(await lstat(to,{bigint:true}))!==(record.copy?.stageIdentity||record.identity))throw fail('STORAGE_ROOT_CHANGED','目标目录身份已变化');return {...record,reused:true};}
  if(record&&record.actor.host!==hostname())throw fail('STORAGE_HOME_BUSY','原迁移宿主状态待核对');
  if(record&&record.actor.pid!==process.pid&&live(record.actor.pid))throw fail('STORAGE_HOME_BUSY','原迁移进程仍在运行');
  if(dryRun&&record)return {...record,status:'recovery-required'};
  const source=await stat(from),dest=await stat(to);controlDirectory=record?.controlDirectory||join(from,'state','storage-control');if(record)record.controlDirectory=controlDirectory;
  if(!record){
   if(!source?.isDirectory()||source.isSymbolicLink()||dest)throw fail('STORAGE_ROOT_CHANGED','迁移需要现有源目录及尚未创建的目标');
   copy ||= String(source.dev)!==String((await lstat(dirname(to),{bigint:true})).dev);
   const layout=await json(join(from,'state','layout.json'));if(layout.version!==3)throw fail('STORAGE_LEDGER_VERSION','整根迁移需要v3 SQLite布局');
   await desktopIdle(from);
   const env=parseEnv(await readFile(join(from,'.env'),'utf8').catch(e=>{if(e.code==='ENOENT')return '';throw e;}));
   const settings=await json(join(from,'settings.json')).catch(e=>{if(e.code==='ENOENT')return {};throw e;});
   if(env.DATABASE_URL||[env.DATA_DIR,settings.server?.dataDir].some(path=>path&&key(resolve(from,path))!==key(from)))throw fail('STORAGE_HOME_EXTERNAL','请按独立部署流程迁移外部数据库、数据目录或协调账本');
   if(process.env.DATABASE_URL)throw fail('STORAGE_HOME_EXTERNAL','请按独立部署流程迁移外部数据库或协调账本');
   controlDirectory=resolve(from,process.env.ZELOS_STORAGE_CONTROL_DIR||env.ZELOS_STORAGE_CONTROL_DIR||join(from,'state','storage-control'));
   if(inside(from,controlDirectory)&&key(controlDirectory)!==key(join(from,'state','storage-control')))throw fail('STORAGE_HOME_EXTERNAL','内置协调账本请使用标准 state/storage-control 位置');
   const broker=await json(join(from,'state','database-broker.json')).catch(e=>{if(e.code==='ENOENT')return null;throw e;});if(broker&&live(broker.pid))throw fail('STORAGE_HOME_BUSY','请先关闭使用此目录的桌面、服务和CLI');
   if(await lockfile.check(from,{lockfilePath:join(from,'state','.zelos.lock'),stale:30000}))throw fail('STORAGE_HOME_BUSY','请先关闭使用此目录的服务');
   await control(from,ledger=>{idle(ledger.db);if(ledger.db.prepare('SELECT path FROM roots').all().some(r=>inside(r.path,from)&&!inside(from,r.path)))throw fail('STORAGE_HOME_EXTERNAL','登记根包含 AgentHome 父目录，请先拆分归属');},{readOnly:true,directory:controlDirectory});
   const files=await list(from);const report={status:'ready',mode:copy?'copy':'rename',source:from,destination:to,files:files.length};if(dryRun){if(copy){const manifest=await transferSnapshot(from);await transferBudget(to,manifest,resolveStorageBudget(settings),await instanceBaseline(from,controlDirectory,layout.storageInstanceId||createHash('sha256').update(key(from)).digest('hex'),manifest));report.bytes=manifest.bytes;}return report;}
  }
  // A dead actor can leave proper-lockfile's directory. Its exact owned path
  // and empty contents are checked before rmdir; active actors stay protected.
  if(record&&await stat(mutex)){await safeStorageDirectory(mutex);if((await readdir(mutex)).length)throw fail('STORAGE_ROOT_CHANGED','迁移锁含未知内容');await rmdir(mutex);}
  unlock=await lockfile.lock(journal,{realpath:false,lockfilePath:mutex,stale:30000,retries:0});
  if(!record){
   serviceUnlock=await lockfile.lock(from,{lockfilePath:join(from,'state','.zelos.lock'),stale:30000,retries:0});
   const layout=await json(join(from,'state','layout.json'));
   record={version:1,id:randomUUID(),controlDirectory,status:'pending',mode:copy?'copy':'rename',source:from,destination:to,identity:identity(source),parentIdentity:identity(await lstat(dirname(to),{bigint:true})),instanceId:layout.storageInstanceId||createHash('sha256').update(key(from)).digest('hex'),phase:'prepared',actor:{pid:process.pid,host:hostname()},serviceLockIdentity:identity(await lstat(join(from,'state','.zelos.lock'),{bigint:true})),startedAt:new Date().toISOString()};
   const fence=await openStorageLedger(record.controlDirectory,{migrationId:record.id});try{fence.transaction(()=>{idle(fence.db);saveMigrationRecordSync(journal,record);freezeControl(record,journal);});}finally{fence.close();}
  }else{
   const path=join(source?from:to,'state','.zelos.lock'),old=await stat(path);
   if(old){if(identity(old)!==record.serviceLockIdentity||(await readdir(path)).length)throw fail('STORAGE_HOME_BUSY','原服务锁需要核对');await safeStorageDirectory(path);await rmdir(path);}
   record.actor={pid:process.pid,host:hostname()};await save(journal,record);
  }
  if(!inside(from,record.controlDirectory)){
   const frozen=await json(record.controlDirectory+'.zelos-control-freeze.json').catch(e=>{if(e.code==='ENOENT')return null;throw e;});
   if(frozen?.id!==record.id){const fence=await openStorageLedger(record.controlDirectory,{migrationId:record.id});try{fence.transaction(()=>{idle(fence.db);freezeControl(record,journal);});}finally{fence.close();}}
  }
  const guard=await json(targetGuard).catch(e=>{if(e.code==='ENOENT')return null;throw e;});if(guard&&(guard.id!==record.id||guard.journal!==journal))throw fail('STORAGE_ROOT_CHANGED','目标迁移标记属于其他任务');if(!guard)await writeFile(targetGuard,JSON.stringify({id:record.id,journal}),{flag:'wx',mode:0o600,flush:true});
  await onProgress?.({phase:'prepared',source:from,destination:to});
  if(serviceUnlock){await serviceUnlock();serviceUnlock=undefined;}
  if(identity(await lstat(dirname(to),{bigint:true}))!==record.parentIdentity)throw fail('STORAGE_ROOT_CHANGED','目标父目录身份已变化');
  if(record.mode==='copy'&&!record.copy){
   await control(from,ledger=>{idle(ledger.db);if(inside(from,record.controlDirectory))ledger.db.exec('PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode=DELETE;');},{migrationId:record.id,directory:rebase(record.controlDirectory,from,from)});
   record.copy=await prepareTreeTransfer(from,to);record.policy=resolveStorageBudget(await json(join(from,'settings.json')).catch(e=>{if(e.code==='ENOENT')return {};throw e;}));
   record.instanceBaseline=await instanceBaseline(from,record.controlDirectory,record.instanceId,record.copy,record.id);await transferBudget(to,record.copy,record.policy,record.instanceBaseline);await save(journal,record);
  }
  if(record.mode==='copy')await publishTreeTransfer(from,to,record.copy,{save:()=>save(journal,record),check:()=>transferBudget(to,record.copy,record.policy,{...record.instanceBaseline,remaining:record.copy.bytes-record.copy.copiedBytes}),onProgress,signal});
  if(record.phase!=='cleanup'){
  if(record.mode==='rename'&&await stat(from)){if(await stat(to)||identity(await lstat(from,{bigint:true}))!==record.identity)throw fail('STORAGE_ROOT_CHANGED','迁移源或目标已变化');await desktopIdle(from);await control(from,ledger=>idle(ledger.db),{migrationId:record.id,directory:rebase(record.controlDirectory,from,from)});await rename(from,to);}
  if(identity(await lstat(to,{bigint:true}))!==(record.copy?.stageIdentity||record.identity))throw fail('STORAGE_ROOT_CHANGED','迁移目标身份待核对');
  record.phase='rebasing';await save(journal,record);await onProgress?.({phase:'moved',source:from,destination:to});
  record.database=await rebaseDatabase(to,from,to);record.configurationFiles=await rebaseFiles(to,from,to);
  await control(to,async ledger=>{idle(ledger.db);const rootInfo=new Map();for(const row of ledger.db.prepare('SELECT * FROM roots').all().filter(row=>inside(from,row.path)||inside(to,row.path)))rootInfo.set(row.id,await lstat(rebase(row.path,from,to),{bigint:true}));const resources=[];for(const row of ledger.db.prepare("SELECT r.*,h.path AS home FROM resources r JOIN roots h ON h.id=r.root WHERE r.state='ready'").all().filter(row=>inside(from,row.home)||inside(to,row.home)))resources.push({id:row.id,info:await inspectStorageResource(join(rebase(row.home,from,to),row.path))});ledger.transaction(()=>{idle(ledger.db);for(const row of ledger.db.prepare('SELECT * FROM roots').all()){
   if(!inside(from,row.path)&&!inside(to,row.path))continue;
   const info=rootInfo.get(row.id);ledger.db.prepare('UPDATE roots SET path=?,identity=?,device=?,revision=revision+1 WHERE id=?').run(rebase(row.path,from,to),identity(info),String(info.dev),row.id);
  }for(const {id,info}of resources)ledger.db.prepare('UPDATE resources SET identity=?,physical_key=?,fingerprint=?,stable_fingerprint=?,bytes=?,files=? WHERE id=?').run(info.identity,info.physicalKey,info.fingerprint,info.stableFingerprint,info.bytes,info.files,id);ledger.db.prepare("UPDATE usage SET measured_at=''").run();if(ledger.db.prepare('PRAGMA foreign_key_check').all().length)throw Error('迁移账本关系校验失败');});},{migrationId:record.id,directory:rebase(record.controlDirectory,from,to)});
  const layout=await json(join(to,'state','layout.json'));await save(join(to,'state','layout.json'),{...layout,storageInstanceId:record.instanceId});
  await onProgress?.({phase:'rebased',source:from,destination:to});
   if(record.mode==='copy'){await restoreTransferMetadata(from,to,record.copy);record.copy.finalManifest=await transferSnapshot(to);record.phase='cleanup';await save(journal,record);}
  }
  if(record.mode==='copy'){await onProgress?.({phase:'cleanup',source:from,destination:to});await cleanupTreeTransfer(from,to,record.copy,{signal});record.copy.entries=[];delete record.copy.finalManifest;}
  record.phase='completed';record.status='completed';record.completedAt=new Date().toISOString();await save(journal,record);
  return {...record,next:{ZELOS_HOME:to,DATA_DIR:to,...(record.controlDirectory?{ZELOS_STORAGE_CONTROL_DIR:rebase(record.controlDirectory,from,to)}:{})}};
 }finally{await serviceUnlock?.();await unlock?.();active.delete(key(from));}
}

export {idle as assertHomeMigrationIdle,save as saveMigrationRecord};
