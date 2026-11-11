import {createHash,randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {mkdir,open,lstat,realpath,readdir,readFile,unlink,rmdir,createReadStream} from './guarded-fs.mjs';
import {dirname,join,relative,resolve,isAbsolute,sep} from 'node:path';
import {workspacePath} from './workspace.js';
import {reserveStorageWrite} from './storage-governance.mjs';
import {safeStorageDirectory} from './storage-ledger.mjs';
import {writeImmutableStorageFile,replaceStorageFile} from './storage-writes.mjs';
import {preparationLock} from './resource-preparation.mjs';
import {storageWriteError,StorageWriteError} from './storage-errors.mjs';

export type CheckpointStorageBudget=(destination:'history'|'workspace',request:{bytes:number;files:number;signal?:AbortSignal})=>ReturnType<typeof reserveStorageWrite>;

type File = {path:string;hash:string;size:number;mode:number};
type Manifest = {version:1;id:string;created:string;label:string;root:string;files:File[];directories:string[];skipped:string[]};
export type FileCheckpoint = {id:string;created:string;label:string;files:number;bytes:number;skipped:number};
type Change = {path:string;kind:'added'|'removed'|'modified';before?:File;after?:File};
const excluded = new Set(['.git','node_modules','.venv','__pycache__','.npm-cache']);
const hash = (value:string|Buffer)=>createHash('sha256').update(value).digest('hex');
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const summary=(manifest:Manifest):FileCheckpoint=>({id:manifest.id,created:manifest.created,label:manifest.label,files:manifest.files.length,bytes:manifest.files.reduce((sum,file)=>sum+file.size,0),skipped:manifest.skipped.length});
const digest=(manifest:Manifest)=>hash(JSON.stringify([manifest.root,manifest.files,manifest.directories,manifest.skipped]));
const missing=(error:any)=>{if(error.code!=='ENOENT')throw error;return undefined;};
function validatePath(path:string){const parts=typeof path==='string'?path.split('/'):[];if(!parts.length||parts.some(part=>!part||part==='.'||part==='..'||/[\\:\x00-\x1f]/.test(part)||excluded.has(part)||part.startsWith('.zelos-checkpoint-'))||parts[0]==='input')throw Error('检查点包含无效文件路径');}
async function transfer(path:string,target?:Awaited<ReturnType<typeof open>>,signal?:AbortSignal){const source=await open(path,constants.O_RDONLY|(constants.O_NOFOLLOW||0));try{if(!(await source.stat()).isFile())throw Error('检查点文件类型无效');const digest=createHash('sha256'),buffer=Buffer.alloc(256*1024);let size=0;while(true){signal?.throwIfAborted();const part=await source.read(buffer,0,buffer.length,null);if(!part.bytesRead)break;const chunk=buffer.subarray(0,part.bytesRead);digest.update(chunk);size+=part.bytesRead;if(target)await target.writeFile(chunk);}return {hash:digest.digest('hex'),size};}finally{await source.close();}}

/** Content-addressed workspace history, stored outside the exposed directory.
 * Each restore has a durable undo snapshot and journal. No Git commands, shell,
 * recursive workspace deletion, symlink following, or dependency rollback. */
export class FileCheckpoints {
 constructor(private root:string,private storage:string,private identityKey?:string,private budget?:CheckpointStorageBudget,private onEffect?:()=>void){}
 private reserve(destination:'history'|'workspace',bytes:number,files:number,signal?:AbortSignal){return this.budget?this.budget(destination,{bytes,files,signal}):reserveStorageWrite(destination==='history'?this.storage:this.root,{bytes,files,signal});}
 private async locked<T>(signal:AbortSignal|undefined,run:()=>Promise<T>){await this.identity();await safeStorageDirectory(this.storage,{create:true});const release=await preparationLock(this.storage,join(this.storage,'.checkpoint.lock'),signal);try{return await run();}finally{await release();}}
 private async identity(){
  const root=await realpath(this.root),from=relative(root,resolve(this.storage)),to=relative(resolve(this.storage),root);
  if(!from||!to||(!from.startsWith('..'+sep)&&!isAbsolute(from))||(!to.startsWith('..'+sep)&&!isAbsolute(to)))throw Error('检查点存储不能与工作目录重叠');
  if((await lstat(this.root)).isSymbolicLink()||resolve(root).toLowerCase()!==resolve(this.root).toLowerCase())throw Error('工作目录位置已变化，请重新授权');
  return hash(this.identityKey||(process.platform==='win32'?root.toLowerCase():root));
 }
 private async json(path:string,value:unknown){return replaceStorageFile(this.storage,path,Buffer.from(JSON.stringify(value)));}
 private blob(value:string){if(!/^[a-f0-9]{64}$/.test(value))throw Error('检查点内容标识无效');return join(this.storage,'blobs',value.slice(0,2),value);}
 private async stored(path:string){await safeStorageDirectory(dirname(path));const info=await lstat(path);if(!info.isFile()||info.isSymbolicLink()||info.nlink!==1)throw Error('检查点存储文件类型无效');return info;}
 private async readHistory(path:string){await this.stored(path);return readFile(path,'utf8');}
 private async manifest(id:string){
  if(!uuid.test(id))throw Error('检查点标识无效');
  const manifest:Manifest=JSON.parse(await this.readHistory(join(this.storage,'manifests',id+'.json')));
  if(manifest.version!==1||manifest.id!==id||manifest.root!==await this.identity()||!Array.isArray(manifest.files)||!Array.isArray(manifest.directories)||!Array.isArray(manifest.skipped))throw Error('检查点不属于当前工作目录');
  const seen=new Set<string>();
  for(const file of manifest.files){this.blob(file.hash);validatePath(file.path);const key=process.platform==='win32'?file.path.toLowerCase():file.path;if(seen.has(key))throw Error('检查点存在重复文件');seen.add(key);if(!Number.isSafeInteger(file.size)||file.size<0||!Number.isSafeInteger(file.mode)||file.mode<0||file.mode>0o777)throw Error('检查点文件信息无效');}
  for(const path of manifest.directories)validatePath(path);
  return manifest;
 }
 private async scan(signal?:AbortSignal):Promise<Manifest>{
  const root=await this.identity(),files:File[]=[],directories:string[]=[],skipped:string[]=[];
  const scan=async(prefix='')=>{
   signal?.throwIfAborted();
   const path=prefix?await workspacePath(this.root,prefix):this.root;
   for(const entry of (await readdir(path,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){
    signal?.throwIfAborted();const name=prefix?prefix+'/'+entry.name:entry.name;
    if(excluded.has(entry.name)||!prefix&&entry.name==='input'||entry.name.startsWith('.zelos-checkpoint-'))continue;
    if(entry.isSymbolicLink()){skipped.push(name);continue;}
    if(entry.isDirectory()){directories.push(name);await scan(name);continue;}
    if(!entry.isFile()){skipped.push(name);continue;}
    const source=await workspacePath(this.root,name),handle=await open(source,constants.O_RDONLY|(constants.O_NOFOLLOW||0));
    const digest=createHash('sha256');let size=0;
    try{
     const before=await handle.stat();if(!before.isFile())throw Error('文件类型发生变化：'+name);
     const buffer=Buffer.alloc(256*1024);
     while(true){signal?.throwIfAborted();const part=await handle.read(buffer,0,buffer.length,null);if(!part.bytesRead)break;const chunk=buffer.subarray(0,part.bytesRead);digest.update(chunk);size+=part.bytesRead;}
     const after=await handle.stat(),current=await lstat(source);
     if(before.ino!==current.ino||before.size!==size||after.size!==size||before.mtimeMs!==after.mtimeMs||before.mtimeMs!==current.mtimeMs)throw Error('文件在创建检查点时发生变化，请重试：'+name);
     const value=digest.digest('hex');files.push({path:name,hash:value,size,mode:before.mode&0o777});
    }finally{await handle.close();}
   }
  };
  await scan();if(await this.identity()!==root)throw Error('工作目录位置已变化');
  return {version:1,id:randomUUID(),created:new Date().toISOString(),label:'',root,files:files.sort((a,b)=>a.path.localeCompare(b.path)),directories:directories.sort(),skipped:skipped.sort()};
 }
 async capture(label:string,id:string=randomUUID(),signal?:AbortSignal){
  return this.locked(signal,()=>this.captureUnlocked(label,id,signal));
 }
 private async captureUnlocked(label:string,id:string,signal?:AbortSignal,undo=false){
  if(!uuid.test(id))throw Error('检查点标识无效');
  const existing=await this.readHistory(join(this.storage,'manifests',id+'.json')).catch(missing);if(existing)return summary(await this.manifest(id));
  const manifest=await this.scan(signal);
  manifest.id=id;manifest.label=label.trim().slice(0,120)||'文件检查点';
  const encoded=Buffer.from(JSON.stringify(manifest)),unique=[...new Map(manifest.files.map(file=>[file.hash,file])).values()],missingFiles:File[]=[];
  for(const file of unique){
    const path=this.blob(file.hash),info=await this.stored(path).catch(missing);
    if(!info){missingFiles.push(file);continue;}
    if(!info.isFile()||info.isSymbolicLink()||info.nlink!==1||info.size!==file.size||(await transfer(path,undefined,signal)).hash!==file.hash)throw Error('检查点文件已损坏');
  }
  const total=missingFiles.reduce((size,file)=>size+file.size,encoded.length);
  const reservation=await this.reserve('history',total,missingFiles.length+1,signal),created:{path:string;hash:string;size:number}[]=[];
  let completed=false,cleanupFailed=false;
  try{
    for(const file of missingFiles){
      await reservation.check();
      const source=await workspacePath(this.root,file.path);
      if(!undo)this.onEffect?.();
      const value=await writeImmutableStorageFile(this.storage,this.blob(file.hash),()=>createReadStream(source,{highWaterMark:256*1024,signal:reservation.signal}),{sourceBytes:file.size,expectedHash:file.hash,signal:reservation.signal});
      if(value.created)created.push(value);
      await reservation.observe({actualBytes:created.reduce((size,file)=>size+file.size,0),actualFiles:created.length});
    }
    if(digest(manifest)!==digest(await this.scan(reservation.signal)))throw Error('工作目录在创建检查点时发生变化，请重试');
    await reservation.check();
    if(!undo)this.onEffect?.();
    const value=await writeImmutableStorageFile(this.storage,join(this.storage,'manifests',id+'.json'),encoded,{signal:reservation.signal});
    if(value.created)created.push(value);
    await reservation.observe({actualBytes:created.reduce((size,file)=>size+file.size,0),actualFiles:created.length});
    completed=true;return summary(manifest);
  }catch(error:any){
    cleanupFailed=!!error.storageCleanupRequired;
    for(const file of created.reverse())try{if((await transfer(file.path)).hash!==file.hash)throw Error('清理前检查点已变化');await unlink(file.path);}catch(failure:any){if(failure.code!=='ENOENT')cleanupFailed=true;}
    throw storageWriteError(error);
  }finally{
    if(cleanupFailed)await reservation.abandon();
    else await reservation.finish({actualBytes:completed?created.reduce((size,file)=>size+file.size,0):0,actualFiles:completed?created.length:0,outcome:completed?'completed':reservation.signal.aborted?'cancelled':'failed'});
  }
 }
 private changes(before:Manifest,after:Manifest):Change[]{
  const left=new Map(before.files.map(file=>[file.path,file])),right=new Map(after.files.map(file=>[file.path,file]));
  return [...new Set([...left.keys(),...right.keys()])].sort().flatMap(path=>{
   const before=left.get(path),after=right.get(path);if(before?.hash===after?.hash&&before?.mode===after?.mode)return [];
   return [{path,kind:!before?'added':!after?'removed':'modified',before,after}];
  });
 }
 async preview(id:string,signal?:AbortSignal){
  const target=await this.manifest(id),current=await this.scan(signal),changes=this.changes(current,target);
  return {checkpoint:summary(target),version:digest(current),changes:changes.map(({path,kind,before,after})=>({path,kind,beforeSize:before?.size,afterSize:after?.size})),directoriesChanged:JSON.stringify(current.directories)!==JSON.stringify(target.directories)};
 }
 private async apply(before:Manifest,after:Manifest,signal?:AbortSignal,onProgress?:(bytes:number,files:number)=>Promise<void>){
  const changes=this.changes(before,after),targetDirectories=new Set(after.directories);
  // Validate every stored blob before touching any workspace file.
  if(JSON.stringify(before.skipped)!==JSON.stringify(after.skipped))throw Error('符号链接或特殊文件发生变化，请先核对后再恢复');
  for(const change of changes)if(change.after){const path=this.blob(change.after.hash);await this.stored(path);const blob=await transfer(path,undefined,signal);if(blob.hash!==change.after.hash||blob.size!==change.after.size)throw Error('检查点文件已损坏：'+change.path);}
  if(digest(await this.scan(signal))!==digest(before))throw Error('文件在恢复前发生变化，请重新预览');
  const unchanged=async(change:Change)=>{const path=await workspacePath(this.root,change.path),stat=await lstat(path).catch(missing);if(!change.before){if(stat)throw Error('文件在恢复期间发生变化：'+change.path);return;}if(!stat?.isFile()||(stat.mode&0o777)!==change.before.mode||(await transfer(path,undefined,signal)).hash!==change.before.hash)throw Error('文件在恢复期间发生变化：'+change.path);};
  for(const change of changes.filter(change=>!change.after)){signal?.throwIfAborted();await unchanged(change);await unlink(await workspacePath(this.root,change.path));await onProgress?.(-change.before!.size,-1);}
  for(const directory of before.directories.filter(path=>!targetDirectories.has(path)).sort((a,b)=>b.split('/').length-a.split('/').length)){
   signal?.throwIfAborted();await rmdir(await workspacePath(this.root,directory)).catch(error=>{if(!['ENOENT','ENOTEMPTY','EEXIST'].includes(error.code))throw error;});
  }
  for(const directory of [...after.directories].sort((a,b)=>a.split('/').length-b.split('/').length)){signal?.throwIfAborted();await mkdir(await workspacePath(this.root,directory),{recursive:true});}
  for(const change of changes.filter(change=>change.after)){
   signal?.throwIfAborted();const path=await workspacePath(this.root,change.path),file=change.after!;
   await replaceStorageFile(this.root,path,()=>createReadStream(this.blob(file.hash),{highWaterMark:256*1024,signal}),
    {sourceBytes:file.size,expectedHash:file.hash,signal,mode:file.mode,beforePublish:()=>unchanged(change)});
   await onProgress?.(file.size-(change.before?.size||0),change.before?0:1);
  }
 }
 async restore(id:string,version:string,operationId:string,signal?:AbortSignal){
  return this.locked(signal,()=>this.restoreUnlocked(id,version,operationId,signal));
 }
 private async restoreUnlocked(id:string,version:string,operationId:string,signal?:AbortSignal){
  if(!uuid.test(operationId))throw Error('恢复操作标识无效');
  const root=await this.identity(),journalPath=join(this.storage,'operations',operationId+'.json'),existing=await this.readHistory(journalPath).then(JSON.parse).catch(missing);
  if(existing){if(existing.root!==root||existing.target!==id||existing.version!==version)throw Error('恢复请求标识已用于其他操作');if(existing.status==='completed')return existing.result;throw Error('上次恢复未完成，请先核对文件；恢复前检查点：'+existing.undo);}
  const target=await this.manifest(id),before=await this.scan(signal);if(digest(before)!==version)throw Error('文件已变化，请重新预览后恢复');
  const undo=await this.captureUnlocked('恢复前 · '+target.label,randomUUID(),signal,true);
  if(digest(await this.manifest(undo.id))!==version)throw Error('文件已变化，请重新预览后恢复');
  const journal={root,target:id,version,undo:undo.id,status:'running',updated:new Date().toISOString(),result:undefined as any};
  const result={checkpoint:summary(target),undo,restored:this.changes(before,target).length};
  const changes=this.changes(before,target),writes=changes.filter(change=>change.after);
  const workspace=await this.reserve('workspace',writes.reduce((size,change)=>size+change.after!.size,0),writes.length,signal);
  let history:Awaited<ReturnType<typeof reserveStorageWrite>>|undefined,completed=false,dirty=false,cleanupRequired=false,journalBytes=0;
  try{
   // Preallocate both the durable journal and its replacement copy before mutations.
   const maximum=Buffer.byteLength(JSON.stringify({...journal,status:'interrupted',result}));
   history=await this.reserve('history',maximum*2,2,signal);
   const save=async()=>{await this.json(journalPath,journal);journalBytes=Buffer.byteLength(JSON.stringify(journal));await history!.observe({actualBytes:journalBytes,actualFiles:1});};
   await save();await workspace.check();await history.check();
   const activeSignal=AbortSignal.any([workspace.signal,history.signal]);
   this.onEffect?.();
   let grownBytes=0,grownFiles=0;
   await this.apply(before,target,activeSignal,async(bytes,files)=>{dirty=true;grownBytes+=bytes;grownFiles+=files;await workspace.observe({actualBytes:Math.max(0,grownBytes),actualFiles:Math.max(0,grownFiles)});journal.updated=new Date().toISOString();await save();});
   if(digest(await this.scan(activeSignal))!==digest(target))throw Error('恢复后的文件与检查点不一致，请核对未恢复的文件');
   journal.status='completed';journal.result=result;await save();completed=true;return result;
  }catch(error:any){
   if(error.storageCleanupRequired){dirty=true;cleanupRequired=true;}
   if(journalBytes){journal.status='interrupted';try{await this.json(journalPath,journal);journalBytes=Buffer.byteLength(JSON.stringify(journal));}catch(failure){if(history){await history.abandon();history=undefined;}throw storageWriteError(failure);}}
   const failure=storageWriteError(error),message=(failure instanceof Error?failure.message:'恢复中断')+'；恢复前版本已保留，可从检查点列表恢复。';
   throw Object.assign(failure instanceof StorageWriteError?new StorageWriteError(failure.code,message,failure.details,failure):new Error(message,{cause:failure}),{code:failure.code,details:failure.details,undo:undo.id});
  }finally{
   const retained=completed?target:dirty?await this.scan().catch(()=>null):before;
   try{
    if(!retained||cleanupRequired)await workspace.abandon();
    else await workspace.finish({actualBytes:Math.max(0,summary(retained).bytes-summary(before).bytes),actualFiles:Math.max(0,retained.files.length-before.files.length),outcome:completed?'completed':workspace.signal.aborted?'cancelled':'failed'});
   }finally{if(history)await history.finish({actualBytes:journalBytes,actualFiles:journalBytes?1:0,outcome:completed?'completed':'failed'});}
  }
 }
 async list(){
  await this.identity();const path=join(this.storage,'manifests'),exists=await safeStorageDirectory(path).catch(missing);const names=exists?await readdir(path):[];
  const result:FileCheckpoint[]=[];for(const name of names)if(uuid.test(name.replace(/\.json$/,'')))result.push(summary(await this.manifest(name.slice(0,-5))));
  return result.sort((a,b)=>b.created.localeCompare(a.created));
 }
}
