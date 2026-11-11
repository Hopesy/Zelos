import { lstat, realpath } from 'node:fs/promises';
import { resolve, relative, dirname, isAbsolute } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { threadId } from 'node:worker_threads';
import { inspectStorage, storageEntryFingerprint } from './storage-inventory.mjs';
import { safeStorageDirectory } from './storage-ledger.mjs';
import { resolveStorageRetention, evaluateStorageRetention } from './storage-retention.mjs';
import { assertStorageAreaRegistration } from './storage-maintenance-coordination.mjs';
import { pruneStorageHistory } from './storage-history.mjs';

const fail = (code, message) => Object.assign(Error(message), { code });
const hash = value => createHash('sha256').update(value).digest('hex');
const key = path => process.platform === 'win32' ? path.toLowerCase() : path;
const inside = (base, path) => { const rel = relative(base, path); return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..\\') && !rel.startsWith('../'); };
const text = value => typeof value === 'string' && value.length > 0 && value.length <= 1024 && !/[\x00-\x1f]/.test(value);
const metadata = (info, stable = false) => JSON.stringify([String(info.dev), String(info.ino), String(info.mode), String(info.nlink), String(info.size), String(info.mtimeNs), stable ? '' : String(info.ctimeNs)]);
const actorKey = ledger => JSON.stringify({ ...ledger.actor, thread: threadId });
const sameActor = (left, right) => { const a=JSON.parse(left),b=JSON.parse(right); return ['pid','host','process','thread'].every(key=>a[key]===b[key]); };
const scopeJson = scope => JSON.stringify(Object.fromEntries(Object.entries(scope).sort(([a],[b])=>a.localeCompare(b))));
const categories = new Set([...Object.keys(resolveStorageRetention().categories), ...resolveStorageRetention().durable]);

export async function inspectStorageResource(path, options = {}) {
  path = resolve(path);
  await safeStorageDirectory(dirname(path));
  const info = await lstat(path, { bigint: true });
  if (info.isSymbolicLink() || !info.isDirectory() && !info.isFile() || key(await realpath(path)) !== key(path)) throw fail('STORAGE_UNSAFE_RESOURCE', '资源路径含链接或特殊文件');
  const identity = `${info.dev}:${info.ino}`;
  if (info.isFile()) {
    const bytes = Number(info.size);
    if (!Number.isSafeInteger(bytes)) throw fail('STORAGE_UNSAFE_RESOURCE', '资源大小超过安全范围');
    return { identity, physicalKey: identity, bytes, files: 1, fingerprint: hash(metadata(info)), stableFingerprint: hash(metadata(info, true)), device: String(info.dev),
      ...(options.collectMetadata ? { metadataEntries: [{ path: '', kind: 'file', identity, fingerprint: storageEntryFingerprint(info, ''), bytes }] } : {}) };
  }
  const report = await inspectStorage(path, { kind: 'development', timeoutMs: 30000, ...options, ...(options.collectMetadata ? { maxEntries: 49999 } : {}) });
  if (report.status !== 'complete') throw fail('STORAGE_RESOURCE_INCOMPLETE', '资源用量扫描尚未完整');
  return { identity, physicalKey: identity, bytes: report.uniqueFileBytes, files: report.files,
    fingerprint: report.metadataFingerprint, stableFingerprint: report.renameStableFingerprint, device: String(info.dev),
    ...(options.collectMetadata ? { metadataEntries: [...report.metadataEntries, { path: '', kind: 'directory', identity, fingerprint: storageEntryFingerprint(info, ''), bytes: 0 }] } : {}) };
}

/** Uses the reservation coordinator's transaction boundary. Host callers supply authenticated ownership. */
export class StorageResources {
  constructor(ledger) { this.ledger = ledger; this.db = ledger.db; this.actor = actorKey(ledger); }
  resource(id) {
    const row = this.db.prepare('SELECT * FROM resources WHERE id=?').get(id);
    if (!row) throw fail('STORAGE_RESOURCE_MISSING', '资源尚未登记');
    return row;
  }
  path(row) {
    const root = this.ledger.root(row.root), path = resolve(root.path, row.path);
    if (!inside(root.path, path) || key(root.path) === key(path)) throw fail('STORAGE_UNSAFE_RESOURCE', '资源超出登记根');
    return path;
  }
  async registerArea(rootId, relativePath, allowedCategories) {
    if (!Array.isArray(allowedCategories) || !allowedCategories.length || allowedCategories.some(value => !categories.has(value))) throw fail('STORAGE_INVALID_CATEGORY', '受管区域类别无效');
    const root = this.ledger.root(rootId), path = resolve(root.path, relativePath);
    if (!inside(root.path, path) || inside(path, this.ledger.file)) throw fail('STORAGE_UNSAFE_RESOURCE', '受管资源区域包含协调账本或超出根目录');
    await this.ledger.volume(root); await safeStorageDirectory(path);
    const rel = relative(root.path, path).replaceAll('\\', '/');let id = hash(rootId + '\0' + key(rel));
    const value = JSON.stringify([...new Set(allowedCategories)].sort());
    this.ledger.transaction(() => {
      assertStorageAreaRegistration(this.ledger, rootId);
      id=this.db.prepare('SELECT id FROM resource_areas WHERE root=? AND path=?').get(rootId,rel)?.id||id;
      const existing = this.db.prepare('SELECT * FROM resource_areas WHERE id=?').get(id);
      if(!existing&&this.db.prepare('SELECT COUNT(*) AS n FROM resource_areas').get().n>=4096)throw fail('STORAGE_AREA_LIMIT','受管区域登记达到4096个上限');
      if (existing && existing.categories !== value) throw fail('STORAGE_AREA_CONFLICT', '受管区域类别变更需要显式迁移');
      this.db.prepare('INSERT INTO resource_areas(id,root,path,categories) VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING').run(id, rootId, rel, value);
    });
    return id;
  }
  async register(areaId, relativePath, { category, family = 'unclassified', version = 'unversioned', scope = {}, taskState = null, pinned = false, offline = false, lastUsedAt = Date.now(), mutationToken }) {
    pruneStorageHistory(this.ledger,{maxOperations:0,maxLeases:0});
    this.ledger.validateScope(scope);
    if (!categories.has(category) || !text(family) || !text(version) || typeof pinned !== 'boolean' || typeof offline !== 'boolean' || !Number.isSafeInteger(lastUsedAt) || lastUsedAt < 0 || taskState !== null && !['pending','running','paused','completed','failed','cancelled'].includes(taskState)) throw fail('STORAGE_INVALID_RESOURCE', '资源登记字段无效');
    const area = this.db.prepare('SELECT * FROM resource_areas WHERE id=?').get(areaId);
    if (!area || !JSON.parse(area.categories).includes(category)) throw fail('STORAGE_INVALID_CATEGORY', '资源类别与受管区域不匹配');
    const root = this.ledger.root(area.root), base = resolve(root.path, area.path), path = resolve(base, relativePath);
    if (!inside(base, path) || key(base) === key(path) || inside(path, this.ledger.file) || relative(root.path, path).split(/[\\/]/).includes('.storage-trash')) throw fail('STORAGE_UNSAFE_RESOURCE', '资源范围无效');
    await this.ledger.volume(root);
    const info = await inspectStorageResource(path);
    if (info.device !== root.device) throw fail('STORAGE_UNSAFE_RESOURCE', '资源位于另一挂载卷');
    const rel = relative(root.path, path).replaceAll('\\', '/'), pathKey = key(rel);
    let id = hash(root.id + '\0' + pathKey + '\0' + info.identity + '\0' + version);
    return this.ledger.transaction(() => {
      this.assertPathAvailable(root.id, rel, mutationToken ? [mutationToken] : []);
      for (const other of this.db.prepare("SELECT * FROM resources WHERE root=? AND state NOT IN ('deleted','superseded') AND gc_stage<>'quarantined'").all(root.id)) {
        const otherPath = this.path(other);
        if (key(otherPath) === key(path)) {
          if (other.state !== 'ready') throw fail('STORAGE_RESOURCE_BUSY', '资源尚在回收或等待核验');
        } else if (inside(path, otherPath) || inside(otherPath, path)) throw fail('STORAGE_RESOURCE_OVERLAP', '资源登记路径存在包含关系');
      }
      const previous = this.db.prepare("SELECT * FROM resources WHERE root=? AND path_key=? AND state IN ('ready','claiming')").get(root.id, pathKey);
      if (previous) {
        if (previous.state !== 'ready') throw fail('STORAGE_RESOURCE_BUSY', '资源正在回收');
        if (previous.category !== category || previous.family !== family || previous.scope !== scopeJson(scope)) throw fail('STORAGE_RESOURCE_CONFLICT', '资源归属或类别已登记');
        if (previous.identity !== info.identity || previous.fingerprint !== info.fingerprint || previous.version !== version) {
          const repairing = mutationToken && this.ownedMutation(mutationToken).root === root.id && this.ownedMutation(mutationToken).path === pathKey && previous.version === version && ['download','capability'].includes(category);
          if (this.leases(previous.id) || this.references(previous.id) && !repairing) throw fail('STORAGE_RESOURCE_REFERENCED', '活动资源的身份发生变化');
          if (repairing) id = previous.id;
          else this.db.prepare("UPDATE resources SET state='superseded',closed_at=? WHERE id=?").run(Date.now(),previous.id);
        } else {
          this.db.prepare('UPDATE resources SET last_used=?,pinned=?,offline=?,task_state=? WHERE id=?').run(lastUsedAt, Number(pinned || previous.pinned), Number(offline || previous.offline), taskState, previous.id);
          return this.resource(previous.id);
        }
      }
      if (this.db.prepare("SELECT COUNT(*) AS count FROM resources WHERE state NOT IN ('deleted','superseded')").get().count >= 20000) throw fail('STORAGE_RESOURCE_LIMIT', '资源登记数量达到上限');
      this.db.prepare(`INSERT INTO resources(id,root,area,path,path_key,identity,physical_key,fingerprint,stable_fingerprint,category,family,version,scope,task_state,state,bytes,files,registered_at,last_used,pinned,offline)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,'ready',?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET state='ready',closed_at=NULL,identity=excluded.identity,physical_key=excluded.physical_key,fingerprint=excluded.fingerprint,stable_fingerprint=excluded.stable_fingerprint,bytes=excluded.bytes,files=excluded.files,last_used=excluded.last_used,pinned=MAX(resources.pinned,excluded.pinned),offline=MAX(resources.offline,excluded.offline),task_state=excluded.task_state,generation=resources.generation+1,gc_stage='',trash=NULL,claim=NULL,claim_actor=NULL,attempts=0,retry_at=0,last_error=NULL`).run(
        id,root.id,areaId,rel,pathKey,info.identity,info.physicalKey,info.fingerprint,info.stableFingerprint,category,family,version,scopeJson(scope),taskState,info.bytes,info.files,Date.now(),lastUsedAt,Number(pinned),Number(offline));
      return this.resource(id);
    });
  }
  references(id) {
    return Number(this.db.prepare('SELECT COUNT(*) AS count FROM resource_refs WHERE resource=?').get(id).count) +
      Number(this.db.prepare("SELECT COUNT(*) AS count FROM resource_edges JOIN resources ON resources.id=resource_edges.parent WHERE child=? AND resources.state NOT IN ('deleted','superseded')").get(id).count);
  }
  leases(id) { return Number(this.db.prepare("SELECT COUNT(*) AS count FROM resource_leases WHERE resource=? AND state='active'").get(id).count); }
  setReference(resourceId, consumer, present = true) {
    if (!text(consumer) || typeof present !== 'boolean') throw fail('STORAGE_INVALID_REFERENCE', '资源引用标识无效');
    return this.ledger.transaction(() => {
      const resource = this.resource(resourceId);
      if (present && resource.state !== 'ready') throw fail('STORAGE_RESOURCE_BUSY', '资源正在回收或需要重新准备');
      if (present) this.db.prepare('INSERT INTO resource_refs(resource,consumer) VALUES(?,?) ON CONFLICT DO NOTHING').run(resourceId, consumer);
      else this.db.prepare('DELETE FROM resource_refs WHERE resource=? AND consumer=?').run(resourceId, consumer);
      return this.references(resourceId);
    });
  }
  setProtection(resourceId, { pinned, offline } = {}) {
    if (pinned !== undefined && typeof pinned !== 'boolean' || offline !== undefined && typeof offline !== 'boolean') throw fail('STORAGE_INVALID_RESOURCE', '资源保留设置无效');
    this.ledger.transaction(() => {
      const row=this.resource(resourceId);
      if(row.state!=='ready')throw fail('STORAGE_RESOURCE_BUSY','资源回收尚待完成');
      this.db.prepare('UPDATE resources SET pinned=?,offline=? WHERE id=?').run(pinned===undefined?row.pinned:Number(pinned),offline===undefined?row.offline:Number(offline),resourceId);
    });
  }
  closure(ids) {
    const all = new Set(ids), queue = [...ids];
    while (queue.length) {
      const parent = queue.pop();
      for (const { child } of this.db.prepare('SELECT child FROM resource_edges WHERE parent=?').all(parent)) if (!all.has(child)) { all.add(child); queue.push(child); }
      if (all.size > 4096) throw fail('STORAGE_DEPENDENCY_LIMIT', '资源依赖数量超过上限');
    }
    return [...all];
  }
  setDependencies(parent, children) {
    if (!Array.isArray(children) || children.length > 4096 || children.some(child => !text(child))) throw fail('STORAGE_INVALID_REFERENCE', '资源依赖无效');
    this.ledger.transaction(() => {
      if (this.resource(parent).state !== 'ready' || children.some(child => this.resource(child).state !== 'ready')) throw fail('STORAGE_RESOURCE_BUSY', '依赖资源正在回收');
      if (this.closure(children).includes(parent)) throw fail('STORAGE_DEPENDENCY_CYCLE', '资源依赖存在循环');
      this.db.prepare('DELETE FROM resource_edges WHERE parent=?').run(parent);
      for (const child of new Set(children)) this.db.prepare('INSERT INTO resource_edges(parent,child) VALUES(?,?)').run(parent, child);
    });
  }
  async acquire(ids, consumer, { ttlMs = 120000, now = Date.now(), writer = 'external', mutationTokens = [], generation } = {}) {
    pruneStorageHistory(this.ledger,{maxOperations:0,maxResources:0,maxLeases:8192});
    if (!Array.isArray(ids) || !ids.length || ids.length > 4096 || !text(consumer) || !Number.isSafeInteger(ttlMs) || ttlMs < 1000 || ttlMs > 86400000 || !Number.isSafeInteger(now) || !['host','external'].includes(writer)) throw fail('STORAGE_INVALID_LEASE', '资源租约参数无效');
    if(generation!==undefined&&(writer!=='external'||!/^Local\\Zelos-[a-f0-9-]{36}$/.test(generation)||consumer!=='process:'+generation))throw fail('STORAGE_INVALID_LEASE','资源进程代次无效');
    const actor=JSON.stringify({...JSON.parse(this.actor),writer,...generation?{generation}:{}});
    const rows = this.closure(ids).map(id => this.resource(id));
    for(const rootId of new Set(rows.map(row=>row.root)))await this.ledger.volume(this.ledger.root(rootId));
    for (const row of rows) {
      if (row.state !== 'ready') throw fail('STORAGE_RESOURCE_BUSY', '资源正在回收或需要重新准备');
      const path=this.path(row);await safeStorageDirectory(dirname(path));
      const info = await lstat(path,{bigint:true});
      if (info.isSymbolicLink() || `${info.dev}:${info.ino}` !== row.identity || !info.isDirectory() && !info.isFile() || info.isFile() && hash(metadata(info))!==row.fingerprint) throw fail('STORAGE_RESOURCE_CHANGED', '资源文件已变化，请重新核验');
    }
    return this.ledger.transaction(() => {
      const currentIds = this.closure(ids);
      if (currentIds.length !== rows.length || currentIds.some(id => !rows.some(row => row.id === id))) throw fail('STORAGE_RESOURCE_CHANGED', '资源依赖在租用期间发生变化');
      if (this.db.prepare("SELECT COUNT(*) AS count FROM resource_leases WHERE state='active'").get().count + rows.length > 8192) throw fail('STORAGE_LEASE_LIMIT', '资源活动租约达到上限');
      return rows.map(row => {
        const current = this.resource(row.id);
        this.assertPathAvailable(current.root, current.path, mutationTokens);
        if (current.state !== 'ready' || current.generation !== row.generation || current.fingerprint !== row.fingerprint) throw fail('STORAGE_RESOURCE_BUSY', '资源状态已变化');
        let lease = this.db.prepare('SELECT * FROM resource_leases WHERE resource=? AND consumer=? AND actor=?').get(row.id,consumer,actor);
        if (lease && (lease.state !== 'active' || lease.expires < now)) {
          this.db.prepare('DELETE FROM resource_leases WHERE token=?').run(lease.token); lease = null;
        }
        const token = lease?.token || randomUUID();
        this.db.prepare("INSERT INTO resource_leases(token,resource,consumer,actor,state,expires,heartbeat) VALUES(?,?,?,?,'active',?,?) ON CONFLICT(resource,consumer,actor) DO UPDATE SET expires=excluded.expires,heartbeat=excluded.heartbeat").run(token,row.id,consumer,actor,now+ttlMs,now);
        this.db.prepare('UPDATE resources SET last_used=? WHERE id=?').run(now,row.id);
        return { token, resourceId: row.id, generation: row.generation, expiresAt: now+ttlMs };
      });
    });
  }
  renew(tokens, { ttlMs = 120000, now = Date.now() } = {}) {
    if (!Array.isArray(tokens) || tokens.length > 4096 || !Number.isSafeInteger(ttlMs) || ttlMs < 1000 || ttlMs > 86400000 || !Number.isSafeInteger(now)) throw fail('STORAGE_INVALID_LEASE', '租约续期参数无效');
    this.ledger.transaction(() => {
      for (const token of tokens) {
        const lease = this.db.prepare('SELECT * FROM resource_leases WHERE token=?').get(token);
        if (!lease || !sameActor(lease.actor,this.actor) || lease.state !== 'active' || lease.expires < now || this.resource(lease.resource).state !== 'ready') throw fail('STORAGE_LEASE_LOST', '资源租约已到期或变化');
        this.db.prepare('UPDATE resource_leases SET heartbeat=?,expires=? WHERE token=?').run(now,now+ttlMs,token);
        this.db.prepare('UPDATE resources SET last_used=? WHERE id=?').run(now,lease.resource);
      }
    });
  }
  release(tokens) {
    if (!Array.isArray(tokens) || tokens.length > 4096) throw fail('STORAGE_INVALID_LEASE', '资源租约标识无效');
    this.ledger.transaction(() => {
      for (const token of tokens) {
        const lease = this.db.prepare('SELECT * FROM resource_leases WHERE token=?').get(token);
        if (!lease) continue;
        if (!sameActor(lease.actor,this.actor)) throw fail('STORAGE_LEASE_OWNER', '资源租约属于另一执行者');
        this.db.prepare("UPDATE resource_leases SET state='released',released_at=? WHERE token=?").run(Date.now(),token);
      }
    });
  }
  /** Trusted ProcessStorage calls this only after proving the named Job empty. */
  releaseGeneration(generation) {
    if(!/^Local\\Zelos-[a-f0-9-]{36}$/.test(generation))throw fail('STORAGE_INVALID_LEASE','资源进程代次无效');
    return this.ledger.transaction(()=>{
      let released=0;
      for(const lease of this.db.prepare("SELECT * FROM resource_leases WHERE consumer=? AND state='active'").all('process:'+generation)){
        const actor=JSON.parse(lease.actor);
        if(actor.host!==this.ledger.actor.host||actor.writer!=='external'||actor.generation!==generation)continue;
        this.db.prepare("UPDATE resource_leases SET state='released',released_at=? WHERE token=?").run(Date.now(),lease.token);released++;
      }
      return released;
    });
  }
  reconcileExpired(now = Date.now()) {
    return this.ledger.transaction(() => {
      let recovered = 0, retained = 0;
      for (const row of this.db.prepare("SELECT * FROM resource_leases WHERE state='active' AND expires<? LIMIT 8192").all(now)) {
        const actor = JSON.parse(row.actor);
        if (actor.host !== this.ledger.actor.host || actor.thread !== 0 || actor.writer !== 'host') { retained++; continue; }
        try { process.kill(actor.pid,0); retained++; }
        catch (error) {
          if (error.code === 'ESRCH') { this.db.prepare("UPDATE resource_leases SET state='recovered',released_at=? WHERE token=?").run(now,row.token); recovered++; }
          else retained++;
        }
      }
      return { recovered, retained };
    });
  }
  summary(row, policy, now, totals) {
    const scope = JSON.parse(row.scope);
    const newer = this.db.prepare("SELECT COUNT(DISTINCT version) AS count FROM resources WHERE root=? AND family=? AND version<>? AND registered_at>? AND state NOT IN ('deleted','superseded')").get(row.root,row.family,row.version,row.registered_at).count;
    const decision = evaluateStorageRetention(policy, { registered: true, category: row.category,
      references: this.references(row.id), leaseState: this.leases(row.id) ? 'active' : 'verified-idle',
      taskId: scope.taskId, taskState: row.task_state, pinned: Boolean(row.pinned), offlineRequired: Boolean(row.offline),
      lastUsedAt: new Date(row.last_used).toISOString(), newerVersions: Number(newer) }, { now, categoryBytes: totals.bytes, categoryFiles: totals.files });
    return { id: row.id, root: row.root, path: row.path, category: row.category, bytes: row.bytes, files: row.files,
      generation: row.generation, references: this.references(row.id), activeLeases: this.leases(row.id), ...decision };
  }
  candidates(rootId, policy, now = Date.now()) {
    this.ledger.root(rootId);
    const rows = this.db.prepare("SELECT * FROM resources WHERE root=? AND state='ready' ORDER BY last_used,bytes DESC").all(rootId);
    const totals = new Map(), seen = new Set();
    for (const row of rows) {
      const category = totals.get(row.category) || { bytes: 0, files: 0 }, physical = row.category+'\0'+row.physical_key;
      if (!seen.has(physical)) { category.bytes += row.bytes; category.files += row.files; seen.add(physical); }
      totals.set(row.category,category);
    }
    return rows.map(row => this.summary(row,policy,now,totals.get(row.category)));
  }
  claim(resourceId, generation, policy, now = Date.now()) {
    return this.ledger.transaction(() => {
      const row = this.resource(resourceId);
      if (row.state !== 'ready' || row.generation !== generation || row.retry_at > now) return null;
      if (this.mutationsForPath(row.root, row.path).length) return null;
      const candidate = this.candidates(row.root,policy,now).find(item => item.id === row.id);
      if (!candidate?.eligible) return null;
      const claim = randomUUID(), trash = `.storage-trash/${row.id}-${claim}`;
      this.db.prepare("UPDATE resources SET state='claiming',claim=?,claim_actor=?,trash=?,attempts=attempts+1 WHERE id=?").run(claim,this.actor,trash,row.id);
      return this.resource(row.id);
    });
  }
  claimed(resourceId, claim) {
    const row=this.resource(resourceId);
    if(row.claim!==claim||row.claim_actor!==this.actor||!['claiming','quarantined'].includes(row.state))throw fail('STORAGE_GC_LEASE_LOST','资源回收租约已变化');
    if(this.references(row.id)||this.leases(row.id))throw fail('STORAGE_RESOURCE_REFERENCED','资源仍有活动引用');
    return row;
  }
  saveDeletionManifest(resourceId,claim,entries) {
    if(!Array.isArray(entries)||entries.length>50000||Buffer.byteLength(JSON.stringify(entries))>8*1024*1024)throw fail('STORAGE_GC_MANIFEST_LIMIT','回收清单超过有界上限');
    this.ledger.transaction(()=>{
      const row=this.claimed(resourceId,claim);
      if(row.gc_stage)return;
      if(!entries.some(item=>item.path===''))throw fail('STORAGE_GC_MANIFEST_INVALID','回收清单缺少资源根');
      for(const item of entries){
        if(typeof item.path!=='string'||item.path.includes('\\')||item.path.startsWith('/')||item.path.split('/').some(part=>part==='..'||part==='.')||!['file','directory'].includes(item.kind)||!Number.isSafeInteger(item.bytes)||item.bytes<0)throw fail('STORAGE_GC_MANIFEST_INVALID','回收清单条目无效');
        this.db.prepare('INSERT INTO resource_gc_entries(resource,path,depth,kind,identity,fingerprint,bytes) VALUES(?,?,?,?,?,?,?)').run(resourceId,item.path,item.path?item.path.split('/').length:0,item.kind,item.identity,item.fingerprint,item.bytes);
      }
      this.db.prepare("UPDATE resources SET gc_stage='prepared' WHERE id=?").run(resourceId);
    });
  }
  quarantine(resourceId,claim,info,rootFingerprint) {
    this.ledger.transaction(()=>{
      const row=this.claimed(resourceId,claim);
      if(row.identity!==info.identity||row.stable_fingerprint!==info.stableFingerprint)throw fail('STORAGE_RESOURCE_CHANGED','资源在隔离移动期间发生变化');
      this.db.prepare("UPDATE resources SET state='quarantined',gc_stage='quarantined',fingerprint=?,generation=generation+1 WHERE id=?").run(info.fingerprint,resourceId);
      this.db.prepare("UPDATE resource_gc_entries SET fingerprint=? WHERE resource=? AND path=''").run(rootFingerprint,resourceId);
    });
  }
  entryDeleted(resourceId,claim,path) {
    this.ledger.transaction(()=>{this.claimed(resourceId,claim);this.db.prepare('DELETE FROM resource_gc_entries WHERE resource=? AND path=?').run(resourceId,path);});
  }
  deleted(resourceId,claim) {
    this.ledger.transaction(()=>{
      this.claimed(resourceId,claim);
      if(this.db.prepare('SELECT 1 FROM resource_gc_entries WHERE resource=? LIMIT 1').get(resourceId))throw fail('STORAGE_GC_INCOMPLETE','回收清单仍有待处理条目');
      this.db.prepare("UPDATE resources SET state='deleted',closed_at=?,claim_actor='',last_error=NULL WHERE id=?").run(Date.now(),resourceId);
      this.db.prepare('DELETE FROM resource_edges WHERE parent=?').run(resourceId);
    });
  }
  retry(resourceId,claim,error,now=Date.now()) {
    this.ledger.transaction(()=>{
      const row=this.claimed(resourceId,claim),changed=['STORAGE_RESOURCE_CHANGED','STORAGE_UNSAFE_RESOURCE','STORAGE_UNSAFE_PATH','STORAGE_ROOT_CHANGED'].includes(error.code);
      this.db.prepare('UPDATE resources SET state=?,claim_actor=\'\',retry_at=?,last_error=? WHERE id=?').run(changed?'changed':row.attempts>=8?'failed':'retry',now+Math.min(3600000,5000*2**Math.min(row.attempts-1,10)),String(error.code||'GC_ERROR').slice(0,100),resourceId);
    });
  }
  resume(resourceId,now=Date.now()) {
    return this.ledger.transaction(()=>{
      const row=this.resource(resourceId);
      if(!['retry','claiming','quarantined'].includes(row.state)||row.retry_at>now||this.references(row.id)||this.leases(row.id))return null;
      if(row.claim_actor){
        const actor=JSON.parse(row.claim_actor);
        if(actor.host!==this.ledger.actor.host||actor.thread!==0)return null;
        try{process.kill(actor.pid,0);return null;}catch(error){if(error.code!=='ESRCH')return null;}
      }
      const claim=randomUUID();
      this.db.prepare("UPDATE resources SET state=?,claim=?,claim_actor=?,attempts=attempts+1 WHERE id=?").run(row.gc_stage==='quarantined'?'quarantined':'claiming',claim,this.actor,resourceId);
      return this.resource(resourceId);
    });
  }
  yieldClaim(resourceId, claim) {
    this.ledger.transaction(() => {
      this.claimed(resourceId, claim);
      this.db.prepare("UPDATE resources SET state='retry',claim_actor='',retry_at=0,attempts=MAX(0,attempts-1) WHERE id=?").run(resourceId);
    });
  }
  mutationsForPath(rootId, path) {
    const root = this.ledger.root(rootId), target = resolve(root.path, path);
    return this.db.prepare('SELECT * FROM resource_mutations WHERE root=?').all(rootId).filter(row => {
      const other = resolve(root.path, row.path); return inside(other, target) || inside(target, other);
    });
  }
  assertPathAvailable(rootId, path, tokens = []) {
    if (!Array.isArray(tokens) || tokens.length > 4096) throw fail('STORAGE_INVALID_MUTATION', '资源准备凭据无效');
    for (const row of this.mutationsForPath(rootId, path)) if (!tokens.includes(row.token) || row.actor !== this.actor) throw fail('STORAGE_RESOURCE_PREPARING', '资源正在准备或修复');
  }
  ownedMutation(token) {
    const row = this.db.prepare('SELECT * FROM resource_mutations WHERE token=?').get(token);
    if (!row || row.actor !== this.actor) throw fail('STORAGE_MUTATION_LOST', '资源准备所有权已变化');
    return row;
  }
  /** The publisher also owns its existing filesystem preparation lock. Stale rows require process-exit proof. */
  beginMutation(rootId, relativePath) {
    const root = this.ledger.root(rootId), target = resolve(root.path, relativePath), path = key(relative(root.path, target).replaceAll('\\', '/'));
    if (!inside(root.path, target) || !path || path.split('/').includes('.storage-trash')) throw fail('STORAGE_UNSAFE_RESOURCE', '资源准备位置无效');
    return this.ledger.transaction(() => {
      for (const previous of this.mutationsForPath(rootId, path)) {
        const actor = JSON.parse(previous.actor);
        let exited = false;
        if (actor.host === this.ledger.actor.host && actor.thread === 0) {
          try { process.kill(actor.pid, 0); } catch (error) { exited = error.code === 'ESRCH'; }
        }
        if (!exited) throw fail('STORAGE_RESOURCE_PREPARING', '资源准备所有者仍活动或等待核验');
        this.db.prepare('DELETE FROM resource_mutations WHERE token=?').run(previous.token);
      }
      for (const row of this.db.prepare("SELECT * FROM resources WHERE root=? AND state NOT IN ('deleted','superseded') AND gc_stage<>'quarantined'").all(rootId)) {
        if (inside(this.path(row), target) || inside(target, this.path(row))) {
          if (row.state !== 'ready') throw fail('STORAGE_RESOURCE_BUSY', '资源回收尚待完成');
          if (key(row.path) !== path) throw fail('STORAGE_RESOURCE_OVERLAP', '资源准备位置存在包含关系');
        }
      }
      if (this.db.prepare('SELECT COUNT(*) AS count FROM resource_mutations').get().count >= 4096) throw fail('STORAGE_MUTATION_LIMIT', '资源准备并发达到上限');
      const token = randomUUID();
      this.db.prepare('INSERT INTO resource_mutations(root,path,token,actor,started_at) VALUES(?,?,?,?,?)').run(rootId, path, token, this.actor, Date.now());
      return token;
    });
  }
  assertMutable(token) {
    return this.ledger.transaction(() => {
      const mutation = this.ownedMutation(token);
      const row = this.db.prepare("SELECT * FROM resources WHERE root=? AND path_key=? AND state='ready'").get(mutation.root, mutation.path);
      if (row && this.leases(row.id)) throw fail('STORAGE_RESOURCE_IN_USE', '资源仍有活动消费者，请等待退出后修复');
      return row;
    });
  }
  endMutation(token) {
    this.ledger.transaction(() => { this.ownedMutation(token); this.db.prepare('DELETE FROM resource_mutations WHERE token=?').run(token); });
  }
}
