import { lstat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { inspectStorage } from './storage-inventory.mjs';
import { storageLocation } from './storage-governance.mjs';
import { openStorageLedger, safeStorageDirectory } from './storage-ledger.mjs';
import { reserveWorkspaceWrite } from './storage-workspace.mjs';
import { resolveStorageBudget } from './storage-budget.mjs';

const failure = (code,message) => Object.assign(Error(message),{code});
const directoryIdentity = async root => { await safeStorageDirectory(root); const stat=await lstat(root,{bigint:true}); return `${stat.dev}:${stat.ino}`; };
async function measure(root, identity, excludePaths) {
  for(let attempt=0;attempt<3;attempt++) {
    if(await directoryIdentity(root)!==identity)throw failure('STORAGE_ROOT_CHANGED','执行目录身份已变化');
    const value=await inspectStorage(root,{kind:'development',countLinks:true,excludePaths,maxEntries:200000,timeoutMs:5000});
    if(value.status==='complete' && await directoryIdentity(root)===identity)return {bytes:value.uniqueFileBytes,files:value.files};
    if(attempt<2 && !value.stopReason && value.errors.every(e=>e.code==='ENOENT') && value.skipped.every(e=>e.reason==='directory-changed-during-scan')) { await delay(50); continue; }
    throw failure('STORAGE_MEASUREMENT_INCOMPLETE','执行目录用量测量待恢复，已请求停止写入');
  }
}

/** Durable records are stored with the reservation, before starting an external generation. */
export async function listExecutionStorage(dataDir,{kind='workspace'}={}) {
  const location=await storageLocation(dataDir),ledger=await openStorageLedger(location.directory);
  try {
    return ledger.db.prepare("SELECT o.* FROM operations o JOIN roots r ON r.id=o.root WHERE r.instance=? AND o.status='held' AND o.external_context IS NOT NULL").all(location.instanceId)
      .map(row=>({operationId:JSON.parse(row.id)[1],scope:JSON.parse(row.scope),external:JSON.parse(row.external_context)}))
      .filter(row=>row.external.kind===kind);
  } finally { ledger.close(); }
}

/**
 * @param {string} dataDir
 * @param {{key:string,name:string,root:string,scope:{ownerId:string,workspaceId:string,taskId?:string},kind?:string,context?:object}} identity
 * @param {{record?:any,reserve?:(request:any)=>Promise<any>,chunkBytes?:number,chunkFiles?:number}} options
 */
export async function createExecutionStorage(dataDir,{key,name,root,scope,kind='workspace',context}, {record,reserve,chunkBytes,chunkFiles=256}={}) {
  if(!/^[a-z][a-z0-9-]{0,31}$/.test(kind))throw failure('STORAGE_INVALID_REQUEST','执行预算类别无效');
  root=resolve(root);
  // Service workspaces own separately budgeted child roots. A granted desktop
  // directory has no such implicit partition: count every retained entry.
  const excludePaths=kind==='workspace'?['.zelos-tasks','.zelos/runtime/tasks']:[];
  let external=record?.external,operationId=record?.operationId;
  if(external) {
    if(external.kind!==kind||external.key!==key||external.name!==name||external.path!==root||JSON.stringify(record.scope)!==JSON.stringify(scope)||JSON.stringify(external.context)!==JSON.stringify(context))throw failure('STORAGE_OPERATION_CONFLICT','执行恢复身份不一致');
  } else {
    const identity=await directoryIdentity(root),baseline=await measure(root,identity,excludePaths);
    external={kind,key,name,path:root,identity,baseline,accounting:'directory-v1',excludePaths,...context===undefined?{}:{context}}; operationId=kind+':'+randomUUID();
  }
  const location=await storageLocation(dataDir),policy=resolveStorageBudget(location.settings,{ownerId:scope.ownerId});
  if(chunkBytes!==undefined&&(!Number.isSafeInteger(chunkBytes)||chunkBytes<1)||!Number.isSafeInteger(chunkFiles)||chunkFiles<1||chunkFiles>256)throw failure('STORAGE_INVALID_REQUEST','执行预留窗口无效');
  const chunk=chunkBytes===undefined?policy.streamChunkMiB*1048576:Math.min(chunkBytes,policy.streamChunkMiB*1048576);
  if(!record)external.allowance={bytes:chunk,files:chunkFiles,policy};
  // Both service and desktop use this monitor; only the host's trusted directory
  // admission varies. A smaller initial window lets independent volumes share
  // the same account budget without one empty log directory consuming it all.
  const reservation=await (reserve||((request)=>reserveWorkspaceWrite(dataDir,scope,request)))({taskRoot:root,bytes:chunk,files:chunkFiles,operationId,writer:'external',external,window:true,resume:Boolean(record)});
  const controller=new AbortController(),signal=AbortSignal.any([controller.signal,reservation.signal]);
  let timer,pending,closed=false,ending=false,stopping,notified=false;
  const growth = value => ({actualBytes:Math.max(0,value.bytes-external.baseline.bytes),actualFiles:Math.max(0,value.files-external.baseline.files)});
  const sample = () => external.accounting==='directory-v1' ? reservation.sampleDirectory({afterExit:ending}) : measure(root,external.identity,excludePaths).then(growth);
  const check = () => {
    if(closed||ending)return Promise.resolve();
    if(pending)return pending;
    pending=(async()=>{
      signal.throwIfAborted();
      const actual=await sample();
      // Reserve the next bounded window before publishing this observation. If the
      // writer crossed the available allowance between samples, observe still records it.
      let admission;
      try {await reservation.ensure(actual.actualBytes+chunk,actual.actualFiles+chunkFiles,{window:true});}catch(error){admission=error;}
      if(external.accounting!=='directory-v1')try {await reservation.observe(actual);}catch(error){admission ||= error;}
      await reservation.check();
      if(admission)throw admission;
    })().catch(error=>{controller.abort(error);throw error;}).finally(()=>{pending=null;});
    return pending;
  };
  const halt=async()=>{ending=true;clearInterval(timer);await pending?.catch(()=>{});};
  return {
    external,operationId,scope,signal,check,
    start(onViolation) {
      if(timer||closed||ending)return;
      const tick=()=>{void check().catch(error=>{if(!notified){notified=true;void Promise.resolve().then(()=>onViolation(error)).catch(()=>{});}});};
      timer=setInterval(tick,2000);timer.unref();
    },
    // The executor's callback must await confirmed generation removal/process-tree exit.
    stop(remove,outcome='completed') {
      if(stopping)return stopping;
      stopping=(async()=>{
        if(closed)return;
        await halt();
        controller.abort(failure('STORAGE_EXECUTION_STOPPED','执行环境已请求停止，文件已保留'));
        await remove();
        if(kind==='desktop-process')await reservation.settlePrivateAttachments();
        const actual=await sample();
        await reservation.finish({...actual,outcome,keepOnError:true});closed=true;
      })().finally(()=>{stopping=null;});
      return stopping;
    },
    async detach(pause) {
      if(closed)return;
      await halt(); await pause();
      await reservation.detach();closed=true;
    },
    async abandon() { if(closed)return;await halt();await reservation.abandon();closed=true; },
  };
}
