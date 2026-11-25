import {createHash,randomUUID} from 'node:crypto';
import {join,resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {existsSync} from 'node:fs';
import {mkdir,lstat,readdir,rm,rmdir,open} from './guarded-fs.mjs';
import {safeStorageDirectory} from './storage-ledger.mjs';
import {inspectStorage} from './storage-inventory.mjs';
import {reserveOwnedDirectoriesWrite} from './storage-owned-write.mjs';
import {createExecutionStorage,listExecutionStorage} from './storage-execution.mjs';
import {recoverBrowserProcesses} from './browser-process-proof.mjs';
import {storageLocation} from './storage-governance.mjs';
import {resolveStorageBudget} from './storage-budget.mjs';

const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const changed=()=>Object.assign(Error('浏览器存储目录身份已变化，保留文件等待核对'),{code:'STORAGE_ROOT_CHANGED'});
const identity=async path=>{await safeStorageDirectory(path);const value=await lstat(path,{bigint:true});return String(value.dev)+':'+String(value.ino);};
const maxBytes=64*1024*1024,chunk=262144;

async function removeEmptyDirectory(path,verify){
  // Windows may retain a delete-pending child entry after DownloadItem.done.
  // Retry empty-directory removal with fresh identity checks on every attempt.
  for(let attempt=0;;attempt++){
    await verify().catch(error=>{if(error.code==='ENOENT')throw changed();throw error;});
    try{await rmdir(path);return;}catch(error){
      if(attempt>=9||!['ENOTEMPTY','EBUSY','EPERM'].includes(error.code))throw error;
      await delay(25*(attempt+1));
    }
  }
}

/** Each Chromium download has an independent atomic reservation. The caller
 * pauses DownloadItem before admission and supplies its terminal-event proof. */
export class BrowserStorage {
  constructor(home,{producer,sessionDataRoot=home}={}){
    this.home=resolve(home);this.sessionDataRoot=resolve(sessionDataRoot);this.producer=producer;this.pending=new Set();this.recovered=new Map();this.profileGuards=new Map();
  }
  profilePath(profile){
    if(!/^[a-f0-9]{64}$/.test(profile))throw changed();
    const legacy=join(this.sessionDataRoot,'Partitions','zelos-browser-'+profile);
    return existsSync(legacy)?legacy:join(this.sessionDataRoot,'bp',profile);
  }
  downloadPaths(scope,profile){
    if(!/^[a-f0-9]{64}$/.test(profile))throw changed();
    const account=join(this.home,'cache','browser-downloads',profile),root=join(account,digest([scope.workspaceId,scope.taskId]).slice(0,24));return {account,root};
  }
  reserveDownload(scope,profile,request){const {root,account}=this.downloadPaths(scope,profile);return reserveOwnedDirectoriesWrite(this.home,scope,{targetRoot:root,accountPaths:[account],workspacePaths:[root],taskPaths:[root],...request});}
  recover(){return this.recovery??=this.reconcile().finally(()=>{this.recovery=undefined;});}
  async reconcile(){
    const records=(await Promise.all(['browser-page','browser-download','browser-profile'].map(kind=>listExecutionStorage(this.home,{kind})))).flat();
    const stopped=new Set(),pages=new Map();
    for(const record of records){
      const ext=record.external,context=ext.context;
      // Earlier downloads remain charged through their known scope paths. Their
      // producer was not recorded; retain them for an explicit ownership audit.
      if(!context?.producer)continue;
      // Several desktop homes can share the coordinator. Reconcile only this
      // Electron session root; other homes retain their own process authority.
      if(typeof context.producer.userData!=='string'||resolve(context.producer.userData).toLowerCase()!==this.sessionDataRoot.toLowerCase())continue;
      if(context.producer.pid===this.producer?.pid&&context.producer.started===this.producer?.started)continue;
      if(context.producer.backend!=='windows-chromium-processes')throw changed();
      const producerKey=JSON.stringify(context.producer),stop=async()=>{if(!stopped.has(producerKey)){await recoverBrowserProcesses(context.producer,this.sessionDataRoot);stopped.add(producerKey);}};
      let held=this.recovered.get(record.operationId);
      if(ext.kind==='browser-profile'){
        const path=this.profilePath(context.profile);
        if(resolve(ext.path)!==path||!record.scope.ownerId||record.scope.workspaceId||record.scope.taskId)throw changed();
        if(!held){held=await createExecutionStorage(this.home,{...ext,root:path,scope:record.scope},{record,reserve:request=>this.reserveProfile(record.scope,path,request)});this.recovered.set(record.operationId,held);}
        await held.stop(stop,'failed');
      }else{
        const {root}=this.downloadPaths(record.scope,context.profile),parts=context.directory?.slice(root.length+1);
        if(context.directory!==join(root,parts||'')||!/^[a-f0-9-]{36}$/.test(parts)||await identity(context.directory)!==context.directoryIdentity||
          ext.path!==(ext.kind==='browser-page'?context.directory:join(context.directory,ext.key))||await identity(ext.path)!==ext.identity)throw changed();
        if(!held){held=await this.reserveDownload(record.scope,context.profile,{bytes:0,files:0,operationId:record.operationId,writer:'external',external:ext,resume:true});this.recovered.set(record.operationId,held);}
        await stop();
        // Settle download children before removing their page. This also cleans
        // paused/rejected Chromium files covered only by the page record.
        pages.set(context.directory,{record,held});
        if(ext.kind==='browser-page')continue;
        await this.cleanDirectory(ext.path,ext.identity);await held.finish({actualBytes:0,actualFiles:0,outcome:'failed',keepOnError:true});
        this.recovered.delete(record.operationId);await rmdir(ext.path);
      }
      if(ext.kind==='browser-profile')this.recovered.delete(record.operationId);
    }
    for(const [directory] of pages){
      const record=records.find(row=>row.external.kind==='browser-page'&&row.external.path===directory);
      if(!record)continue;const held=this.recovered.get(record.operationId);if(!held)continue;
      await this.cleanDirectory(directory,record.external.identity);await held.finish({actualBytes:0,actualFiles:0,outcome:'failed',keepOnError:true});
      this.recovered.delete(record.operationId);await rmdir(directory);
    }
  }
  async cleanDirectory(path,expected){
    if(await identity(path)!==expected)throw changed();
    for(const name of await readdir(path))await rm(join(path,name),{recursive:true,force:true,maxRetries:3});
    if(await identity(path)!==expected)throw changed();
  }
  reserveProfile(scope,path,{taskRoot,...request}){return reserveOwnedDirectoriesWrite(this.home,scope,{targetRoot:path,accountPaths:[path],...request});}
  async prepareProfile(scope,profile,onViolation){
    if(this.profileGuards.has(profile))return this.profileGuards.get(profile);
    const path=this.profilePath(profile),accountScope={ownerId:scope.ownerId};await safeStorageDirectory(path,{create:true});
    const expected=await identity(path),policy=resolveStorageBudget((await storageLocation(this.home)).settings,accountScope);
    const scan=async()=>{
      if(await identity(path)!==expected)throw changed();
      let value;
      for(let attempt=0;attempt<3;attempt++){
        if(await identity(path)!==expected)throw changed();
        value=await inspectStorage(path,{kind:'development',countLinks:true,maxEntries:50000,timeoutMs:5000});
        if(value.status==='complete'||value.stopReason||value.errors.some(error=>error.code!=='ENOENT')||value.skipped.some(item=>!['directory-changed-during-scan','directory-changed'].includes(item.reason)))break;
        if(attempt<2)await delay(50);
      }
      if(value.status!=='complete'||value.skipped.length)throw Object.assign(Error('浏览器资料用量测量待恢复'),{code:'STORAGE_MEASUREMENT_INCOMPLETE'});
      if(policy.limits.browserProfileMiB!==null&&value.uniqueFileBytes>policy.limits.browserProfileMiB*1048576||policy.limits.browserProfileFiles!==null&&value.files>policy.limits.browserProfileFiles)
        throw Object.assign(Error('浏览器资料达到预算，已暂停写入；请释放空间或调整预算后重启应用'),{code:'STORAGE_BUDGET_EXCEEDED'});
      return value;
    };
    await scan();
    const guard=await createExecutionStorage(this.home,{key:'profile-'+profile,name:profile,root:path,scope:accountScope,kind:'browser-profile',context:{profile,producer:this.producer}},
      {reserve:request=>this.reserveProfile(accountScope,path,request),chunkBytes:262144,chunkFiles:16});
    let pending,failed,timer;
    const check=()=>pending??=(async()=>{if(failed)throw failed;let error;try{await scan();}catch(cause){error=cause;}try{await guard.check();}catch(cause){error??=cause;}if(error)throw error;})().catch(error=>{
      if(!failed){failed=error;clearInterval(timer);void Promise.resolve().then(()=>onViolation(error)).catch(()=>{});}throw error;
    }).finally(()=>{pending=undefined;});
    timer=setInterval(()=>void check().catch(()=>{}),1000);timer.unref();
    const entry={path,check,async abandon(){clearInterval(timer);await pending?.catch(()=>{});await guard.abandon();}};
    this.profileGuards.set(profile,entry);return entry;
  }
  async dispose(){for(const guard of [...this.profileGuards.values(),...this.recovered.values()])await guard.abandon();this.profileGuards.clear();this.recovered.clear();}
  async prepare(scope,profile){
    const home=this.home;
    const {ownerId,workspaceId,taskId}=scope,budgetScope={ownerId,workspaceId,taskId};
    if(!/^[a-f0-9]{64}$/.test(profile))throw changed();
    const account=join(this.home,'cache','browser-downloads',profile),root=join(account,digest([workspaceId,taskId]).slice(0,24));
    await safeStorageDirectory(root,{create:true});
    const pageId=randomUUID(),directory=join(root,pageId);await mkdir(directory);const directoryIdentity=await identity(directory);
    const context={host:'electron-main',directory,directoryIdentity,profile,...this.producer?{producer:this.producer}:{}};
    let pageReservation;
    if(this.producer)try{pageReservation=await this.reserveDownload(budgetScope,profile,{bytes:0,files:0,operationId:'browser-page:'+pageId,writer:'external',
      external:{kind:'browser-page',key:pageId,name:pageId,path:directory,identity:directoryIdentity,context}});}catch(error){await rmdir(directory);throw error;}
    const downloads=new Map(),verify=async()=>{if(await identity(directory)!==directoryIdentity)throw changed();};
    const remove=async item=>{
      if(item.removed)return;
      item.closing=true;clearInterval(item.timer);await item.checking?.catch(()=>{});
      await item.verify();
      for(const name of await readdir(item.target))await rm(join(item.target,name),{recursive:true,force:true,maxRetries:3});
      await item.verify();
      if(item.reservation&&!item.settled){await item.reservation.finish({actualBytes:0,actualFiles:0,keepOnError:true});item.settled=true;item.reservation.signal.removeEventListener('abort',item.abort);}
      await removeEmptyDirectory(item.target,item.verify);item.removed=true;
    };
    let stopped=false,ending=false,finishing;
    const entry={directory,
      async admit(id,total,cancel){
        if(ending||downloads.has(id)||!/^[a-f0-9-]{36}$/.test(id))throw changed();
        // Chromium may create its save directory before the paused callback's
        // asynchronous admission resumes. Validate that directory either way.
        await verify();const target=join(directory,id);await mkdir(target,{recursive:true});const targetIdentity=await identity(target);
        const item={target,reservation:null,done:false,checking:undefined,timer:undefined,closing:false};downloads.set(id,item);
        item.verify=async()=>{await verify();if(await identity(target)!==targetIdentity)throw changed();};
        // Chromium can create its temporary file while paused. Retain the
        // directory even on rejected admission; discard follows DownloadItem.done.
        if(!Number.isSafeInteger(total)||total<0||total>maxBytes)throw Object.assign(Error('下载超过 64 MiB'),{code:'STORAGE_WRITE_LIMIT'});
        item.reservation=await reserveOwnedDirectoriesWrite(home,budgetScope,{targetRoot:root,accountPaths:[account],workspacePaths:[root],taskPaths:[root],
          bytes:total||chunk,files:2,operationId:'browser-download:'+id,writer:'external',
          external:{kind:'browser-download',key:id,name:id,path:target,identity:targetIdentity,context}});
        item.check=()=>item.checking??=(async()=>{
          if(item.closing)return;await item.verify();
          let actual;
          for(let attempt=0;attempt<3;attempt++){
            await item.verify();actual=await inspectStorage(target,{kind:'development',maxEntries:16,timeoutMs:2000,countLinks:true});
            if(actual.status==='complete'||actual.stopReason||actual.skipped.length||!actual.errors.length||actual.errors.some(error=>error.code!=='ENOENT'))break;
            // A .crdownload rename can race a directory listing.
            if(attempt<2)await delay(20);
          }
          if(actual.status!=='complete'||actual.skipped.length)throw changed();
          let admission;
          try{if(actual.bytes>maxBytes||total>0&&(actual.bytes>total||item.done&&actual.bytes!==total))throw Object.assign(Error('下载大小与声明不符或超过 64 MiB'),{code:'STORAGE_WRITE_LIMIT'});
            if(!total)await item.reservation.ensure(Math.min(maxBytes,actual.bytes+(item.done?0:chunk)),Math.max(2,actual.files));
          }catch(error){admission=error;}
          try{await item.reservation.observe({actualBytes:actual.bytes,actualFiles:actual.files});}catch(error){admission||=error;}
          if(admission)throw admission;await item.reservation.check();
        })().finally(()=>{item.checking=undefined;});
        const abort=()=>cancel(item.reservation.signal.reason);item.reservation.signal.addEventListener('abort',abort,{once:true});item.abort=abort;
        item.timer=setInterval(()=>{void item.check().catch(cancel);},1000);item.timer.unref();
        if(ending)throw Error('浏览器页面已关闭');
        await item.reservation.check();
        return {path:join(target,'payload'),check:item.check,complete:async()=>{
          item.done=true;clearInterval(item.timer);await item.checking;await item.check();
          const value=await lstat(join(target,'payload'),{bigint:true});
          if(!value.isFile()||value.isSymbolicLink()||value.nlink!==1n)throw changed();item.completed=value;
        }};
      },
      async discard(id){const item=downloads.get(id);if(item)await remove(item);},
      async read(id){
        const item=downloads.get(id);if(!item?.completed||item.closing)throw changed();await item.check();await item.verify();
        const path=join(item.target,'payload'),before=await lstat(path,{bigint:true});
        if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1n||before.size>BigInt(maxBytes))throw changed();
        if(['dev','ino','size','mtimeNs'].some(key=>before[key]!==item.completed[key]))throw changed();
        const file=await open(path,'r');try{const actual=await file.stat({bigint:true});if(actual.dev!==before.dev||actual.ino!==before.ino||actual.size!==before.size||actual.mtimeNs!==before.mtimeNs)throw changed();
          const bytes=Buffer.alloc(Number(actual.size));let count=0;while(count<bytes.length){const part=await file.read(bytes,count,bytes.length-count,count);if(!part.bytesRead)throw changed();count+=part.bytesRead;}
          await item.verify();const after=await file.stat({bigint:true});if(after.size!==actual.size||after.mtimeNs!==actual.mtimeNs)throw changed();return bytes;
        }finally{await file.close();}
      },
      finish:(confirmStopped)=>{
        if(stopped)return Promise.resolve();ending=true;
        return finishing??=(async()=>{
          try{
            await confirmStopped();await verify();
            for(const item of downloads.values())await remove(item);
            if(pageReservation){await pageReservation.finish({actualBytes:0,actualFiles:0,keepOnError:true});pageReservation=undefined;}
            await removeEmptyDirectory(directory,verify);stopped=true;this.pending.delete(entry);
          }catch(error){this.pending.add(entry);throw error;}
        })().finally(()=>{finishing=undefined;});
      },
    };
    return entry;
  }
}
