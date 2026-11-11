import {mkdir,rm,readFile,writeFile,readdir,realpath} from 'node:fs/promises';import {join,resolve,relative,isAbsolute} from 'node:path';import {createHash} from 'node:crypto';
import {captureInstalledPackage} from '../plugin-install-worker.mjs';
import {PluginProcess} from '../plugin-process.js';import type {DeviceCall} from '../device-execution.js';
const uuid=(value:any)=>{if(typeof value!=='string'||!/^[a-f0-9-]{36}$/.test(value))throw Error('插件标识无效');return value;};
// Flat immutable generations keep Git's Windows helper paths below MAX_PATH.
const generation=(base:string,id:string,revision:string)=>join(base,createHash('sha256').update(uuid(id)+'\0'+uuid(revision)).digest('hex').slice(0,32));
/** RPC replies bypass the workspace scheduler: a plugin command may be waiting
 * for a host prompt or a newly-created session while the reply arrives. */
export class LocalPlugins {
 private sessions=new Map<string,{workspace:string;task:string;owner?:string;packages?:{id:string;revision:string;scope?:string}[];process:PluginProcess;background:any[];responses:Map<string,{resolve:(value:any)=>void;reject:(error:Error)=>void}>}>();
 constructor(private directory:string,private storage:any={}){}
 private processScope(call:DeviceCall){return {...this.storage,stateDir:this.directory,workspaceId:call.workspaceId,taskId:call.taskId};}
 async close(){await Promise.allSettled([...this.sessions.values()].map(item=>item.process.close()));this.sessions.clear();}
 async execute(call:DeviceCall,root:string,signal:AbortSignal,update:(value:any)=>void){
  if(call.authorized!==true)throw Error('插件执行尚未授权');
  const args=call.args||{},workspaceBase=join(this.directory,'plugins',createHash('sha256').update(call.workspaceId+'\0'+root).digest('hex')),personalBase=join(this.directory,'plugins','personal'),accountBase=join(this.directory,'plugins','accounts',createHash('sha256').update(String(args.ownerId||'')).digest('hex').slice(0,24)),base=args.scope==='account'?accountBase:args.scope==='personal'?personalBase:workspaceBase;
  if(call.tool==='plugin_export'){
   const id=uuid(args.id),revision=uuid(args.revision),candidates=[join(personalBase,id,revision),join(workspaceBase,id,revision)];
   for(const name of await readdir(join(this.directory,'plugins')).catch(()=>[]))if(/^[a-f0-9]{64}$/.test(name))candidates.push(join(this.directory,'plugins',name,id,revision));
   for(const directory of candidates){
    const saved=await readFile(join(directory,'settings.json'),'utf8').then(JSON.parse).catch(error=>{if(error.code==='ENOENT')return null;throw error;});if(!saved)continue;
    return captureInstalledPackage(directory,root,undefined);
   }
   throw Error('未找到旧扩展的源文件，请重新导入扩展包');
  }
  if(call.tool==='plugin_install'){
   const id=uuid(args.id),revision=uuid(args.revision),directory=args.scope==='account'?generation(base,id,revision):join(base,id,revision);
   if(args.ensure){const metadata=await readFile(join(directory,'zelos-install.json'),'utf8').then(JSON.parse).catch(error=>{if(error.code==='ENOENT')return null;throw error;});if(metadata)return metadata;}
   await mkdir(directory,{recursive:true});if(await realpath(directory)!==resolve(directory))throw Error('扩展目录不能是符号链接');
   const process=PluginProcess.local(root,true,this.processScope(call));let installed=false;try{const result=await process.request({type:'install',cwd:root,directory,source:args.source,npmCommand:args.npmCommand,installation:args.installation,bundle:args.bundle},signal);await writeFile(join(directory,'zelos-install.json'),JSON.stringify({...result,packageId:id,revision}));installed=true;return result;}finally{await process.close();if(!installed){const inside=relative(resolve(base),resolve(directory));if(!inside.startsWith('..')&&!isAbsolute(inside))await rm(directory,{recursive:true,force:true,maxRetries:3,retryDelay:100});}}
  }
  if(call.tool==='plugin_remove'){
   const id=uuid(args.id),revision=args.revision===undefined?undefined:uuid(args.revision);
   for(const [key,item]of this.sessions)if(args.scope==='account'
    ?item.owner===args.ownerId&&item.packages?.some(pkg=>pkg.scope==='account'&&pkg.id===id&&(!revision||pkg.revision===revision))
    :!revision&&item.workspace===call.workspaceId){this.sessions.delete(key);await item.process.close();}
   if(args.scope==='account'){
    for(const name of await readdir(base).catch(error=>{if(error.code==='ENOENT')return [];throw error;}))if(/^[a-f0-9]{32}$/.test(name)){
     signal.throwIfAborted();
     const path=resolve(base,name);if(await realpath(path)!==path)throw Error('扩展目录不能是链接');
     const metadata=await readFile(join(path,'zelos-install.json'),'utf8').then(JSON.parse).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
     if(metadata?.packageId===id&&(!revision||metadata.revision===revision))await rm(path,{recursive:true,force:true,maxRetries:3,retryDelay:100});
    }return {ok:true};
   }
   const path=resolve(base,id),inside=relative(base,path);if(inside.startsWith('..')||isAbsolute(inside))throw Error('插件目录无效');await rm(path,{recursive:true,force:true,maxRetries:3,retryDelay:100});return {ok:true};
  }
  const key=uuid(args.sessionId);let item=this.sessions.get(key);
  if(item&&(item.workspace!==call.workspaceId||item.task!==call.taskId))throw Error('插件会话不属于此工作空间或任务');
  if(call.tool==='plugin_close'){if(item){this.sessions.delete(key);await item.process.close();}return {ok:true};}
  if(call.tool==='plugin_poll')return item?.background.splice(0)||[];
  if(call.tool==='plugin_reply'){
   const pending=item?.responses.get(args.id);if(!pending)throw Error('插件请求已结束');item!.responses.delete(args.id);args.error?pending.reject(Error(args.error)):pending.resolve(args.value);return {ok:true};
  }
  if(call.tool!=='plugin_rpc')throw Error('无效的插件操作');
  const message={...args.message};if(!['load','event','command','complete','tool','callback','autocomplete','history','prepare','lifecycle','provider','presentation','eventbus','shortcut'].includes(message.type))throw Error('无效的插件消息');
  if(!item){if(message.type!=='load')throw Error('插件进程已中断，请重新发送命令或消息');item={workspace:call.workspaceId,task:call.taskId,process:PluginProcess.local(root,false,this.processScope(call)),background:[],responses:new Map()};this.sessions.set(key,item);}
  if(message.type==='load'){
   item.owner=args.ownerId;item.packages=message.packages.map(({id,revision,scope}:any)=>({id,revision,scope}));
   message.cwd=root;message.packages=message.packages.map((value:any)=>({directory:value.scope==='account'?generation(accountBase,value.id,value.revision):join(value.scope==='personal'?personalBase:workspaceBase,uuid(value.id),uuid(value.revision)),filters:value.filters}));
  }
  const current=item;let completed=false;
  try{return await item.process.request(message,signal,request=>new Promise((resolve,reject)=>{
   current.responses.set(request.id,{resolve,reject});if(completed)current.background.push(request);else update(request);
  }));}catch(error){
   // A tool/domain error is a response, not a lost process. Preserve plugin
   // state so the caller can correct its arguments and continue this session.
   if(item.process.closed){this.sessions.delete(key);for(const pending of item.responses.values())pending.reject(Error('插件会话中断'));item.responses.clear();await item.process.close();}
   throw error;
  }finally{completed=true;}
 }
}
