import { storageScopeKeys, storageUnmeasuredGrowth } from './storage-scope.mjs';
const DAY=86400000;
export const storageHistoryLimits=Object.freeze({operationDays:30,maxOperations:20000,releasedLeases:4096,resourceTombstones:2000,usageScopes:20000});
const sum=(a,b)=>{const value=BigInt(a)+BigInt(b);if(value>BigInt(Number.MAX_SAFE_INTEGER))throw Object.assign(Error('历史用量合计超出安全范围'),{code:'STORAGE_OVERFLOW'});return Number(value);};

/** Quota receipts have a 30-day replay horizon; durable tool/task receipts keep their existing lifetime. */
export function pruneStorageHistory(ledger,{rootId,now=Date.now(),maxOperations=256,maxResources=256,maxLeases=512}={}) {
  for(const value of [now,maxOperations,maxResources,maxLeases])if(!Number.isSafeInteger(value)||value<0)throw Error('历史轮转参数无效');
  if(maxOperations>1024||maxResources>1024||maxLeases>8192)throw Error('历史轮转批次超过上限');
  const {db}=ledger;
  return ledger.transaction(()=>{
    const report={operations:0,resources:0,leases:0,accountingRetained:0};
    const roots=new Set();
    const operations=db.prepare(`SELECT * FROM operations WHERE status IN ('settled','recovered') AND completed_at<? AND (? IS NULL OR root=?) ORDER BY seq LIMIT ?`).all(now-storageHistoryLimits.operationDays*DAY,rootId||null,rootId||null,maxOperations);
    for(const row of operations){
      const projections=Object.values(storageScopeKeys(JSON.parse(row.scope))).map(scope=>({scope,snapshot:db.prepare('SELECT * FROM usage WHERE root=? AND scope=?').get(row.root,scope)}));
      const missing=projections.filter(item=>!item.snapshot).length;
      if(db.prepare('SELECT COUNT(*) AS n FROM usage').get().n+missing>storageHistoryLimits.usageScopes){report.accountingRetained++;continue;}
      for(const {scope,snapshot} of projections){
        if(snapshot?.baseline>=row.seq)continue;
        // Transfer only the unmeasured delta; retain the original measurement timestamp and baseline.
        // A missing snapshot stays explicitly unmeasured until a complete scan replaces it.
        const observation = db.prepare('SELECT bytes,files FROM usage_observations WHERE root=? AND scope=? AND operation=?').get(row.root,scope,row.seq);
        db.prepare(`INSERT INTO usage(root,scope,bytes,files,measured_at,baseline) VALUES(?,?,?,?,?,?)
          ON CONFLICT(root,scope) DO UPDATE SET bytes=excluded.bytes,files=excluded.files`).run(row.root,scope,Math.max(0,sum(snapshot?.bytes||0,storageUnmeasuredGrowth(row,snapshot,observation,'bytes'))),Math.max(0,sum(snapshot?.files||0,storageUnmeasuredGrowth(row,snapshot,observation,'files'))),snapshot?.measured_at||'',snapshot?.baseline||0);
      }
      db.prepare('DELETE FROM operations WHERE seq=?').run(row.seq);roots.add(row.root);report.operations++;
    }
    for(const id of roots)db.prepare('UPDATE roots SET revision=revision+1 WHERE id=?').run(id);
    report.leases=Number(db.prepare(`DELETE FROM resource_leases WHERE token IN (
      SELECT token FROM resource_leases WHERE state<>'active' AND
      (released_at<? OR token NOT IN (SELECT token FROM resource_leases WHERE state<>'active' ORDER BY released_at DESC,token LIMIT ?))
      AND (? IS NULL OR resource IN (SELECT id FROM resources WHERE root=?)) ORDER BY released_at LIMIT ?)`)
      .run(now-30*DAY,storageHistoryLimits.releasedLeases,rootId||null,rootId||null,maxLeases).changes);
    const tombstones=db.prepare(`SELECT id FROM resources r WHERE state IN ('deleted','superseded') AND (? IS NULL OR root=?)
      AND (closed_at<? OR id NOT IN (SELECT id FROM resources WHERE state IN ('deleted','superseded') ORDER BY closed_at DESC,id LIMIT ?))
      AND NOT EXISTS(SELECT 1 FROM resource_refs WHERE resource=r.id)
      AND NOT EXISTS(SELECT 1 FROM resource_leases WHERE resource=r.id AND state='active')
      AND NOT EXISTS(SELECT 1 FROM resource_gc_entries WHERE resource=r.id)
      AND NOT EXISTS(SELECT 1 FROM resource_edges e JOIN resources parent ON parent.id=e.parent WHERE e.child=r.id AND parent.state NOT IN ('deleted','superseded'))
      ORDER BY closed_at,id LIMIT ?`).all(rootId||null,rootId||null,now-30*DAY,storageHistoryLimits.resourceTombstones,maxResources);
    for(const {id} of tombstones){
      db.prepare('DELETE FROM resource_edges WHERE parent=? OR child=?').run(id,id);
      report.leases+=Number(db.prepare("DELETE FROM resource_leases WHERE resource=? AND state<>'active'").run(id).changes);
      db.prepare('DELETE FROM resources WHERE id=?').run(id);report.resources++;
    }
    return report;
  });
}
