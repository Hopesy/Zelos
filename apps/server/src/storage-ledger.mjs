import {assertStorageMigrationAvailable} from './storage-migration-gate.mjs';
import { DatabaseSync } from 'node:sqlite';
import { lstat, mkdir, realpath, statfs, readdir } from 'node:fs/promises';
import { resolve, join, relative, parse, isAbsolute, dirname as directoryOf } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { inspectStorage } from './storage-inventory.mjs';
import { assertStorageRequirements } from './storage-budget.mjs';
import { assessStoragePressure, publicStoragePressure } from './storage-pressure.mjs';
import { recordStorageMetrics, storageMetrics } from './storage-metrics.mjs';
import { pruneStorageHistory, storageHistoryLimits } from './storage-history.mjs';
import { storageScopeKeys as scopeKeys, storageUnmeasuredGrowth, storageDirectoryObservation } from './storage-scope.mjs';
import { StorageEmergencyReserve } from './storage-emergency.mjs';
import {storageFilesystemId,recoverStorageMount} from './storage-mount.mjs';

const processIdentity = randomUUID(), host = hostname();
const same = (a, b) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
const inside = (root,path) => {const part=relative(root,path);return !isAbsolute(part)&&part!=='..'&&!part.startsWith('..\\')&&!part.startsWith('../');};
const digest = value => createHash('sha256').update(value).digest('hex');
const fail = (code, message, details = {}) => Object.assign(Error(message), { code, details });
const amount = value => Number.isSafeInteger(value) && value >= 0;
const sum = values => { const value = values.reduce((n, v) => n + BigInt(v), 0n); if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) throw fail('STORAGE_OVERFLOW', '存储账目超过安全范围'); return Number(value); };
const id = value => typeof value === 'string' && value.length > 0 && value.length <= 256 && !/[\x00-\x1f]/.test(value);
const scopeJson = scope => JSON.stringify(Object.fromEntries(['ownerId', 'workspaceId', 'taskId'].filter(key => scope[key]).map(key => [key, scope[key]])));
const inventoryUsage = (report, paths, excluded = []) => {
  const seen=new Set();let bytes=0,files=0;
  for(const entry of report.metadataEntries){
    const path=resolve(report.root,entry.path);
    if(entry.kind!=='file'||!paths.some(root=>inside(root,path))||excluded.some(root=>inside(root,path)))continue;
    files++;const identity=entry.identity.endsWith(':0')?path:entry.identity;
    if(!seen.has(identity)){seen.add(identity);bytes=sum([bytes,entry.bytes]);}
  }
  return {bytes,files};
};

export async function safeStorageDirectory(path, { create = false } = {}) {
  path = resolve(path); let current = parse(path).root;
  for (const part of relative(current, path).split(/[\\/]/).filter(Boolean)) {
    current = join(current, part);
    let info = await lstat(current).catch(error => { if (error.code === 'ENOENT' && create) return null; throw error; });
    if (!info) { await mkdir(current, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error; }); info = await lstat(current); }
    if (!info.isDirectory() || info.isSymbolicLink()) throw fail('STORAGE_UNSAFE_PATH', '存储目录含有链接或无效组件');
  }
  if (!same(await realpath(path), path)) throw fail('STORAGE_UNSAFE_PATH', '存储目录实际位置已变化');
  return path;
}

/** One host-owned coordinator per shared execution volume; callers authenticate scope before entering this module. */
export async function openStorageLedger(directory, { readOnly = false, migrationId } = {}) {
  assertStorageMigrationAvailable(directory,migrationId);
  directory = await safeStorageDirectory(directory, { create: !readOnly });
  const file = join(directory, 'control.sqlite');
  for (const path of [file, file + '-wal', file + '-shm']) {
    const info = await lstat(path).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
    if (info && (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1)) throw fail('STORAGE_UNSAFE_PATH', '存储账本文件类型无效');
  }
  return new StorageLedger(file, { readOnly, migrationId });
}

