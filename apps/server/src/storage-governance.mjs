import { dirname, join, resolve, relative, isAbsolute } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, rm } from 'node:fs/promises';
import { Transform } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { openStorageLedger, safeStorageDirectory } from './storage-ledger.mjs';
import { readStorageDescriptor } from './storage-inventory.mjs';
import { resolveStorageBudget } from './storage-budget.mjs';
import { publishPrepared } from './resource-preparation.mjs';
import { requestStorageMaintenance } from './storage-maintenance-events.mjs';
import { StorageWriteError } from './storage-errors.mjs';
import {storageScopeKeys} from './storage-scope.mjs';
import {createRequire} from 'node:module';
const homeLayout=createRequire(import.meta.url)('../storage-layout.cjs');

// Every successful directory inventory already refreshes all observers in its
// root. Share overlapping samples across local reservations and connections.
const directoryMeasurements = new Map();

const storageError = rejection => new StorageWriteError(rejection.code, '存储预算暂停新增写入：' + rejection.reasons.join(', '),
  { ...rejection, recovery: 'release-space-or-adjust-budget' });

export function storageByteLimit(maxBytes) {
  let bytes = 0;
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) throw Error('写入大小上限无效');
  return new Transform({ transform(chunk, _encoding, callback) {
    bytes += chunk.length;
    if (bytes > maxBytes) return callback(Object.assign(Error('文件写入超过已声明的大小'), { code: 'STORAGE_WRITE_LIMIT' }));
    callback(null, chunk);
  } });
}

/** Caller holds the resource publication lock. Cleanup precedes settlement; a failed cleanup keeps its reservation. */
export async function publishBudgetedFile(root, target, temporary, { bytes, signal }, write) {
  const previous = await lstat(target).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
  const reservation = await reserveStorageWrite(root, { bytes, files: 1, signal });
  let published = false, cleanupFailed = false;
  try {
    await write(reservation.signal);
    const current = await lstat(temporary);
    if (!current.isFile() || current.isSymbolicLink() || current.size !== bytes) throw Object.assign(Error('文件写入长度与清单不符'), { code: 'STORAGE_WRITE_SIZE' });
    await reservation.check();
    await publishPrepared(temporary, target, reservation.signal); published = true;
  } finally {
    try { await rm(temporary, { force: true }); } catch (error) { cleanupFailed = true; throw error; }
    finally {
      if (cleanupFailed) await reservation.abandon();
      else await reservation.finish({ actualBytes: published ? Math.max(0, bytes - (previous?.isFile() ? previous.size : 0)) : 0,
        actualFiles: published && !previous?.isFile() ? 1 : 0, outcome: published ? 'completed' : reservation.signal.aborted ? 'cancelled' : 'failed' });
    }
  }
}

