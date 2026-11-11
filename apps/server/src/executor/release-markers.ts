import {createHash} from 'node:crypto';
import {lstat,opendir,readFile,realpath,unlink} from 'node:fs/promises';
import {join,resolve,basename} from 'node:path';
import type {RunScope} from './run-authority.js';

const key=(path:string)=>process.platform==='win32'?resolve(path).toLowerCase():resolve(path);
const hash=(scope:RunScope)=>createHash('sha256').update(JSON.stringify([scope.taskId,scope.runId,scope.workspaceId])).digest('hex');
const same=(a:any,b:any)=>a.dev===b.dev&&a.ino===b.ino&&a.mtimeMs===b.mtimeMs&&a.size===b.size;
const missing=(error:any)=>{if(error.code!=='ENOENT')throw error;return undefined;};

/** Old marker files are retired only after the authenticated authority has
 * durably sealed the run (or proved it obsolete). New authority-mode runs create
 * no marker files. The iterator holds at most two directory handles. */
export class LegacyReleaseMarkers {
 private entries?:AsyncGenerator<{taskId:string;path:string}|undefined>;
 private running?:Promise<void>;
 private timer?:NodeJS.Timeout;
 private rescan=false;
 private controller=new AbortController();
 readonly status={examined:0,removed:0,lastError:''};
 constructor(private stateDir:string,private retire:(scope:RunScope,signal:AbortSignal)=>Promise<void>){}
 start(){this.rescan=true;if(!this.timer){this.timer=setInterval(()=>void this.collect().catch(()=>{}),30000);this.timer.unref();}void this.collect().catch(()=>{});}
 async close(){clearInterval(this.timer);this.controller.abort();await this.running?.catch(()=>{});await this.entries?.return(undefined);this.entries=undefined;}
 collect(){return this.running??=this.sweep().finally(()=>{this.running=undefined;if(this.rescan&&!this.controller.signal.aborted)void this.collect().catch(()=>{});});}
 private async validDirectory(taskId?:string){
  let path=resolve(this.stateDir);
  for(const part of ['', 'command-logs', ...(taskId?[taskId]:[])]){
   if(part)path=join(path,part);
   const info=await lstat(path);
   if(!info.isDirectory()||info.isSymbolicLink()||key(await realpath(path))!==key(path))throw Error('释放标记目录已变化');
  }
 }
 private async *scan():AsyncGenerator<{taskId:string;path:string}|undefined>{
  try{await this.validDirectory();}catch(error){if((error as any).code==='ENOENT')return;throw error;}
  for await(const task of await opendir(join(this.stateDir,'command-logs'))){
   yield undefined;
   if(!task.isDirectory()||task.isSymbolicLink()||!/^[a-f0-9-]{16,80}$/i.test(task.name))continue;
   await this.validDirectory(task.name);
   const directory=await opendir(join(this.stateDir,'command-logs',task.name)).catch(missing);if(!directory)continue;
   for await(const entry of directory)yield entry.isFile()&&!entry.isSymbolicLink()&&/^\.released-[a-f0-9]{64}\.json$/.test(entry.name)?{taskId:task.name,path:join(this.stateDir,'command-logs',task.name,entry.name)}:undefined;
  }
 }
 private async sweep(){
  if(this.controller.signal.aborted)return;
  if(this.rescan){this.rescan=false;await this.entries?.return(undefined);this.entries=undefined;}
  const started=performance.now();
  this.entries??=this.scan();
  for(let n=0;n<128&&performance.now()-started<1000;n++){
   this.controller.signal.throwIfAborted();
   let entry;try{entry=await this.entries.next();}catch(error){this.entries=undefined;this.status.lastError=String((error as Error).message).slice(0,200);return;}
   if(entry.done){this.entries=undefined;return;}
   this.status.examined++;
   if(!entry.value)continue;
   const {taskId,path}=entry.value;
   try{
    await this.validDirectory(taskId);
    const before=await lstat(path).catch(missing);if(!before)continue;
    if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1||before.size>8192)throw Error('释放标记文件无效');
    const bytes=await readFile(path),value=JSON.parse(bytes.toString()),scope={taskId:value.taskId,runId:value.runId,workspaceId:value.workspaceId};
    if(scope.taskId!==taskId||value.released!==true||!['runId','workspaceId'].every(k=>typeof value[k]==='string'&&value[k].length>0&&value[k].length<=160)||basename(path)!=='.released-'+hash(scope)+'.json')throw Error('释放标记身份不一致');
    await this.retire(scope,this.controller.signal);this.controller.signal.throwIfAborted();
    await this.validDirectory(taskId);
    const after=await lstat(path).catch(missing);if(!after)continue;
    if(!after.isFile()||after.isSymbolicLink()||!same(before,after)||!bytes.equals(await readFile(path)))throw Error('释放标记在确认期间已变化');
    await unlink(path);this.status.removed++;this.status.lastError='';
   }catch(error){if(this.controller.signal.aborted)throw error;this.status.lastError=String((error as Error).message).slice(0,200);}
  }
 }
}
