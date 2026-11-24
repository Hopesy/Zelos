import {storageLocation} from './storage-governance.mjs';
import {openStorageLedger} from './storage-ledger.mjs';
import {StorageResources} from './storage-resources.mjs';
import {resolveStorageRetention} from './storage-retention.mjs';
import {resolveStorageBudget} from './storage-budget.mjs';
import {publicStoragePressure} from './storage-pressure.mjs';
import {createHash} from 'node:crypto';

/** Authenticated service account projection; host paths and other scopes stay in
 * the operator CLI. Reads use the latest persisted measurement without a scan. */
export async function accountStorageStatus(home,ownerId,{includeRecovery=true}={}){
 const location=await storageLocation(home,{create:false}),policy=resolveStorageBudget(location.settings,{ownerId}),budget={bytes:policy.limits.accountMiB===null?null:policy.limits.accountMiB*1024*1024,files:policy.limits.accountFiles};let ledger;
 try{
  ledger=await openStorageLedger(location.directory,{readOnly:true});
  const roots=ledger.db.prepare('SELECT * FROM roots WHERE instance=? ORDER BY id').all(location.instanceId);
  if(!roots.length)return {status:'uninitialized',budget,usage:null};
  const accountKey=JSON.stringify(['account',ownerId]);
  const owned=new Set(ledger.db.prepare('SELECT root FROM scope_paths WHERE scope=? UNION SELECT root FROM usage WHERE scope=? UNION SELECT root FROM operations WHERE json_extract(scope,\'$.ownerId\')=?').all(accountKey,accountKey,ownerId).map(row=>row.root));
  const selected=roots.filter(root=>owned.has(root.id)||root.path===location.root);
  const samples=[];
  for(const root of selected){
   try{ledger.root(root.id);samples.push({root,volume:await ledger.volume(root)});}
   catch{samples.push({root,volume:null});}
  }
  // Filesystem samples precede a coherent read-only ledger snapshot. No scans,
  // reservations, recovery-state transitions or task retries occur on GET.
  ledger.db.exec('BEGIN');
  try{
   const root=roots.find(root=>owned.has(root.id))||roots[0];
   const recovery=includeRecovery?accountRecovery(ledger,location,ownerId):undefined,scopes=ledger.usage(root,{ownerId});
   const volumes=new Map();for(const sample of samples){const prior=volumes.get(sample.root.device);if(!prior||!sample.volume)volumes.set(sample.root.device,sample);}
   const pressure=[...volumes.values()].map(({root,volume})=>({id:createHash('sha256').update(location.instanceId+'\0'+root.device).digest('hex').slice(0,16),
    ...publicStoragePressure(ledger.assess(root,{ownerId},0,0,policy,volume,{usage:scopes}))}));
   const usage=scopes.account,age=Date.now()-Date.parse(usage?.measuredAt);
   if(!usage||usage.status!=='complete')return {status:'unmeasured',budget,usage:null,recovery,pressure};
   return {status:Number.isFinite(age)&&age>=0&&age<=policy.maxMeasurementAgeMs?'ready':'stale',budget,recovery,pressure,usage:{bytes:usage.bytes,files:usage.files,reservedBytes:usage.reservedBytes,reservedFiles:usage.reservedFiles,measuredAt:usage.measuredAt}};
  }finally{ledger.db.exec('COMMIT');}
 }catch(error){return {status:error.code==='ENOENT'?'uninitialized':'unavailable',budget,usage:null};}
 finally{ledger?.close();}
}

function accountRecovery(ledger,location,ownerId){
 const db=ledger.db,resources=new StorageResources(ledger),policy=resolveStorageRetention(location.settings);
 const rows=db.prepare("SELECT r.* FROM resources r JOIN roots h ON h.id=r.root WHERE h.instance=? AND json_extract(r.scope,'$.ownerId')=? AND r.state NOT IN ('deleted','superseded')").all(location.instanceId,ownerId),owned=new Set(rows.map(r=>r.id));
 const result={measuredAt:new Date().toISOString(),eligible:{resources:0,logicalBytes:0},retained:{resources:0,logicalBytes:0,reasons:{}},pending:{resources:0,logicalBytes:0},items:[],recent:[],measurement:{logicalBytes:'registered-logical-bytes',unlinkedBytes:'successful-unlink-logical-bytes',physicalReclaimedBytes:null}};
 for(const root of db.prepare('SELECT id FROM roots WHERE instance=?').all(location.instanceId))for(const item of resources.candidates(root.id,policy))if(owned.has(item.id)){
  const total=item.eligible?result.eligible:result.retained;total.resources++;total.logicalBytes+=item.bytes;
  if(!item.eligible)result.retained.reasons[item.reason]=(result.retained.reasons[item.reason]||0)+1;
  result.items.push({category:item.category,status:item.eligible?'eligible':'retained',reason:item.reason,logicalBytes:item.bytes,files:item.files});
 }
 for(const row of rows)if(row.state!=='ready'){result.pending.resources++;result.pending.logicalBytes+=row.bytes;result.items.push({category:row.category,status:'pending',reason:row.state,logicalBytes:row.bytes,files:row.files,retryAt:row.retry_at?new Date(row.retry_at).toISOString():null});}
 result.items.sort((a,b)=>Number(b.status==='pending')-Number(a.status==='pending')||b.logicalBytes-a.logicalBytes);result.totalItems=result.items.length;result.items=result.items.slice(0,20);
 for(const run of db.prepare('SELECT g.report FROM storage_gc_runs g JOIN roots h ON h.id=g.root WHERE h.instance=? ORDER BY completed_at DESC LIMIT 50').all(location.instanceId)){
  const report=JSON.parse(run.report);for(const item of report.items||[])if(item.ownerId===ownerId&&result.recent.length<20)result.recent.push({category:item.category,status:item.status,reason:item.reason||null,unlinkedBytes:item.unlinkedBytes||0,deletedFiles:item.deletedFiles||0,completedAt:report.completedAt});
 }
 return result;
}