export async function storageLocation(path, { create = true } = {}) {
  for(let check=resolve(path);;check=dirname(check)){homeLayout.assertHomeAvailable(check);if(dirname(check)===check)break;}
  path = await safeStorageDirectory(path, { create });
  let candidate = path, home = null, instanceId;
  while (true) {
    homeLayout.assertHomeAvailable(candidate);
    try {
      const layout = await readStorageDescriptor(candidate, ['state', 'layout.json'], 65536);
      if (![2, 3].includes(layout.version) || !['local', 'accounts'].includes(layout.scope)) throw Error('存储布局描述无效');
      if(layout.storageInstanceId!==undefined&&!/^[a-f0-9]{64}$/.test(layout.storageInstanceId))throw Error('存储实例标识无效');
      home = candidate; instanceId=layout.storageInstanceId; break;
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    const parent = dirname(candidate); if (parent === candidate) break; candidate = parent;
  }
  const root = home || path, instance = home || dirname(path);
  const directory = process.env.ZELOS_STORAGE_CONTROL_DIR || (home ? join(home, 'state', 'storage-control') : join(instance, '.zelos-storage-control'));
  const settings = await readStorageDescriptor(root, ['settings.json'], 1024 * 1024).catch(error => { if (error.code === 'ENOENT') return {}; throw error; });
  // An operator-selected coordinator carries the identity of relocated external
  // roots across parent directories/volumes. Trust its completed move proof.
  if(!home&&process.env.ZELOS_STORAGE_CONTROL_DIR){let ledger;
    try{ledger=await openStorageLedger(resolve(directory),{readOnly:true});const binding=ledger.db.prepare("SELECT roots.* FROM roots JOIN storage_root_moves m ON m.root=roots.id WHERE m.phase='completed' AND m.destination=roots.path").all().find(row=>{const part=relative(row.path,path);return !isAbsolute(part)&&part!=='..'&&!part.startsWith('..\\')&&!part.startsWith('../');});
      if(binding){await ledger.volume(binding);return {root:String(binding.path),directory:resolve(directory),instanceId:String(binding.instance),settings:await readStorageDescriptor(binding.path,['settings.json'],1024*1024).catch(error=>{if(error.code==='ENOENT')return settings;throw error;})};}
    }catch(error){if(!['ENOENT','STORAGE_LEDGER_VERSION'].includes(error.code))throw error;}finally{ledger?.close();}
  }
  return { root, directory: resolve(directory), instanceId: instanceId||createHash('sha256').update(process.platform === 'win32' ? instance.toLowerCase() : instance).digest('hex'), settings };
}

/** Host write path admission and monitoring. Filesystem writers settle measured retained growth after their own cleanup.
 * @param {string} path
 * @param {{bytes:number,files?:number,operationId?:string,writer?:'host'|'external',external?:object,resume?:boolean,window?:boolean,scope?:{ownerId?:string,workspaceId?:string,taskId?:string},signal?:AbortSignal,location?:{root:string,directory:string,instanceId:string,settings:object},settings?:object,measurements?:Array<{scope:object,relativePath:string}>}} options
 */
export async function reserveStorageWrite(path, { bytes, files = 0, operationId = randomUUID(), writer = 'host', external, resume = false, window = false, scope = {}, signal, location, settings, measurements } = {}) {
  signal?.throwIfAborted();
  location ||= await storageLocation(path);
  const policy = resolveStorageBudget(settings || location.settings, { ownerId: scope.ownerId });
  const ledger = await openStorageLedger(location.directory);
  let rootId;
  try {
    const requestedRoot=location.root;
    const root=await ledger.registerAccountingRoot(requestedRoot,{instanceId:location.instanceId,policy,widen:false});
    rootId=root.id;
    // Legacy writers still describe paths relative to their original root.
    // Preserve that scope when a trusted host has widened the accounting root.
    measurements=(measurements||[{scope:{},relativePath:''}]).map(item=>({...item,relativePath:relative(root.path,resolve(requestedRoot,item.relativePath))}));
    location={...location,root:root.path};
    await ledger.registerScopePaths(rootId,measurements||[{scope:{},relativePath:''}]);
    const scopeNames = ['instance', ...(scope.ownerId ? ['account'] : []), ...(scope.workspaceId ? ['workspace'] : []), ...(scope.taskId ? ['task'] : [])];
    const measuredNames = scopeNames.filter(name => policy.limits[name + 'MiB'] !== null || policy.limits[name + 'Files'] !== null);
    const needsMeasurements = measuredNames.length > 0;
    let refreshSignal = signal;
    const refresh = async ({ admission = false } = {}) => {
      // Independent CLI writers can invalidate a shared home scan many times
      // in one burst. Stagger rescans before reserving, never replay a write.
      const retryUntil = admission ? performance.now() + 15_000 : 0;
      for (let attempt = 0; needsMeasurements; attempt++) {
        refreshSignal?.throwIfAborted();
        const usage = ledger.usage(ledger.root(rootId), scope);
        if (measuredNames.every(name => usage[name]?.status === 'complete' && Date.now() - Date.parse(usage[name].measuredAt) < policy.maxMeasurementAgeMs / 2)) return;
        try {
          // One scope can span the home, external project and several volumes.
          // Refresh every registered contribution, including an idle older root.
          const keys=storageScopeKeys(scope),root=ledger.root(rootId);
          for(const item of ledger.db.prepare('SELECT * FROM roots WHERE instance=?').all(root.instance)){
            const plans=[];
            for(const name of measuredNames){
              const snapshot=ledger.db.prepare('SELECT * FROM usage WHERE root=? AND scope=?').get(item.id,keys[name]);
              if(snapshot&&Date.now()-Date.parse(snapshot.measured_at)<policy.maxMeasurementAgeMs/2)continue;
              const path=ledger.db.prepare('SELECT path FROM scope_paths WHERE root=? AND scope=? ORDER BY path LIMIT 1').get(item.id,keys[name]);
              if(path||name==='instance')plans.push({scope:name==='instance'?{}:name==='account'?{ownerId:scope.ownerId}:name==='workspace'?{ownerId:scope.ownerId,workspaceId:scope.workspaceId}:scope,relativePath:path?.path||''});
            }
            if(plans.length)await ledger.measure(item.id,plans,{allowActive:true});
          }
          return;
        }
        catch (error) {
          if (error.code !== 'STORAGE_MEASUREMENT_CHANGED' || (attempt >= 7 && performance.now() >= retryUntil)) throw error;
          const backoff = Math.min(250, 10 * (attempt + 1));
          await delay(backoff + (admission ? Math.random() * backoff : 0), undefined, { signal: refreshSignal });
        }
      }
    };
    // Recovery claims first. It must remain possible to stop/settle an over-budget environment.
    const claimed = resume ? ledger.claimExternal(rootId,operationId,external) : null;
    if (!resume && needsMeasurements) await refresh({ admission: true });
    const reserved = claimed || await ledger.reserve(rootId, { operationId, scope, bytes, files, policy, writer, external, window });
    if (reserved.rejection) { requestStorageMaintenance({path:location.root,reason:'pressure'}); throw storageError(reserved.rejection); }
    if (reserved.status !== 'held') throw Object.assign(Error('存储操作已有终态回执'), { code: 'STORAGE_OPERATION_CLOSED', receipt: reserved });
    let stopped = false, pending = null;
    const controller = new AbortController();
    const combinedSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    refreshSignal = combinedSignal;
    const check = () => {
      if (stopped || pending) return pending;
      pending = (async () => {
        for(let attempt=0;;attempt++){
          // A new generation can invalidate a shared scope before this writer's
          // previous measurement ages out. Refresh checks freshness cheaply.
          if(needsMeasurements)await refresh();
          const result = await ledger.check(reserved.token, policy);
          if(!result.rejection)return;
          if(needsMeasurements&&attempt<7&&result.rejection.reasons.every(reason=>reason.endsWith('-measurement'))){await delay(10*(attempt+1),undefined,{signal:combinedSignal});continue;}
          requestStorageMaintenance({path:location.root,reason:'pressure'});throw storageError(result.rejection);
        }
      })().catch(error => { controller.abort(error); }).finally(() => { pending = null; });
      return pending;
    };
    const timer = setInterval(check, 1000); timer.unref();
    const stop = async () => { stopped = true; clearInterval(timer); await pending; };
    return {
      token: reserved.token, rootId, policy, location, measurements, signal: combinedSignal,
      settlePrivateAttachments:()=>ledger.settlePrivateAttachments(reserved.token),
      async sampleDirectory({afterExit=false}={}) {
        // A shared complete inventory publishes all directory observers and their
        // scope snapshots atomically. Ordinary host observations remain protected.
        const key=JSON.stringify([ledger.file,rootId]);
        // A scan already in progress at exit can predate the last write. Wait for
        // that epoch, then share the next scan with other retiring writers.
        const previous=afterExit&&directoryMeasurements.get(key);
        for(let attempt=0;;attempt++){
          const row=ledger.owned(reserved.token);
          if(row.status!=='held')return {actualBytes:row.actual_bytes,actualFiles:row.actual_files};
          try{
            let measurement=directoryMeasurements.get(key);
            if(measurement&&measurement===previous){
              await measurement;
              measurement=directoryMeasurements.get(key);
            }
            if(!measurement){measurement=ledger.measure(rootId,measurements,{allowActive:true,directoryToken:reserved.token}).finally(()=>directoryMeasurements.delete(key));directoryMeasurements.set(key,measurement);}
            await measurement;
            const current=ledger.owned(reserved.token);
            reserved.bytes=current.bytes;reserved.files=current.files;
            return {actualBytes:current.observed_bytes,actualFiles:current.observed_files};
          }catch(error){if(error.code!=='STORAGE_MEASUREMENT_CHANGED'||attempt>=7)throw error;await delay(10*(attempt+1));}
        }
      },
      async observe({ actualBytes, actualFiles }) {
        // A late trusted sample still records retained bytes after a stop request.
        const observed = ledger.observe(reserved.token, { actualBytes, actualFiles });
        if (observed.exceeded) controller.abort(storageError({code:'STORAGE_WRITE_LIMIT',reasons:['reservation-growth-exceeded']}));
        combinedSignal.throwIfAborted();
        await check(); combinedSignal.throwIfAborted();
        return observed;
      },
      async ensure(totalBytes, totalFiles = files, { window = false } = {}) {
        combinedSignal.throwIfAborted();
        if (!Number.isSafeInteger(totalBytes) || totalBytes < 0 || !Number.isSafeInteger(totalFiles) || totalFiles < 0) throw Error('在途写入用量无效');
        if (totalBytes <= reserved.bytes && totalFiles <= reserved.files) return;
        const result = await ledger.extend(reserved.token, { bytes: Math.max(0, totalBytes - reserved.bytes), files: Math.max(0, totalFiles - reserved.files), policy, window });
        if (result.rejection) { requestStorageMaintenance({path:location.root,reason:'pressure'}); throw storageError(result.rejection); }
        reserved.bytes = result.bytes; reserved.files = result.files;
      },
      async check() { await check(); combinedSignal.throwIfAborted(); },
      async finish({ actualBytes, actualFiles, outcome = 'completed', keepOnError = false }) {
        await stop();
        try { const receipt=ledger.settle(reserved.token, { actualBytes, actualFiles, outcome });ledger.close();return receipt; }
        catch(error){if(!keepOnError)ledger.close();throw error;}
      },
      async abandon() { await stop(); ledger.close(); },
      async detach() { await stop(); try { ledger.detachExternal(reserved.token); } finally { ledger.close(); } },
    };
  } catch (error) { ledger.close(); throw error; }
}
