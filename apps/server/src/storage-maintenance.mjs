import { resolve, relative, isAbsolute } from 'node:path';
import { storageLocation } from './storage-governance.mjs';
import { openStorageLedger } from './storage-ledger.mjs';
import { StorageResources } from './storage-resources.mjs';
import { collectStorageResources } from './storage-gc.mjs';
import { resolveStorageRetention } from './storage-retention.mjs';
import { onStorageMaintenanceRequest } from './storage-maintenance-events.mjs';
import { discoverStorageRoots, insideStoragePath, storagePathKey } from './storage-roots.mjs';
import { storagePathHints } from './storage-paths.mjs';

const inside = (base, path) => { const rel = relative(base, path); return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..\\') && !rel.startsWith('../'); };
const same = (a,b) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;

/** Existing registered roots only. Startup never initializes or re-creates removed state. */
export async function sweepStorageMaintenance(path, { reason = 'periodic', signal, afterRoot = '', maxRoots = 4, maxDurationMs = 5000 } = {}) {
  if (!Number.isSafeInteger(maxRoots) || maxRoots < 1 || maxRoots > 32 || !Number.isSafeInteger(maxDurationMs) || maxDurationMs < 1 || maxDurationMs > 60000) throw Error('自动维护批次参数无效');
  path=resolve(path);
  const started=performance.now(), reports=[];
  const discovery=await discoverStorageRoots(path,{signal}),errors=[...discovery.errors],rows=[];
  for(const location of discovery.locations){
    if(signal?.aborted||performance.now()-started>=maxDurationMs)break;
    let ledger;
    try{
      ledger=await openStorageLedger(location.directory);
      for(const root of ledger.db.prepare('SELECT * FROM roots ORDER BY id LIMIT 1024').all())if(location.scopes.some(scope=>insideStoragePath(scope,root.path)))rows.push({...root,coordinator:location.directory,cursor:storagePathKey(location.directory)+'\0'+root.id});
    }catch(error){errors.push({path:location.directory,code:error.code||'STORAGE_CONTROL_ERROR'});}finally{ledger?.close();}
  }
    rows.sort((a,b)=>a.cursor<b.cursor?-1:a.cursor>b.cursor?1:0);
    const ordered=[...rows.filter(row=>row.cursor>afterRoot),...rows.filter(row=>row.cursor<=afterRoot)];
    let cursor=afterRoot;
    for(const root of ordered.slice(0,maxRoots)) {
      if(signal?.aborted||performance.now()-started>=maxDurationMs)break;
      cursor=root.cursor;
      let ledger;
      try {
        // Shared coordinators may contain independent homes with different retention settings.
        const own=await storageLocation(root.path,{create:false});
        if(!same(own.directory,root.coordinator)){reports.push({rootId:root.id,status:'skipped',reason:'coordinator-changed'});continue;}
        ledger=await openStorageLedger(root.coordinator);
        const policy=resolveStorageRetention(own.settings);
        reports.push(await collectStorageResources(new StorageResources(ledger),root.id,{policy,signal,automatic:true,reason,maxDurationMs:Math.max(1,Math.floor(maxDurationMs-(performance.now()-started)))}));
      } catch(error) { reports.push({rootId:root.id,status:'error',reason:String(error.code||'STORAGE_MAINTENANCE_ERROR').slice(0,100)}); }
      finally{ledger?.close();}
    }
    return {status:signal?.aborted?'cancelled':errors.length?'partial':discovery.locations.length?'completed':'uninitialized',coordinator:discovery.locations[0]?.directory,
      coordinators:discovery.locations.map(item=>item.directory),reports,errors,afterRoot:cursor};
}

/** One coalesced in-process queue; persistent root claims/cooldowns coordinate other hosts' local processes. */
export class StorageMaintenance {
  constructor(path,{intervalMs=60000,debounceMs=250,sweep=sweepStorageMaintenance}={}) {
    if(!Number.isSafeInteger(intervalMs)||intervalMs<10||!Number.isSafeInteger(debounceMs)||debounceMs<0)throw Error('自动维护调度参数无效');
    this.path=resolve(path);this.intervalMs=intervalMs;this.debounceMs=debounceMs;this.sweep=sweep;
    this.pending=new Set();this.controller=new AbortController();this.stopped=false;this.afterRoot='';this.last=null;this.running=null;this.started=false;
  }
  start() {
    if(this.started||this.stopped)return;this.started=true;
    this.unsubscribe=onStorageMaintenanceRequest(event=>{
      if(event.path&&storagePathHints(this.path).some(path=>inside(path,resolve(event.path))||inside(resolve(event.path),path))||event.coordinator&&(this.coordinators||[]).some(directory=>same(resolve(event.coordinator),directory)))this.request(event.reason);
    });
    this.timer=setInterval(()=>this.request('periodic'),this.intervalMs);this.timer.unref();
    this.request('startup');
  }
  request(reason) {
    if(this.stopped)return;
    this.pending.add(reason);
    if(this.running||this.debounce)return;
    this.debounce=setTimeout(()=>{this.debounce=null;void this.drain();},this.debounceMs);this.debounce.unref();
  }
  async drain() {
    if(this.running)return this.running;
    clearTimeout(this.debounce);this.debounce=null;
    if(this.stopped||!this.pending.size)return;
    const reason=['pressure','resource-uninstalled','task-ended','resource-released','startup','periodic'].find(value=>this.pending.has(value));
    this.pending.clear();
    this.running=(async()=>{
      try {
        this.last=await this.sweep(this.path,{reason,signal:this.controller.signal,afterRoot:this.afterRoot});
        this.afterRoot=this.last.afterRoot||this.afterRoot;this.coordinators=this.last.coordinators||this.coordinators;
      } catch(error) {this.last={status:'error',reason:String(error.code||'STORAGE_MAINTENANCE_ERROR').slice(0,100)};}
      finally {this.running=null;if(this.pending.size&&!this.stopped)this.request('periodic');}
      return this.last;
    })();
    return this.running;
  }
  async close() {
    this.stopped=true;this.unsubscribe?.();clearInterval(this.timer);clearTimeout(this.debounce);this.pending.clear();this.controller.abort();
    await this.running;
  }
}
