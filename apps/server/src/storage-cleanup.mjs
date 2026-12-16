import { lstat, readdir, readFile, mkdir, writeFile, rename, rm, realpath } from 'node:fs/promises';
import { resolve, join, dirname, relative } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import lockfile from 'proper-lockfile';
import { resolveCleanupPolicy } from './storage-retention.mjs';
import { storageLocation } from './storage-governance.mjs';
import { resolveStorageBudget } from './storage-budget.mjs';
import { openStorageLedger } from './storage-ledger.mjs';
import { beginStorageMaintenance } from './storage-maintenance-coordination.mjs';
export { cleanupDefaults } from './storage-retention.mjs';
const storage=createRequire(import.meta.url)('../storage-layout.cjs');
const DAY=86400000;
const readJson=async file=>readFile(file,'utf8').then(JSON.parse).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
async function atomic(file,value){await mkdir(dirname(file),{recursive:true});const tmp=file+'.'+randomUUID()+'.tmp';try{await writeFile(tmp,JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600,flush:true});await rename(tmp,file);}finally{await rm(tmp,{force:true});}}

/** Runs under the database broker's exclusive home lock, after all clients disconnect. */
export async function cleanupStorageLocked(root, options={}) {
  root=await realpath(resolve(root));
  const layout=storage.readLayout(root);
  if(layout?.version!==3||layout.scope!=='local')return {status:'skipped',reason:'local-sqlite-required',root};
  const location=await storageLocation(root,{create:false});
  const present=await lstat(join(location.directory,'control.sqlite')).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
  if(options.dryRun&&!present)return cleanupLegacy(root,options,[]);
  const ledger=await openStorageLedger(location.directory,{readOnly:!!options.dryRun});
  let release;
  try {
    if(!options.dryRun){
      const accounting=await ledger.registerAccountingRoot(location.root,{instanceId:location.instanceId,policy:resolveStorageBudget(location.settings),widen:false});
      release=beginStorageMaintenance(ledger,accounting.id,'legacy');
      if(!release)return {status:'skipped',reason:'maintenance-busy',root};
    }
    // Every enrolled namespace belongs to the lease-aware collector, including paths recreated after collection.
    const areas=ledger.db.prepare('SELECT roots.path AS base,resource_areas.path AS path FROM resource_areas JOIN roots ON roots.id=resource_areas.root').all().map(row=>resolve(row.base,row.path));
    return await cleanupLegacy(root,options,areas);
  } finally { try{release?.();}finally{ledger.close();} }
}

