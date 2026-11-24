import { storageLocation } from './storage-governance.mjs';
import { openStorageLedger } from './storage-ledger.mjs';
import { StorageResources } from './storage-resources.mjs';
import { resolveStorageRetention } from './storage-retention.mjs';
import { collectStorageResources } from './storage-gc.mjs';
import { storageHistoryLimits } from './storage-history.mjs';
import { resolveStorageBudget } from './storage-budget.mjs';
import { discoverStorageRoots, insideStoragePath, storagePathKey } from './storage-roots.mjs';

/** Host-administrator entry. API callers must apply authenticated scope filtering before returning a report. */
export async function inspectStorageControl(path, { collect = false, dryRun = true, signal, ...limits } = {}) {
  const discovery=await discoverStorageRoots(path,{signal}),roots=[],errors=[...discovery.errors],detachedRoots=[],migrations=[],removedRoots=[];
  for(const location of discovery.locations){
  let ledger;
  try {
    ledger = await openStorageLedger(location.directory, { readOnly: !collect || dryRun });
    migrations.push(...ledger.db.prepare('SELECT root,source,destination,phase,started_at,context FROM storage_root_moves ORDER BY started_at DESC LIMIT 1024').all().map(({context,...row})=>{const progress=context?JSON.parse(context):null;return {...row,coordination:location.directory,...(progress?{mode:progress.mode,stage:progress.stage,bytes:progress.bytes,copiedBytes:progress.copiedBytes}:{} )};}));
    removedRoots.push(...ledger.db.prepare('SELECT * FROM storage_root_removals ORDER BY removed_at DESC LIMIT 1024').all().map(row=>({...row,summary:JSON.parse(row.summary),coordination:location.directory})));
    const resources = new StorageResources(ledger);
    for (const root of ledger.db.prepare('SELECT * FROM roots ORDER BY path LIMIT 1024').all()) {
      if (!location.scopes.some(scope=>insideStoragePath(scope,root.path))) {detachedRoots.push({id:root.id,path:root.path,coordination:location.directory});continue;}
      const migration=migrations.find(row=>row.root===root.id&&row.coordination===location.directory&&row.phase==='pending');
      if(migration){roots.push({id:root.id,path:root.path,status:'migration-pending',migration});continue;}
      signal?.throwIfAborted();
      let own;
      try{own=await storageLocation(root.path,{create:false});}catch(error){errors.push({path:root.path,code:error.code||'STORAGE_ROOT_ERROR'});continue;}
      if(storagePathKey(own.directory)!==storagePathKey(location.directory)){errors.push({path:root.path,code:'STORAGE_COORDINATOR_CHANGED'});continue;}
      const policy=resolveStorageRetention(own.settings);
      const candidates = resources.candidates(root.id, policy);
      const states = ledger.db.prepare('SELECT state,COUNT(*) AS resources,SUM(bytes) AS bytes FROM resources WHERE root=? GROUP BY state').all(root.id);
      const leases = ledger.db.prepare("SELECT COUNT(*) AS count FROM resource_leases JOIN resources ON resources.id=resource_leases.resource WHERE resources.root=? AND resource_leases.state='active'").get(root.id).count;
      const references = ledger.db.prepare('SELECT COUNT(*) AS count FROM resource_refs JOIN resources ON resources.id=resource_refs.resource WHERE resources.root=?').get(root.id).count;
      const recent = ledger.db.prepare('SELECT report FROM storage_gc_runs WHERE root=? ORDER BY completed_at DESC LIMIT 5').all(root.id).map(row => JSON.parse(row.report));
      const volume = await ledger.volume(root).catch(error => ({ error: error.code || 'VOLUME_ERROR' }));
      const pressure = ledger.assess(root, {}, 0, 0, resolveStorageBudget(own.settings), volume);
      const result = { id: root.id, ...ledger.status(root.id), volume, pressure, metrics: ledger.metrics(root.id), states, activeLeases: leases, persistentReferences: references,
        ownership:{projectBindings:ledger.db.prepare('SELECT COUNT(*) AS n FROM storage_owner_projects WHERE root=?').get(root.id).n,sources:ledger.db.prepare('SELECT source,COUNT(*) AS paths FROM scope_path_sources WHERE root=? GROUP BY source').all(),legacyScopes:ledger.db.prepare('SELECT COUNT(*) AS n FROM usage WHERE root=? AND paths_complete=0').get(root.id).n},
        history: { limits: storageHistoryLimits,
          operationRows: ledger.db.prepare('SELECT COUNT(*) AS n FROM operations WHERE root=?').get(root.id).n,
          terminalResources: ledger.db.prepare("SELECT COUNT(*) AS n FROM resources WHERE root=? AND state IN ('deleted','superseded')").get(root.id).n,
          releasedLeases: ledger.db.prepare("SELECT COUNT(*) AS n FROM resource_leases JOIN resources ON resources.id=resource_leases.resource WHERE resources.root=? AND resource_leases.state<>'active'").get(root.id).n,
        },
        maintenance: {
          owner: ledger.db.prepare('SELECT kind,started_at FROM storage_maintenance_locks WHERE root=?').get(root.id) || null,
          schedule: ledger.db.prepare('SELECT last_started,last_completed,next_at,failures,last_error,reason FROM storage_maintenance_schedule WHERE root=?').get(root.id) || null,
        },
        activePreparations: ledger.db.prepare('SELECT COUNT(*) AS count FROM resource_mutations WHERE root=?').get(root.id).count,
        eligibleResources: candidates.filter(item => item.eligible).length, eligibleLogicalBytes: candidates.filter(item => item.eligible).reduce((sum, item) => sum + item.bytes, 0),
        skips: Object.fromEntries([...new Set(candidates.filter(item => !item.eligible).map(item => item.reason))].map(reason => [reason, candidates.filter(item => item.reason === reason).length])), recent };
      if (collect) {
        result.collection = await collectStorageResources(resources, root.id, { policy, dryRun, signal, ...limits });
        const after = await ledger.volume(root).catch(error => ({ error: error.code || 'VOLUME_ERROR' }));
        result.postCollection = { volume: after, metrics: ledger.metrics(root.id), pressure: ledger.assess(root, {}, 0, 0, resolveStorageBudget(own.settings), after),
          availableBytesChange: Number.isSafeInteger(volume.availableBytes) && Number.isSafeInteger(after.availableBytes) ? after.availableBytes - volume.availableBytes : null,
          source: 'filesystem-statfs-bavail', attribution: 'shared-volume-observation', hostVhdxReclaimedBytes: null };
      }
      roots.push(result);
    }
  } catch(error){if(signal?.aborted)throw error;errors.push({path:location.directory,code:error.code||'STORAGE_CONTROL_ERROR'});}
  finally { ledger?.close(); }
  }
  return { version: 1, status:errors.length?'partial':discovery.locations.length?'ready':'uninitialized',coordination:discovery.locations[0]?.directory,
    coordinators:discovery.locations.map(item=>item.directory),roots,errors,detachedRoots,migrations,removedRoots,visibility:'host-administrator',
    discovery:{missing:discovery.missing,source:'fixed-host-paths'},
    measurement: { registeredResourcesOnly: true, physicalReclaimedBytes: null, legacyUnregistered: 'inventory-only' } };
}