class StorageLedger {
  constructor(file, { readOnly, migrationId }) {
    this.readOnly=readOnly;
    this.migrationId=migrationId;
    this.emergency = new StorageEmergencyReserve(file + '.emergency-reserve');
    try {
    if (!readOnly) this.emergency.initialize();
    this.file = file; assertStorageMigrationAvailable(directoryOf(file),migrationId); this.db = new DatabaseSync(file, { readOnly });
    this.actor = Object.freeze({ pid: process.pid, host, process: processIdentity });
      this.db.exec('PRAGMA busy_timeout=5000');
      if (readOnly) {
        if (this.db.prepare('PRAGMA application_id').get().application_id !== 0x5a535447 || this.db.prepare('PRAGMA user_version').get().user_version !== 14) throw fail('STORAGE_LEDGER_VERSION', '只读查询需要当前存储账本版本');
        return;
      }
      this.transaction(() => {
        const application = this.db.prepare('PRAGMA application_id').get().application_id;
        const version = this.db.prepare('PRAGMA user_version').get().user_version;
        if (application !== 0 && application !== 0x5a535447 || version > 14 || application === 0 && this.db.prepare("SELECT 1 FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' LIMIT 1").get()) throw fail('STORAGE_LEDGER_VERSION', '存储协调账本格式或版本不兼容');
        this.db.exec(`
        CREATE TABLE IF NOT EXISTS roots(id TEXT PRIMARY KEY,path TEXT NOT NULL UNIQUE,device TEXT NOT NULL,identity TEXT NOT NULL,instance TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 0,policy TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS volumes(device TEXT PRIMARY KEY,state TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS usage(root TEXT NOT NULL REFERENCES roots(id),scope TEXT NOT NULL,bytes INTEGER NOT NULL,files INTEGER NOT NULL,measured_at TEXT NOT NULL,baseline INTEGER NOT NULL,paths_complete INTEGER NOT NULL DEFAULT 1,PRIMARY KEY(root,scope));
        CREATE TABLE IF NOT EXISTS scope_paths(root TEXT NOT NULL REFERENCES roots(id),scope TEXT NOT NULL,path TEXT NOT NULL,exclusive INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(root,scope,path));
        CREATE TABLE IF NOT EXISTS scope_path_sources(root TEXT NOT NULL,scope TEXT NOT NULL,path TEXT NOT NULL,source TEXT NOT NULL,PRIMARY KEY(root,scope,path,source),FOREIGN KEY(root,scope,path) REFERENCES scope_paths(root,scope,path) ON DELETE CASCADE);
        CREATE TABLE IF NOT EXISTS storage_owner_projects(root TEXT NOT NULL REFERENCES roots(id),project TEXT NOT NULL,owner TEXT NOT NULL,PRIMARY KEY(root,project));
        CREATE TABLE IF NOT EXISTS storage_root_moves(root TEXT PRIMARY KEY REFERENCES roots(id),source TEXT NOT NULL,destination TEXT NOT NULL,identity TEXT NOT NULL,actor TEXT NOT NULL,phase TEXT NOT NULL,started_at INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS storage_root_removals(id TEXT PRIMARY KEY,path TEXT NOT NULL,instance TEXT NOT NULL,device TEXT NOT NULL,identity TEXT NOT NULL,removed_at INTEGER NOT NULL,summary TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS operations(seq INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT NOT NULL UNIQUE,root TEXT NOT NULL REFERENCES roots(id),scope TEXT NOT NULL,token TEXT NOT NULL,status TEXT NOT NULL,pid INTEGER NOT NULL,host TEXT NOT NULL,process TEXT NOT NULL,writer TEXT NOT NULL,bytes INTEGER NOT NULL,files INTEGER NOT NULL,actual_bytes INTEGER NOT NULL DEFAULT 0,actual_files INTEGER NOT NULL DEFAULT 0,heartbeat INTEGER NOT NULL,completed_at INTEGER,outcome TEXT);
        CREATE INDEX IF NOT EXISTS operation_root_status ON operations(root,status);
        CREATE INDEX IF NOT EXISTS operation_history ON operations(status,completed_at);
        CREATE UNIQUE INDEX IF NOT EXISTS operation_token ON operations(token);
        CREATE TABLE IF NOT EXISTS usage_observations(root TEXT NOT NULL,scope TEXT NOT NULL,operation INTEGER NOT NULL REFERENCES operations(seq) ON DELETE CASCADE,bytes INTEGER NOT NULL,files INTEGER NOT NULL,PRIMARY KEY(root,scope,operation),FOREIGN KEY(root,scope) REFERENCES usage(root,scope) ON DELETE CASCADE);
        CREATE INDEX IF NOT EXISTS usage_observation_operation ON usage_observations(operation);
        CREATE TABLE IF NOT EXISTS resource_areas(id TEXT PRIMARY KEY,root TEXT NOT NULL REFERENCES roots(id),path TEXT NOT NULL,categories TEXT NOT NULL,UNIQUE(root,path));
        CREATE TABLE IF NOT EXISTS resources(id TEXT PRIMARY KEY,root TEXT NOT NULL REFERENCES roots(id),area TEXT NOT NULL REFERENCES resource_areas(id),path TEXT NOT NULL,path_key TEXT NOT NULL,identity TEXT NOT NULL,physical_key TEXT NOT NULL,fingerprint TEXT NOT NULL,stable_fingerprint TEXT NOT NULL,category TEXT NOT NULL,family TEXT NOT NULL,version TEXT NOT NULL,scope TEXT NOT NULL,task_state TEXT,state TEXT NOT NULL,bytes INTEGER NOT NULL,files INTEGER NOT NULL,registered_at INTEGER NOT NULL,last_used INTEGER NOT NULL,generation INTEGER NOT NULL DEFAULT 1,pinned INTEGER NOT NULL DEFAULT 0,offline INTEGER NOT NULL DEFAULT 0,trash TEXT,claim TEXT,claim_actor TEXT,attempts INTEGER NOT NULL DEFAULT 0,retry_at INTEGER NOT NULL DEFAULT 0,last_error TEXT);
        CREATE UNIQUE INDEX IF NOT EXISTS resource_live_path ON resources(root,path_key) WHERE state IN ('ready','claiming');
        CREATE TABLE IF NOT EXISTS resource_refs(resource TEXT NOT NULL REFERENCES resources(id),consumer TEXT NOT NULL,PRIMARY KEY(resource,consumer));
        CREATE TABLE IF NOT EXISTS resource_edges(parent TEXT NOT NULL REFERENCES resources(id),child TEXT NOT NULL REFERENCES resources(id),PRIMARY KEY(parent,child));
        CREATE TABLE IF NOT EXISTS resource_leases(token TEXT PRIMARY KEY,resource TEXT NOT NULL REFERENCES resources(id),consumer TEXT NOT NULL,actor TEXT NOT NULL,state TEXT NOT NULL,expires INTEGER NOT NULL,heartbeat INTEGER NOT NULL,released_at INTEGER,UNIQUE(resource,consumer,actor));
        CREATE INDEX IF NOT EXISTS resource_lease_state ON resource_leases(resource,state);
        CREATE TABLE IF NOT EXISTS storage_gc_runs(id TEXT PRIMARY KEY,root TEXT NOT NULL REFERENCES roots(id),completed_at INTEGER NOT NULL,report TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS resource_gc_entries(resource TEXT NOT NULL REFERENCES resources(id),path TEXT NOT NULL,depth INTEGER NOT NULL,kind TEXT NOT NULL,identity TEXT NOT NULL,fingerprint TEXT NOT NULL,bytes INTEGER NOT NULL,PRIMARY KEY(resource,path));
        CREATE TABLE IF NOT EXISTS resource_mutations(root TEXT NOT NULL REFERENCES roots(id),path TEXT NOT NULL,token TEXT NOT NULL UNIQUE,actor TEXT NOT NULL,started_at INTEGER NOT NULL,PRIMARY KEY(root,path));
        CREATE TABLE IF NOT EXISTS storage_maintenance_locks(root TEXT PRIMARY KEY REFERENCES roots(id),token TEXT NOT NULL,actor TEXT NOT NULL,kind TEXT NOT NULL,started_at INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS storage_maintenance_schedule(root TEXT PRIMARY KEY REFERENCES roots(id),last_started INTEGER NOT NULL,last_completed INTEGER,next_at INTEGER NOT NULL,failures INTEGER NOT NULL DEFAULT 0,last_error TEXT,reason TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS storage_metrics(root TEXT PRIMARY KEY REFERENCES roots(id) ON DELETE CASCADE,started_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,counters TEXT NOT NULL CHECK(length(counters)<=2048));
        PRAGMA application_id=0x5a535447; PRAGMA user_version=14;`);
        if(!this.db.prepare('PRAGMA table_info(storage_root_moves)').all().some(item=>item.name==='context'))this.db.exec('ALTER TABLE storage_root_moves ADD COLUMN context TEXT');
        if(!this.db.prepare('PRAGMA table_info(roots)').all().some(item=>item.name==='filesystem_id'))this.db.exec('ALTER TABLE roots ADD COLUMN filesystem_id TEXT');
        this.db.exec(`CREATE TRIGGER IF NOT EXISTS storage_root_mount_moved AFTER UPDATE OF path ON roots
          WHEN OLD.path<>NEW.path BEGIN UPDATE roots SET filesystem_id=NULL WHERE id=NEW.id; END;`);
        // Old scope snapshots have no durable path catalog. Preserve their charge
        // until the host supplies a complete migration/rebinding inventory.
        if (!this.db.prepare('PRAGMA table_info(usage)').all().some(item => item.name === 'paths_complete')) this.db.exec('ALTER TABLE usage ADD COLUMN paths_complete INTEGER NOT NULL DEFAULT 0');
        if (!this.db.prepare('PRAGMA table_info(operations)').all().some(item => item.name === 'external_context')) this.db.exec('ALTER TABLE operations ADD COLUMN external_context TEXT');
        for (const column of ['observed_bytes', 'observed_files']) {
          if (!this.db.prepare('PRAGMA table_info(operations)').all().some(item => item.name === column)) this.db.exec(`ALTER TABLE operations ADD COLUMN ${column} INTEGER NOT NULL DEFAULT 0`);
        }
        if (!this.db.prepare('PRAGMA table_info(resources)').all().some(column => column.name === 'gc_stage')) this.db.exec("ALTER TABLE resources ADD COLUMN gc_stage TEXT NOT NULL DEFAULT ''");
        if (!this.db.prepare('PRAGMA table_info(resources)').all().some(column => column.name === 'closed_at')) {
          this.db.exec('ALTER TABLE resources ADD COLUMN closed_at INTEGER');
          this.db.prepare("UPDATE resources SET closed_at=? WHERE state IN ('deleted','superseded')").run(Date.now());
        }
      });
      const pageSize = Number(this.db.prepare('PRAGMA page_size').get().page_size);
      this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA journal_size_limit=8388608; PRAGMA wal_autocheckpoint=128; PRAGMA max_page_count=${Math.floor(64 * 1024 * 1024 / pageSize)};`);
    } catch (error) { try { this.db?.close(); } catch {} throw this.emergency.handle(error); }
  }
  close() { this.db.close(); }
  metrics(rootId) { return storageMetrics(this, rootId); }
  recordMetrics(rootId, increments, peaks) { recordStorageMetrics(this, rootId, increments, peaks); }
  transaction(run) {
    try { assertStorageMigrationAvailable(directoryOf(this.file),this.migrationId); this.db.exec('BEGIN IMMEDIATE'); assertStorageMigrationAvailable(directoryOf(this.file),this.migrationId); const result = run(); this.db.exec('COMMIT'); return result; }
    catch (error) { try { if (this.db.isTransaction) this.db.exec('ROLLBACK'); } catch {} throw this.emergency.handle(error); }
  }
  root(rootId) {
    assertStorageMigrationAvailable(directoryOf(this.file),this.migrationId);
    const root = this.db.prepare('SELECT * FROM roots WHERE id=?').get(rootId);
    if (!root) throw fail('STORAGE_UNKNOWN_ROOT', '请先登记存储根');
    if(this.db.prepare("SELECT 1 FROM storage_root_moves WHERE root=? AND phase='pending'").get(rootId))throw fail('STORAGE_ROOT_MOVING','存储目录迁移待完成，请恢复原迁移');
    return root;
  }
  async registerRoot(path, { instanceId, policy }) {
    if (!id(instanceId)) throw fail('STORAGE_INVALID_SCOPE', '存储实例标识无效');
    path = await safeStorageDirectory(path);
    const previous=this.db.prepare('SELECT * FROM roots').all().find(root=>same(root.path,path));
    if(previous)await this.volume(previous);
    const info = await lstat(path, { bigint: true }), device = String(info.dev), identity = `${info.dev}:${info.ino}`;
    const filesystemId=await storageFilesystemId(path);
    const key = process.platform === 'win32' ? path.toLowerCase() : path;
    let rootId;
    this.transaction(() => {
      // Resolve identity under the write lock: another process may have
      // registered this same path between the filesystem checks and BEGIN.
      rootId = this.db.prepare('SELECT * FROM roots').all().find(row=>same(row.path,path))?.id||(this.db.prepare('SELECT 1 FROM roots WHERE id=? UNION ALL SELECT 1 FROM storage_root_removals WHERE id=?').get(digest(key),digest(key))?digest(key+'\0'+randomUUID()):digest(key));
      for(const move of this.db.prepare("SELECT * FROM storage_root_moves WHERE phase='pending'").all())if(inside(path,move.destination)||inside(move.destination,path)||inside(path,move.source)||inside(move.source,path))throw fail('STORAGE_ROOT_MOVING','目录已有待恢复迁移');
      if (!this.db.prepare('SELECT 1 FROM roots WHERE id=?').get(rootId) && this.db.prepare('SELECT COUNT(*) AS n FROM roots').get().n>=1024) throw fail('STORAGE_ROOT_LIMIT','存储根登记达到1024个上限');
      for (const previous of this.db.prepare('SELECT * FROM roots').all()) {
        if (previous.id === rootId) {
          this.root(rootId);
          if (previous.instance !== instanceId || previous.identity !== identity) throw fail('STORAGE_ROOT_CHANGED', '存储根身份或实例归属已变化');
          continue;
        }
        const a = relative(previous.path, path), b = relative(path, previous.path);
        const inside = value => !isAbsolute(value) && value !== '..' && !value.startsWith('..\\') && !value.startsWith('../');
        if (inside(a) || inside(b)) throw fail('STORAGE_OVERLAPPING_ROOT', '存储根重叠，请复用已登记根与范围');
      }
      this.db.prepare('INSERT INTO roots(id,path,device,identity,instance,policy) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET policy=excluded.policy').run(rootId, path, device, identity, instanceId, JSON.stringify(policy.volume));
      this.db.prepare('UPDATE roots SET filesystem_id=? WHERE id=?').run(filesystemId,rootId);
    });
    return rootId;
  }
  async volume(root) {
    await safeStorageDirectory(root.path);
    const info = await lstat(root.path, { bigint: true });
    if (`${info.dev}:${info.ino}` !== root.identity) Object.assign(root,await recoverStorageMount(this,root,info));
    else if(!root.filesystem_id&&!this.readOnly&&process.platform==='linux'){
      const filesystemId=await storageFilesystemId(root.path);
      this.db.prepare('UPDATE roots SET filesystem_id=? WHERE id=? AND identity=?').run(filesystemId,root.id,root.identity);
      root.filesystem_id=filesystemId;
    }
    const value = await statfs(root.path, { bigint: true });
    const availableBytes = Number(value.bavail * value.bsize);
    if (!amount(availableBytes)) throw fail('STORAGE_MEASUREMENT_INVALID', '卷剩余容量超出测量范围');
    return { availableBytes, measuredAt: new Date().toISOString(), device: root.device };
  }
  /** Explicit host mapping for an authorized directory. Reuse a parent, or
   * atomically widen idle accounting-only roots. Resource/GC roots need their
   * own full migration, and active writers keep their original identity. */
  async registerAccountingRoot(path,{instanceId,policy,widen=true,migrateResources=false}) {
    if (!id(instanceId)) throw fail('STORAGE_INVALID_SCOPE','存储实例标识无效');
    path=resolve(path);
    for(const move of this.db.prepare("SELECT * FROM storage_root_moves WHERE phase='pending'").all())if(inside(path,move.destination)||inside(move.destination,path)||inside(path,move.source)||inside(move.source,path))throw fail('STORAGE_ROOT_MOVING','目录迁移正在恢复，请保留原路径状态');
    path=await safeStorageDirectory(path,{create:true});
    const roots=this.db.prepare('SELECT * FROM roots').all();
    const parent=roots.find(root=>inside(root.path,path));
    if(parent){
      if(parent.instance!==instanceId)throw fail('STORAGE_ROOT_CHANGED','目录归属另一个存储实例');
      await this.volume(parent);
      this.transaction(()=>{
        const changed=this.db.prepare('UPDATE roots SET policy=? WHERE id=? AND identity=? AND instance=?').run(JSON.stringify(policy.volume),parent.id,parent.identity,instanceId);
        if(changed.changes!==1)throw fail('STORAGE_MEASUREMENT_CHANGED','目录登记在复用期间已变化');
      });
      return this.root(parent.id);
    }
    const children=roots.filter(root=>inside(path,root.path));
    if(!children.length)return this.root(await this.registerRoot(path,{instanceId,policy}));
    if(!widen)throw fail('STORAGE_OVERLAPPING_ROOT','存储根重叠，需要可信宿主完成范围合并');
    const info=await lstat(path,{bigint:true}),device=String(info.dev),identity=`${info.dev}:${info.ino}`;
    for(const child of children){
      if(child.instance!==instanceId||child.device!==device)throw fail('STORAGE_ROOT_CHANGED','目录合并需要同实例和同一文件系统');
      await this.volume(child);
    }
    const rootKey=process.platform==='win32'?path.toLowerCase():path,initialId=digest(rootKey),rootId=this.db.prepare('SELECT 1 FROM roots WHERE id=? UNION ALL SELECT 1 FROM storage_root_removals WHERE id=?').get(initialId,initialId)?digest(rootKey+'\0'+randomUUID()):initialId;
    this.transaction(()=>{
      const current=this.db.prepare('SELECT * FROM roots').all();
      if(current.some(root=>inside(root.path,path)||inside(path,root.path)&&!children.some(child=>child.id===root.id&&child.revision===root.revision)))throw fail('STORAGE_MEASUREMENT_CHANGED','目录登记在合并期间已变化');
      for(const child of children){
        this.root(child.id);
        if(!current.some(root=>root.id===child.id&&root.revision===child.revision))throw fail('STORAGE_MEASUREMENT_CHANGED','目录登记在合并期间已变化');
        if(this.db.prepare("SELECT 1 FROM operations WHERE root=? AND status IN ('held','overdrawn') LIMIT 1").get(child.id)||
          this.db.prepare('SELECT 1 FROM resource_mutations WHERE root=? LIMIT 1').get(child.id)||
          this.db.prepare('SELECT 1 FROM storage_maintenance_locks WHERE root=? LIMIT 1').get(child.id))throw fail('STORAGE_ROOT_BUSY','目录仍有活动写入或维护，请在结束后重试');
        if(this.db.prepare('SELECT 1 FROM resource_areas WHERE root=? LIMIT 1').get(child.id)){
          if(!migrateResources)throw fail('STORAGE_ROOT_MIGRATION_REQUIRED','目录含受管资源，需要完整迁移后重试');
          if(this.db.prepare("SELECT 1 FROM resources WHERE root=? AND state NOT IN ('ready','deleted','superseded') LIMIT 1").get(child.id)||this.db.prepare("SELECT 1 FROM resource_leases l JOIN resources r ON r.id=l.resource WHERE r.root=? AND l.state='active' LIMIT 1").get(child.id))throw fail('STORAGE_ROOT_BUSY','资源消费者或回收仍在运行');
        }
      }
      const projected=new Map(),paths=[],pathSources=[],owners=[];
      const all=this.db.prepare('SELECT * FROM operations').all().filter(row=>children.some(child=>child.id===row.root));
      const baseline=Math.max(0,...all.map(row=>row.seq));
      for(const child of children){
        const scopes=this.db.prepare('SELECT * FROM usage WHERE root=?').all(child.id),operations=all.filter(row=>row.root===child.id);
        const keys=new Set([...scopes.map(row=>row.scope),...operations.flatMap(row=>Object.values(scopeKeys(JSON.parse(row.scope))))]);
        for(const key of keys){
          const snapshot=scopes.find(row=>row.scope===key),scoped=operations.filter(row=>Object.values(scopeKeys(JSON.parse(row.scope))).includes(key));
          const observed=new Map(this.db.prepare('SELECT * FROM usage_observations WHERE root=? AND scope=?').all(child.id,key).map(row=>[row.operation,row]));
          const value=projected.get(key)||{bytes:0,files:0,complete:1};
          for(const unit of ['bytes','files'])value[unit]=sum([value[unit],Math.max(0,sum([snapshot?.[unit]||0,...scoped.map(row=>storageUnmeasuredGrowth(row,snapshot,observed.get(row.seq),unit))]))]);
          if(snapshot?.paths_complete===0||!snapshot&&!this.db.prepare('SELECT 1 FROM scope_paths WHERE root=? AND scope=? LIMIT 1').get(child.id,key))value.complete=0;projected.set(key,value);
        }
        for(const item of this.db.prepare('SELECT * FROM scope_paths WHERE root=?').all(child.id))paths.push({...item,path:relative(path,resolve(child.path,item.path)).replaceAll('\\','/')});
        for(const item of this.db.prepare('SELECT * FROM scope_path_sources WHERE root=?').all(child.id))pathSources.push({...item,path:relative(path,resolve(child.path,item.path)).replaceAll('\\','/')});
        owners.push(...this.db.prepare('SELECT * FROM storage_owner_projects WHERE root=?').all(child.id));
      }
      if([...new Set(paths.map(item=>item.scope))].some(key=>paths.filter(item=>item.scope===key).length>1024)||
        this.db.prepare('SELECT COUNT(*) AS n FROM usage').get().n-children.reduce((n,child)=>n+this.db.prepare('SELECT COUNT(*) AS n FROM usage WHERE root=?').get(child.id).n,0)+projected.size>storageHistoryLimits.usageScopes)throw fail('STORAGE_SCOPE_LIMIT','合并目录的计量索引达到上限');
      this.db.prepare('INSERT INTO roots(id,path,device,identity,instance,revision,policy) VALUES(?,?,?,?,?,1,?)').run(rootId,path,device,identity,instanceId,JSON.stringify(policy.volume));
      for(const child of children){
        for(const area of this.db.prepare('SELECT * FROM resource_areas WHERE root=?').all(child.id))this.db.prepare('UPDATE resource_areas SET root=?,path=? WHERE id=?').run(rootId,relative(path,resolve(child.path,area.path)).replaceAll('\\','/'),area.id);
        for(const resource of this.db.prepare('SELECT * FROM resources WHERE root=?').all(child.id)){
          const moved=relative(path,resolve(child.path,resource.path)).replaceAll('\\','/');
          this.db.prepare('UPDATE resources SET root=?,path=?,path_key=? WHERE id=?').run(rootId,moved,process.platform==='win32'?moved.toLowerCase():moved,resource.id);
        }
        this.db.prepare('DELETE FROM storage_owner_projects WHERE root=?').run(child.id);
        this.db.prepare('DELETE FROM storage_root_moves WHERE root=?').run(child.id);
        this.db.prepare('UPDATE operations SET root=? WHERE root=?').run(rootId,child.id);
        this.db.prepare('UPDATE storage_gc_runs SET root=? WHERE root=?').run(rootId,child.id);
        this.db.prepare('DELETE FROM usage WHERE root=?').run(child.id);
        this.db.prepare('DELETE FROM scope_paths WHERE root=?').run(child.id);
        this.db.prepare('DELETE FROM storage_maintenance_schedule WHERE root=?').run(child.id);
        this.db.prepare('DELETE FROM roots WHERE id=?').run(child.id);
      }
      for(const item of paths)this.db.prepare('INSERT INTO scope_paths(root,scope,path,exclusive) VALUES(?,?,?,?)').run(rootId,item.scope,item.path,item.exclusive);
      for(const item of pathSources)this.db.prepare('INSERT INTO scope_path_sources(root,scope,path,source) VALUES(?,?,?,?)').run(rootId,item.scope,item.path,item.source);
      for(const item of owners){const prior=this.db.prepare('SELECT owner FROM storage_owner_projects WHERE root=? AND project=?').get(rootId,item.project);if(prior&&prior.owner!==item.owner)throw fail('STORAGE_SCOPE_CONFLICT','合并根的账号索引存在冲突');this.db.prepare('INSERT INTO storage_owner_projects(root,project,owner) VALUES(?,?,?) ON CONFLICT DO NOTHING').run(rootId,item.project,item.owner);}
      for(const [key,value] of projected)this.db.prepare("INSERT INTO usage(root,scope,bytes,files,measured_at,baseline,paths_complete) VALUES(?,?,?,?,'',?,?)").run(rootId,key,value.bytes,value.files,baseline,key===JSON.stringify(['instance'])?1:value.complete);
    });
    return this.root(rootId);
  }
  /** Refresh only at a quiet revision, so a concurrent reservation cannot disappear into the baseline. */
  async measure(rootId, measurements = [{ scope: {}, relativePath: '' }], { allowActive = false, directoryToken } = {}) {
    const measurementStarted = performance.now();
    await this.registerScopePaths(rootId,measurements);
    const root = this.root(rootId);
    const directorySamples=[];let directoryInventory,directoryVolume;
    if(directoryToken){
      const caller=this.owned(directoryToken);
      if(caller.root!==rootId||caller.status!=='held'||!storageDirectoryObservation(caller))throw fail('STORAGE_OPERATION_CONFLICT','目录观察需要活动执行租约');
      // Refresh every overlapping observer in this accounting root in one epoch.
      // A passive scan still retains old charge; only this explicit writer sample
      // acknowledges shrink for directory monitors, never for ordinary writers.
      await this.volume(root);
      directoryInventory=await inspectStorage(root.path,{kind:'development',countLinks:true,collectMetadata:true,maxEntries:200000,timeoutMs:30000});
      if(directoryInventory.status!=='complete')throw fail(!directoryInventory.stopReason&&directoryInventory.errors.every(e=>e.code==='ENOENT')&&directoryInventory.skipped.every(e=>['directory-changed-during-scan','directory-changed'].includes(e.reason))?'STORAGE_MEASUREMENT_CHANGED':'STORAGE_MEASUREMENT_INCOMPLETE','执行目录扫描待恢复');
      directoryVolume=await this.volume(root);
      if(this.root(rootId).revision!==root.revision)throw fail('STORAGE_MEASUREMENT_CHANGED','执行扫描期间账目已变化');
      for(const row of this.db.prepare("SELECT * FROM operations WHERE root=? AND status='held'").all(rootId).filter(storageDirectoryObservation)){
        const context=JSON.parse(row.external_context),path=resolve(context.path);
        if(!inside(root.path,path))throw fail('STORAGE_UNSAFE_PATH','执行观察超出已登记根');
        const identity=same(root.path,path)?root.identity:directoryInventory.metadataEntries.find(entry=>entry.kind==='directory'&&same(resolve(root.path,entry.path),path))?.identity;
        if(identity!==context.identity)throw fail(this.root(rootId).revision!==root.revision?'STORAGE_MEASUREMENT_CHANGED':'STORAGE_ROOT_CHANGED','执行目录身份已变化');
        const report=inventoryUsage(directoryInventory,[path],context.excludePaths.map(item=>resolve(path,item)));
        directorySamples.push({seq:row.seq,bytes:Math.max(0,report.bytes-context.baseline.bytes),files:Math.max(0,report.files-context.baseline.files),scope:JSON.parse(row.scope),allowance:context.allowance});
      }
    }
    if (!allowActive && this.db.prepare("SELECT 1 FROM operations WHERE root=? AND status='held' LIMIT 1").get(rootId)) throw fail('STORAGE_MEASUREMENT_BUSY', '存储根存在活动写入，保留当前账目');
    const reports = [];
    const requested=new Set(measurements.map(item=>Object.values(scopeKeys(item.scope)).at(-1)));
    for(const sample of directorySamples)for(const key of Object.values(scopeKeys(sample.scope)))requested.add(key);
    for (const key of requested) {
      const catalog=this.db.prepare('SELECT path FROM scope_paths WHERE root=? AND scope=?').all(rootId,key).map(row=>resolve(root.path,row.path)).sort((a,b)=>a.length-b.length);
      if(!catalog.length)throw fail('STORAGE_MEASUREMENT_INCOMPLETE','计量范围缺少目录登记');
      if(directoryInventory){
        for(const path of catalog)if(!same(path,root.path)&&!directoryInventory.metadataEntries.some(entry=>entry.kind==='directory'&&same(resolve(root.path,entry.path),path)))throw fail('STORAGE_MEASUREMENT_INCOMPLETE','计量目录已变化');
        reports.push({key,...inventoryUsage(directoryInventory,catalog),measuredAt:directoryInventory.completedAt});continue;
      }
      const paths=[];for(const path of catalog)if(!paths.some(parent=>inside(parent,path)))paths.push(path);
      const seen=new Set(),deadline=performance.now()+30000;let bytes=0,files=0,entries=0,measuredAt=new Date().toISOString();
      for(const path of paths){
        if(entries>=200000)throw fail('STORAGE_MEASUREMENT_INCOMPLETE','用量扫描超过范围条目上限');
        const remaining=Math.floor(deadline-performance.now());
        if(remaining<1)throw fail('STORAGE_MEASUREMENT_INCOMPLETE','用量扫描超过范围时间上限');
        const report=await inspectStorage(path,{kind:'development',countLinks:true,collectMetadata:paths.length>1,maxEntries:200000-entries,timeoutMs:remaining});
        if(report.status!=='complete'){
          const changed=!report.stopReason&&(this.root(rootId).revision!==root.revision||
            report.status==='partial'&&report.skipped.every(item=>['directory-changed-during-scan','directory-changed'].includes(item.reason))&&report.errors.every(item=>item.code==='ENOENT'));
          throw fail(changed?'STORAGE_MEASUREMENT_CHANGED':'STORAGE_MEASUREMENT_INCOMPLETE','用量扫描尚未完整',{status:report.status});
        }
        files=sum([files,report.files]);entries+=report.entries;measuredAt=report.completedAt;
        if(paths.length===1)bytes=report.uniqueFileBytes;
        else for(const entry of report.metadataEntries)if(entry.kind==='file'){
          const identity=entry.identity.endsWith(':0')?join(path,entry.path):entry.identity;
          if(!seen.has(identity)){seen.add(identity);bytes=sum([bytes,entry.bytes]);}
        }
      }
      reports.push({key,bytes,files,measuredAt});
    }
    return this.transaction(() => {
      if (this.root(rootId).revision !== root.revision || !allowActive && this.db.prepare("SELECT 1 FROM operations WHERE root=? AND status='held' LIMIT 1").get(rootId)) throw fail('STORAGE_MEASUREMENT_CHANGED', '扫描期间账目已变化，请重新测量');
      let overrunSamples = 0;
      for(const sample of directorySamples){
        const previous=this.db.prepare('SELECT bytes,files FROM operations WHERE seq=?').get(sample.seq);
        if(sample.bytes>previous.bytes||sample.files>previous.files)overrunSamples++;
        this.db.prepare('UPDATE operations SET observed_bytes=?,observed_files=? WHERE seq=?').run(sample.bytes,sample.files,sample.seq);
      }
      const firstHeld = this.db.prepare("SELECT MIN(seq) AS seq FROM operations WHERE root=? AND status='held'").get(rootId).seq;
      // The scan covers the observations present at its starting revision. Record those
      // per operation/scope, then count only later observed or committed growth.
      const baseline = firstHeld === null ? Number(this.db.prepare('SELECT COALESCE(MAX(seq),0) AS seq FROM operations WHERE root=?').get(rootId).seq) : Number(firstHeld) - 1;
      const missing=reports.filter(report=>!this.db.prepare('SELECT 1 FROM usage WHERE root=? AND scope=?').get(rootId,report.key)).length;
      if(this.db.prepare('SELECT COUNT(*) AS n FROM usage').get().n+missing>storageHistoryLimits.usageScopes)throw fail('STORAGE_SCOPE_LIMIT','存储用量范围登记达到上限');
      const allOperations = this.db.prepare('SELECT * FROM operations WHERE root=?').all(rootId);
      const operations = allOperations.filter(row=>row.seq>baseline);
      for (const report of reports) {
        const scoped = allOperations.filter(row=>Object.values(scopeKeys(JSON.parse(row.scope))).includes(report.key));
        const snapshot = this.db.prepare('SELECT * FROM usage WHERE root=? AND scope=?').get(rootId,report.key);
        const prior = new Map(this.db.prepare('SELECT * FROM usage_observations WHERE root=? AND scope=?').all(rootId,report.key).map(row=>[row.operation,row]));
        // A live writer may truncate after observing and grow again before its next sample.
        // Keep the known charge until the writer reports that shrink, even if this scan sees less.
        const projected = unit => Math.max(0,sum([snapshot?.[unit]||0,...scoped.map(row=>storageUnmeasuredGrowth(row,snapshot,prior.get(row.seq),unit))]));
        const active = snapshot?.paths_complete===0 || scoped.some(row=>row.status==='held'&&(!directoryToken||!storageDirectoryObservation(row)));
        const bytes = active ? Math.max(report.bytes,projected('bytes')) : report.bytes;
        const files = active ? Math.max(report.files,projected('files')) : report.files;
        this.db.prepare('INSERT INTO usage(root,scope,bytes,files,measured_at,baseline,paths_complete) VALUES(?,?,?,?,?,?,?) ON CONFLICT(root,scope) DO UPDATE SET bytes=excluded.bytes,files=excluded.files,measured_at=excluded.measured_at,baseline=excluded.baseline,paths_complete=excluded.paths_complete').run(rootId, report.key, bytes, files, report.measuredAt, baseline,snapshot?.paths_complete===0?0:1);
        this.db.prepare('DELETE FROM usage_observations WHERE root=? AND scope=?').run(rootId, report.key);
        for (const row of operations) {
          if (!Object.values(scopeKeys(JSON.parse(row.scope))).includes(report.key)) continue;
          const bytes = row.status === 'held' ? row.observed_bytes : row.actual_bytes, files = row.status === 'held' ? row.observed_files : row.actual_files;
          if (bytes || files) this.db.prepare('INSERT INTO usage_observations(root,scope,operation,bytes,files) VALUES(?,?,?,?,?)').run(rootId, report.key, row.seq, bytes, files);
        }
      }
      for(const sample of directorySamples){
        // Materialized bytes and the next available window become visible together.
        // A timer in another host never sees an intermediate, unextended sample.
        const row=this.db.prepare('SELECT * FROM operations WHERE seq=?').get(sample.seq),{bytes,files,policy}=sample.allowance;
        const extra=this.window(root,sample.scope,Math.max(0,sample.bytes+bytes-row.bytes),Math.max(0,sample.files+files-row.files),policy,directoryVolume);
        this.db.prepare('UPDATE operations SET bytes=?,files=? WHERE seq=?').run(Math.min(sum([row.bytes,extra.bytes]),sample.bytes+bytes),Math.min(sum([row.files,extra.files]),sample.files+files),row.seq);
      }
      if(directoryToken)this.db.prepare('UPDATE roots SET revision=revision+1 WHERE id=?').run(rootId);
      const elapsed = Math.max(0, Math.round(performance.now() - measurementStarted));
      this.recordMetrics(rootId, { measurements: 1, measurementMs: elapsed, overrunSamples }, { measurementMaxMs: elapsed,
        measuredBytesPeak: reports.reduce((peak, report) => Math.max(peak, report.bytes), 0) });
      return reports;
    });
  }
  /** Trusted host mapping. Multiple devices/aliases add paths rather than replacing a scope's last measurement. */
  async registerScopePaths(rootId,measurements) {
    const root=this.root(rootId),entries=[];
    if(!Array.isArray(measurements)||measurements.length>64)throw fail('STORAGE_INVALID_SCOPE','计量路径清单无效');
    for(const item of measurements){
      this.validateScope(item.scope);
      const path=resolve(root.path,item.relativePath);
      if(!inside(root.path,path))throw fail('STORAGE_UNSAFE_PATH','用量目录超出已登记根');
      await safeStorageDirectory(path);
      const key=Object.values(scopeKeys(item.scope)).at(-1),exclusive=item.exclusive===true;
      if(exclusive&&(!item.scope.ownerId||item.scope.workspaceId||item.scope.taskId))throw fail('STORAGE_INVALID_SCOPE','独占目录需要账号范围');
      entries.push({key,path:relative(root.path,path).replaceAll('\\','/'),exclusive});
    }
    this.transaction(()=>{
      this.root(rootId);
      const existing=this.db.prepare('SELECT * FROM scope_paths WHERE root=?').all(rootId);let changed=false;
      for(const item of entries){
        if(item.exclusive&&existing.some(previous=>previous.exclusive&&previous.scope!==item.key&&(inside(resolve(root.path,previous.path),resolve(root.path,item.path))||inside(resolve(root.path,item.path),resolve(root.path,previous.path)))))throw fail('STORAGE_SCOPE_CONFLICT','执行器目录已绑定其他账号');
        const prior=existing.find(row=>row.scope===item.key&&same(row.path,item.path));
        if(prior){if(item.exclusive&&!prior.exclusive){this.db.prepare('UPDATE scope_paths SET exclusive=1 WHERE root=? AND scope=? AND path=?').run(rootId,item.key,prior.path);prior.exclusive=1;}continue;}
        if(this.db.prepare('SELECT COUNT(*) AS n FROM scope_paths').get().n>=50000||existing.filter(row=>row.scope===item.key).length>=1024)throw fail('STORAGE_SCOPE_LIMIT','存储计量路径登记达到上限');
        this.db.prepare('INSERT INTO scope_paths(root,scope,path,exclusive) VALUES(?,?,?,?)').run(rootId,item.key,item.path,Number(item.exclusive));
        this.db.prepare("UPDATE usage SET measured_at='' WHERE root=? AND scope=?").run(rootId,item.key);
        existing.push({scope:item.key,path:item.path,exclusive:Number(item.exclusive)});changed=true;
      }
      if(changed)this.db.prepare('UPDATE roots SET revision=revision+1 WHERE id=?').run(rootId);
    });
  }
  validateScope(scope) {
    if (!scope || typeof scope !== 'object' || Array.isArray(scope) || Object.keys(scope).some(key => !['ownerId', 'workspaceId', 'taskId'].includes(key)) || Object.values(scope).some(value => !id(value)) || (scope.workspaceId || scope.taskId) && !scope.ownerId) throw fail('STORAGE_INVALID_SCOPE', '存储归属无效');
  }
  usage(root, scope) {
    const rows = this.db.prepare('SELECT operations.*,roots.instance FROM operations JOIN roots ON roots.id=operations.root WHERE roots.instance=?').all(root.instance);
    const snapshots = this.db.prepare('SELECT usage.* FROM usage JOIN roots ON roots.id=usage.root WHERE roots.instance=?').all(root.instance);
    const observations = new Map(this.db.prepare('SELECT u.* FROM usage_observations u JOIN roots ON roots.id=u.root WHERE roots.instance=?').all(root.instance).map(row => [JSON.stringify([row.operation,row.scope]),row]));
    const instanceRoots = this.db.prepare('SELECT id FROM roots WHERE instance=?').all(root.instance);
    return Object.fromEntries(Object.entries(scopeKeys(scope)).map(([name, key]) => {
      const selected = snapshots.filter(row => row.scope === key), contributions = [];
      let heldBytes = 0, heldFiles = 0;
      for (const row of rows) {
        if (scopeKeys(JSON.parse(row.scope))[name] !== key) continue;
        const observation = observations.get(JSON.stringify([row.seq,key]));
        const snapshot = selected.find(snapshot => snapshot.root === row.root);
        if (row.status === 'held') {
          heldBytes = sum([heldBytes, Math.max(0, row.bytes - row.observed_bytes)]); heldFiles = sum([heldFiles, Math.max(0, row.files - row.observed_files)]);
        }
        contributions.push({ actual_bytes: storageUnmeasuredGrowth(row,snapshot,observation,'bytes'), actual_files: storageUnmeasuredGrowth(row,snapshot,observation,'files') });
      }
      if(name==='instance')for(const move of this.copyReservations().filter(move=>move.instance===root.instance)){heldBytes=sum([heldBytes,move.bytes]);heldFiles=sum([heldFiles,move.files]);}
      const complete = (name === 'instance' ? instanceRoots.every(item => selected.some(row => row.root === item.id)) : selected.some(row => row.root === root.id)) && selected.every(row=>Number.isFinite(Date.parse(row.measured_at)));
      return [name, { status: complete ? 'complete' : 'missing',
        measuredAt: selected.length ? selected.map(row => row.measured_at).sort()[0] : null,
        bytes: Math.max(0,sum([...selected.map(row => row.bytes), ...contributions.map(row => row.actual_bytes)])),
        files: Math.max(0,sum([...selected.map(row => row.files), ...contributions.map(row => row.actual_files)])), reservedBytes: heldBytes, reservedFiles: heldFiles }];
    }));
  }
  copyReservations() {
    return this.db.prepare("SELECT roots.instance,json_extract(context,'$.device') AS device,json_extract(context,'$.bytes') AS bytes,json_extract(context,'$.files') AS files,json_extract(context,'$.copiedBytes') AS copiedBytes FROM storage_root_moves JOIN roots ON roots.id=storage_root_moves.root WHERE phase='pending' AND json_extract(context,'$.mode')='copy'").all();
  }
  async reserve(rootId, { operationId, scope = {}, bytes, files = 0, policy, capabilities = {}, writer = 'host', external, window = false }) {
    this.emergency.assertReady();
    this.validateScope(scope);
    if (!id(operationId) || !amount(bytes) || !amount(files) || !['host', 'external'].includes(writer)) throw fail('STORAGE_INVALID_REQUEST', '存储预留参数无效');
    assertStorageRequirements(policy, capabilities);
    const root = this.root(rootId), volume = await this.volume(root), key = JSON.stringify([root.instance, operationId]);
    const context = external === undefined ? null : JSON.stringify(external);
    if (context && (writer !== 'external' || !id(external.key) || !id(external.name) || Buffer.byteLength(context) > 8192)) throw fail('STORAGE_INVALID_REQUEST', '外部执行身份无效');
    pruneStorageHistory(this,{rootId,maxResources:0,maxLeases:0});
    return this.transaction(() => {
      this.root(rootId);
      const existing = this.db.prepare('SELECT * FROM operations WHERE id=?').get(key);
      if (existing) {
        if (existing.root !== rootId || existing.scope !== scopeJson(scope) || existing.writer !== writer || existing.external_context !== context || !window && (bytes > existing.bytes || files > existing.files)) throw fail('STORAGE_OPERATION_CONFLICT', '操作身份已用于其他资源或额度');
        if (existing.status === 'held' && (existing.process !== processIdentity || existing.host !== host || existing.pid !== process.pid)) throw fail('STORAGE_OPERATION_BUSY', '操作已有活动写入者');
        return this.receipt(existing, true);
      }
      if (context && this.db.prepare("SELECT 1 FROM operations WHERE root=? AND status='held' AND json_extract(external_context,'$.key')=?").get(rootId, external.key)) throw fail('STORAGE_OPERATION_BUSY', '执行范围已有持续写入者');
      if (window) ({ bytes, files } = this.window(root, scope, bytes, files, policy, volume));
      const decision = this.admit(root, scope, bytes, files, policy, volume);
      if (decision) return { rejection: decision };
      if (this.db.prepare("SELECT COUNT(*) AS total FROM operations WHERE status='held'").get().total >= 4096) throw fail('STORAGE_RESERVATION_LIMIT', '活动存储预留达到上限');
      if (this.db.prepare('SELECT COUNT(*) AS n FROM operations').get().n>=storageHistoryLimits.maxOperations) throw fail('STORAGE_HISTORY_CAPACITY','存储预留回执达到保留容量，请等待过期记录轮转后重试');
      const token = randomUUID();
      this.db.prepare("INSERT INTO operations(id,root,scope,token,status,pid,host,process,writer,bytes,files,heartbeat) VALUES(?,?,?,?,'held',?,?,?,?,?,?,?)").run(key, rootId, scopeJson(scope), token, process.pid, host, processIdentity, writer, bytes, files, Date.now());
      if (context) this.db.prepare('UPDATE operations SET external_context=? WHERE id=?').run(context,key);
      this.db.prepare('UPDATE roots SET revision=revision+1 WHERE id=?').run(rootId);
      return this.receipt(this.db.prepare('SELECT * FROM operations WHERE id=?').get(key), false);
    });
  }
  // Clamp a rolling allowance to currently available capacity in the same admission transaction.
  window(root, scope, bytes, files, policy, volume) {
    const usage = this.usage(root, scope);
    for (const [name, value] of Object.entries(usage)) {
      if (policy.limits[name+'MiB'] !== null) bytes = Math.min(bytes,Math.max(0,policy.limits[name+'MiB']*1048576-value.bytes-value.reservedBytes));
      if (policy.limits[name+'Files'] !== null) files = Math.min(files,Math.max(0,policy.limits[name+'Files']-value.files-value.reservedFiles));
    }
    const roots = this.db.prepare('SELECT policy FROM roots WHERE device=?').all(root.device);
    const reserve = Math.max(policy.volume.reserveMiB,...roots.map(row=>JSON.parse(row.policy).reserveMiB))*1048576;
    const held = sum([this.db.prepare("SELECT COALESCE(SUM(MAX(0,o.bytes-o.observed_bytes)),0) AS n FROM operations o JOIN roots r ON r.id=o.root WHERE r.device=? AND o.status='held'").get(root.device).n,...this.copyReservations().filter(move=>move.device===root.device).map(move=>Math.max(0,move.bytes-move.copiedBytes))]);
    bytes = Math.min(bytes, Math.max(0,volume.availableBytes-reserve-held));
    return {bytes,files};
  }
  /** A trusted executor claims only its durable generation; a live previous host keeps ownership. */
  claimExternal(rootId, operationId, external) {
    return this.transaction(()=>{
      const root=this.root(rootId), row=this.db.prepare('SELECT * FROM operations WHERE id=?').get(JSON.stringify([root.instance,operationId]));
      if (!row || row.root!==rootId || row.writer!=='external' || row.external_context!==JSON.stringify(external)) throw fail('STORAGE_OPERATION_CONFLICT','执行代次与预留不匹配');
      if(row.status!=='held')throw fail('STORAGE_OPERATION_CLOSED','执行预留已经结算');
      if(row.host!==host)throw fail('STORAGE_OPERATION_BUSY','执行预留属于其他主机');
      if(row.pid!==0){
        try { process.kill(row.pid,0); throw fail('STORAGE_OPERATION_BUSY','原宿主仍在运行'); }
        catch(error){ if(error.code!=='ESRCH')throw error; }
      }
      this.db.prepare('UPDATE operations SET token=?,pid=?,process=?,heartbeat=? WHERE seq=?').run(randomUUID(),process.pid,processIdentity,Date.now(),row.seq);
      this.db.prepare('UPDATE roots SET revision=revision+1 WHERE id=?').run(rootId);
      return this.receipt(this.db.prepare('SELECT * FROM operations WHERE seq=?').get(row.seq),true);
    });
  }
  detachExternal(token) {
    this.transaction(()=>{
      const row=this.owned(token);
      if(row.status!=='held'||!row.external_context)throw fail('STORAGE_OPERATION_CONFLICT','仅持续执行预留可交接');
      this.db.prepare('UPDATE operations SET token=?,pid=0,process=?,heartbeat=? WHERE seq=?').run(randomUUID(),'',Date.now(),row.seq);
      this.db.prepare('UPDATE roots SET revision=revision+1 WHERE id=?').run(row.root);
    });
  }
  assess(root, scope, bytes, files, policy, volume, { usage = this.usage(root, scope) } = {}) {
    const roots = this.db.prepare('SELECT * FROM roots WHERE device=?').all(root.device);
    const thresholds = { ...policy.volume };
    for (const row of roots) for (const [key, value] of Object.entries(JSON.parse(row.policy))) thresholds[key] = Math.max(thresholds[key], value);
    const held = this.db.prepare("SELECT MAX(0,operations.bytes-operations.observed_bytes) AS bytes FROM operations JOIN roots ON roots.id=operations.root WHERE roots.device=? AND operations.status='held'").all(root.device);
    held.push(...this.copyReservations().filter(move=>move.device===root.device).map(move=>({bytes:Math.max(0,move.bytes-move.copiedBytes)})));
    return assessStoragePressure({ ...policy, volume: thresholds }, { volume, reservedBytes: sum(held.map(row => row.bytes)),
      previousState: this.db.prepare('SELECT state FROM volumes WHERE device=?').get(root.device)?.state || 'normal',
      scopes: usage, requestBytes: bytes, requestFiles: files });
  }
  admit(root, scope, bytes, files, policy, volume, { record = true } = {}) {
    const assessment = this.assess(root, scope, bytes, files, policy, volume);
    // Store observed pressure only; an oversized proposal must not pin the volume in recovery.
    if(record) {
      this.db.prepare('INSERT INTO volumes(device,state) VALUES(?,?) ON CONFLICT(device) DO UPDATE SET state=excluded.state').run(root.device, assessment.observedVolumeState);
      this.recordMetrics(root.id, { admissionChecks: 1, budgetRefusals: Number(assessment.admission === 'refuse') },
        { reservedBytesPeak: assessment.volume.reservedBytes + (assessment.admission === 'eligible' ? bytes : 0) });
    }
    return assessment.admission === 'refuse' ? { code: 'STORAGE_BUDGET_EXCEEDED', reasons: assessment.reasons,
      volume: assessment.volume.state, pressure: publicStoragePressure(assessment) } : null;
  }
  receipt(row, reused) { return { id: row.id, token: row.status === 'held' ? row.token : null, status: row.status, bytes: row.bytes, files: row.files, actualBytes: row.actual_bytes, actualFiles: row.actual_files, reused }; }
  owned(token) {
    const row = this.db.prepare('SELECT * FROM operations WHERE token=?').get(token);
    if (!row || row.process !== processIdentity || row.host !== host || row.pid !== process.pid) throw fail('STORAGE_LEASE_LOST', '存储操作租约已变化');
    return row;
  }
  async extend(token, { bytes, files = 0, policy, window = false }) {
    this.emergency.assertReady();
    if (!amount(bytes) || !amount(files)) throw fail('STORAGE_INVALID_REQUEST', '追加额度无效');
    const first = this.owned(token), root = this.root(first.root), volume = await this.volume(root);
    return this.transaction(() => {
      const row = this.owned(token);
      if (row.status !== 'held') throw fail('STORAGE_OPERATION_CLOSED', '存储操作已结算');
      if (window) ({bytes,files} = this.window(root,JSON.parse(row.scope),bytes,files,policy,volume));
      const totalBytes = sum([row.bytes, bytes]), totalFiles = sum([row.files, files]);
      const rejection = this.admit(root, JSON.parse(row.scope), bytes, files, policy, volume);
      if (rejection) return { rejection };
      this.db.prepare('UPDATE operations SET bytes=?,files=?,heartbeat=? WHERE token=?').run(totalBytes, totalFiles, Date.now(), token);
      this.db.prepare('UPDATE roots SET revision=revision+1 WHERE id=?').run(row.root);
      return this.receipt(this.owned(token), false);
    });
  }
  heartbeat(token) { const row = this.owned(token); if (row.status !== 'held') throw fail('STORAGE_OPERATION_CLOSED', '存储操作已结算'); this.db.prepare('UPDATE operations SET heartbeat=? WHERE token=?').run(Date.now(), token); }
  /** Trusted writer reports retained growth from its original baseline after filesystem measurement. */
  observe(token, { actualBytes, actualFiles }) {
    if (!amount(actualBytes) || !amount(actualFiles)) throw fail('STORAGE_INVALID_REQUEST','持续写入观测值无效');
    return this.transaction(() => {
      const row = this.owned(token); if (row.status !== 'held') throw fail('STORAGE_OPERATION_CLOSED','存储操作已结算');
      if(storageDirectoryObservation(row))throw fail('STORAGE_OPERATION_CONFLICT','目录观察通过完整扫描发布');
      this.db.prepare('UPDATE operations SET observed_bytes=?,observed_files=?,heartbeat=? WHERE token=?').run(actualBytes,actualFiles,Date.now(),token);
      this.db.prepare('UPDATE roots SET revision=revision+1 WHERE id=?').run(row.root);
      if(actualBytes > row.bytes || actualFiles > row.files)this.recordMetrics(row.root, { overrunSamples: 1 });
      return { observedBytes: actualBytes, observedFiles: actualFiles, remainingBytes: Math.max(0,row.bytes-actualBytes), remainingFiles: Math.max(0,row.files-actualFiles),
        exceeded: actualBytes > row.bytes || actualFiles > row.files };
    });
  }
  async check(token, policy) {
    const row = this.owned(token), root = this.root(row.root), volume = await this.volume(root);
    return this.transaction(() => {
      const current = this.owned(token);
      if (current.status !== 'held') throw fail('STORAGE_OPERATION_CLOSED', '存储操作已结算');
      const rejection = current.observed_bytes > current.bytes || current.observed_files > current.files
        ? { code:'STORAGE_WRITE_LIMIT',reasons:['reservation-growth-exceeded'] } : this.admit(root, JSON.parse(row.scope), 0, 0, policy, volume);
      this.heartbeat(token); return { rejection };
    });
  }
  settle(token, { actualBytes = 0, actualFiles = 0, outcome = 'completed' } = {}) {
    if (!amount(actualBytes) || !amount(actualFiles) || !['completed', 'failed', 'cancelled'].includes(outcome)) throw fail('STORAGE_INVALID_REQUEST', '结算参数无效');
    return this.transaction(() => {
      const row = this.owned(token);
      if (row.status !== 'held') {
        if (row.actual_bytes !== actualBytes || row.actual_files !== actualFiles || row.outcome !== outcome) throw fail('STORAGE_SETTLEMENT_CONFLICT', '重复结算内容冲突');
        return this.receipt(row, true);
      }
      const status = actualBytes > row.bytes || actualFiles > row.files ? 'overdrawn' : 'settled';
      this.db.prepare('UPDATE operations SET status=?,actual_bytes=?,actual_files=?,completed_at=?,outcome=? WHERE token=?').run(status, actualBytes, actualFiles, Date.now(), outcome, token);
      this.db.prepare('UPDATE roots SET revision=revision+1 WHERE id=?').run(row.root);
      return this.receipt(this.owned(token), false);
    });
  }
  /** Called by the owned generation's stop path after OS exit and cleanup.
   * The parent reservation stays held until its private attachments settle. */
  async settlePrivateAttachments(token) {
    const parent=this.owned(token),owner=parent.external_context&&JSON.parse(parent.external_context),context=owner?.context;
    if(owner?.kind!=='desktop-process'||!context?.privateRoot)return;
    if(parent.status!=='held')throw fail('STORAGE_OPERATION_CLOSED','私有进程预留已结算');
    const path=await safeStorageDirectory(context.privateRoot),stat=await lstat(path,{bigint:true});
    if(`${stat.dev}:${stat.ino}`!==context.privateIdentity||(await readdir(path)).length)throw fail('STORAGE_ROOT_CHANGED','私有进程目录清理待确认');
    return this.transaction(()=>{
      const current=this.owned(token);if(current.status!=='held')throw fail('STORAGE_OPERATION_CLOSED','私有进程预留已结算');
      const roots=new Set();let count=0;
      for(const row of this.db.prepare("SELECT o.* FROM operations o JOIN roots r ON r.id=o.root WHERE r.instance=? AND o.status='held' AND json_extract(o.external_context,'$.kind')='plugin-wire'").all(this.root(parent.root).instance)){
        const wire=JSON.parse(row.external_context);
        if(wire.name!==owner.name||wire.path!==path||wire.identity!==context.privateIdentity||row.scope!==parent.scope)continue;
        this.db.prepare("UPDATE operations SET status='settled',actual_bytes=0,actual_files=0,completed_at=?,outcome='failed' WHERE seq=?").run(Date.now(),row.seq);roots.add(row.root);count++;
      }
      for(const root of roots)this.db.prepare('UPDATE roots SET revision=revision+1 WHERE id=?').run(root);
      return count;
    });
  }
  /** Direct host writers are reclaimable only after proven process exit and a complete rescan. External trees retain their reservation. */
  async recover(rootId) {
    const root = this.root(rootId), rows = this.db.prepare("SELECT * FROM operations WHERE root=? AND status='held'").all(rootId);
    if (!rows.length) return { status: 'current', recovered: 0 };
    for (const row of rows) {
      if (row.host !== host || row.writer !== 'host') return { status: 'retained', reason: 'writer-status-required', recovered: 0 };
      try { process.kill(row.pid, 0); return { status: 'retained', reason: 'writer-alive', recovered: 0 }; }
      catch (error) { if (error.code !== 'ESRCH') return { status: 'retained', reason: 'writer-status-unknown', recovered: 0 }; }
    }
    await this.volume(root);
    const report = await inspectStorage(root.path, { kind: 'development', countLinks:true, timeoutMs: 30000 });
    if (report.status !== 'complete') throw fail('STORAGE_MEASUREMENT_INCOMPLETE', '崩溃恢复用量扫描尚未完整');
    return this.transaction(() => {
      if (this.root(rootId).revision !== root.revision) throw fail('STORAGE_MEASUREMENT_CHANGED', '恢复期间账目已变化');
      // Pre-catalog migrations may include directories not yet re-registered.
      // Keep their conservative charge through host recovery as well as normal scans.
      const legacy=this.db.prepare('SELECT * FROM usage WHERE root=? AND paths_complete=0 AND scope<>?').all(rootId,JSON.stringify(['instance']));
      const operations=this.db.prepare('SELECT * FROM operations WHERE root=?').all(rootId);
      for(const snapshot of legacy){
        const scoped=operations.filter(row=>Object.values(scopeKeys(JSON.parse(row.scope))).includes(snapshot.scope));
        const prior=new Map(this.db.prepare('SELECT * FROM usage_observations WHERE root=? AND scope=?').all(rootId,snapshot.scope).map(row=>[row.operation,row]));
        for(const unit of ['bytes','files'])snapshot[unit]=Math.max(report[unit==='bytes'?'uniqueFileBytes':'files'],0,sum([snapshot[unit],...scoped.map(row=>storageUnmeasuredGrowth(row,snapshot,prior.get(row.seq),unit))]));
      }
      for (const row of rows) this.db.prepare("UPDATE operations SET status='recovered',completed_at=?,outcome='crash-reconciled' WHERE seq=? AND status='held'").run(Date.now(), row.seq);
      const baseline = Number(this.db.prepare('SELECT COALESCE(MAX(seq),0) AS seq FROM operations WHERE root=?').get(rootId).seq);
      this.db.prepare('DELETE FROM usage WHERE root=?').run(rootId);
      this.db.prepare('INSERT INTO usage(root,scope,bytes,files,measured_at,baseline,paths_complete) VALUES(?,?,?,?,?,?,1)').run(rootId, JSON.stringify(['instance']), report.uniqueFileBytes, report.files, report.completedAt, baseline);
      for(const snapshot of legacy)this.db.prepare('INSERT INTO usage(root,scope,bytes,files,measured_at,baseline,paths_complete) VALUES(?,?,?,?,?,?,0)').run(rootId,snapshot.scope,snapshot.bytes,snapshot.files,report.completedAt,baseline);
      this.db.prepare('UPDATE roots SET revision=revision+1 WHERE id=?').run(rootId);
      this.recordMetrics(rootId, { recoveredReservations: rows.length }, { measuredBytesPeak: report.uniqueFileBytes });
      return { status: 'reconciled', recovered: rows.length, bytes: report.uniqueFileBytes, files: report.files };
    });
  }
  status(rootId) {
    const root = this.root(rootId), rows = this.db.prepare('SELECT status,bytes,files,observed_bytes,observed_files,actual_bytes,actual_files,heartbeat FROM operations WHERE root=?').all(rootId);
    return { root: root.path, device: root.device, instance: root.instance, activeOperations: rows.filter(row => row.status === 'held').length,
      reservedBytes: sum(rows.filter(row => row.status === 'held').map(row => Math.max(0,row.bytes-row.observed_bytes))), reservedFiles: sum(rows.filter(row => row.status === 'held').map(row => Math.max(0,row.files-row.observed_files))),
      observedBytes: sum(rows.filter(row=>row.status==='held').map(row=>row.observed_bytes)), observedFiles: sum(rows.filter(row=>row.status==='held').map(row=>row.observed_files)),
      unsettledExpired: rows.filter(row => row.status === 'held' && Date.now() - row.heartbeat > 120000).length,
      overdrawn: rows.filter(row => row.status === 'overdrawn').length, coordination: this.file, emergency: this.emergency.status() };
  }
}