async function cleanupLegacy(root,{dryRun=false,automatic=false,now=Date.now()}={},managedAreas){
  root=await realpath(resolve(root));const layout=storage.readLayout(root);
  if(layout?.version!==3||layout.scope!=='local')return {status:'skipped',reason:'local-sqlite-required',root};
  if(await readJson(join(root,'state','migration-active.json')))throw Error('存储迁移正在执行，请完成迁移后清理');
  const config=resolveCleanupPolicy((await readJson(join(root,'settings.json')))?.storage?.cleanup ?? {});
  const reportFile=join(root,'state','maintenance','cleanup.json'),previous=await readJson(reportFile);
  if(automatic&&!config.enabled)return {status:'skipped',reason:'disabled',root};
  if(automatic&&previous?.completedAt&&now-Date.parse(previous.completedAt)<config.intervalHours*3600000)return {status:'skipped',reason:'not-due',root};
  const skipped=[],candidates=[];
  const inspect=async file=>{
    const info=await lstat(file);
    if(info.isSymbolicLink()){skipped.push({path:relative(root,file),reason:'link'});return null;}
    if(info.isFile())return {bytes:info.size,files:1,mtime:info.mtimeMs};
    if(!info.isDirectory()){skipped.push({path:relative(root,file),reason:'special-file'});return null;}
    const result={bytes:0,files:0,mtime:info.mtimeMs};
    for(const name of await readdir(file)){const child=await inspect(join(file,name));if(!child)return null;result.bytes+=child.bytes;result.files+=child.files;result.mtime=Math.max(result.mtime,child.mtime);}
    return result;
  };
  // Only these regenerable areas are eligible. Downloads, runtimes, objects,
  // sessions, receipts, checkpoints, skills, plugins and backups stay durable.
  const areas=['cache/previews','cache/office-previews','cache/project-previews','logs'];
  for(const area of areas){
    const base=join(root,area);let safe=true;
    for(const part of area.split('/')){
      const parent=join(root,...area.split('/').slice(0,area.split('/').indexOf(part)+1));
      const info=await lstat(parent).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
      if(!info){safe=false;break;}if(info.isSymbolicLink()||!info.isDirectory()){skipped.push({path:relative(root,parent),reason:'unsafe-parent'});safe=false;break;}
    }
    if(!safe)continue;
    const kind=area==='logs'?'log':'cache',units=[];
    for(const name of await readdir(base)){
      if(kind==='log'&&(!/\.(log|log\.\d+|log\.gz|jsonl)$/.test(name)||name==='database-worker.log'))continue;
      const file=join(base,name);
      if(managedAreas.some(managed=>storage.inside(managed,file)||storage.inside(file,managed))){skipped.push({path:relative(root,file),reason:'registered-area'});continue;}
      const info=await inspect(file);if(!info)continue;
      units.push({path:relative(root,file),kind,...info});
    }
    units.sort((a,b)=>a.mtime-b.mtime);
    let retained=units.reduce((n,u)=>n+u.bytes,0);
    for(const unit of units){
      const expired=now-unit.mtime>=config[kind==='log'?'logDays':'cacheDays']*DAY;
      const pressure=retained>config[kind==='log'?'logMaxMiB':'cacheMaxMiB']*1024*1024;
      // A full day of inactivity also protects recently produced cache/log files.
      if(now-unit.mtime<DAY||(!expired&&!pressure))continue;
      candidates.push({...unit,reason:expired?'expired':'size-limit'});retained-=unit.bytes;
    }
  }
  const report={version:1,status:dryRun?'planned':'completed',automatic,root,config,startedAt:new Date(now).toISOString(),candidates,skipped,files:candidates.reduce((n,c)=>n+c.files,0),bytes:candidates.reduce((n,c)=>n+c.bytes,0),completedAt:null};
  if(dryRun)return report;
  for(const candidate of candidates){
    const file=resolve(root,candidate.path);
    if(file===root||!storage.inside(root,file)||!areas.some(area=>storage.inside(resolve(root,area),file)))throw Error('清理路径超出缓存与日志区域');
    // Recheck parent links and the complete unit immediately before deletion.
    let parent=dirname(file);while(parent!==root){if((await lstat(parent)).isSymbolicLink())throw Error('清理目录已发生变化');parent=dirname(parent);}
    const current=await inspect(file);
    if(!current||current.mtime!==candidate.mtime||current.bytes!==candidate.bytes||current.files!==candidate.files)throw Error('缓存仍在变化，已停止清理');
    await rm(file,{recursive:true});
  }
  report.completedAt=new Date().toISOString();await atomic(reportFile,report);return report;
}

export async function cleanupStorage(root,options={}){
  root=await realpath(resolve(root));const state=join(root,'state');const releases=[];
  try{
    releases.push(await lockfile.lock(state,{lockfilePath:join(state,'.database-start.lock'),stale:30000,retries:0}));
    releases.push(await lockfile.lock(root,{lockfilePath:storage.servicePath(root,'lock'),stale:30000,retries:0}));
    return await cleanupStorageLocked(root,options);
  }catch(error){if(error.code==='ELOCKED')throw Error('本地服务或 CLI 正在使用此目录；退出后可手动清理，自动清理会在空闲时执行');throw error;}
  finally{while(releases.length)await releases.pop()();}
}
