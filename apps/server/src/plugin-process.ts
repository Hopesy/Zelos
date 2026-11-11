import {spawn,execFileSync} from 'node:child_process';
import {readFileSync,rmdirSync,readdirSync,unlinkSync} from 'node:fs';import {homedir} from 'node:os';import {join,dirname,delimiter} from 'node:path';
import {sendWire,WireReceiver,receiveWireStream} from './plugin-wire.mjs';
import {PassThrough} from 'node:stream';
import {preparePrivateProcess,wireAdmission} from './plugin-storage.mjs';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {privateTemporary} from './private-temporary.js';
import {BrowserNetwork} from './browser-network.js';
import {executionSpawn} from './managed-execution.mjs';

export type PluginRequest=(message:any,signal?:AbortSignal,host?:(request:any)=>Promise<any>)=>Promise<any>;
/** Private framed pipe, never a TCP listener. Extension stdout is redirected
 * by the worker; a process exit fails every outstanding call without replay. */
export class PluginProcess {
 private child:any;private ready:Promise<void>;private owned:any;private budget:any;private wireInput:any;
 private pending=new Map<string,{resolve:(value:any)=>void;reject:(error:Error)=>void;host?:(request:any)=>Promise<any>;cleanup:()=>void}>();
 private contexts=new Map<string,NonNullable<Parameters<PluginRequest>[2]>>();
 private stopped=false;private errorText='';private failure?:Error;private exited?:Promise<void>;private closing?:Promise<void>;
 private wireDirectory='';private receiver?:WireReceiver;
 private installerNetwork?:BrowserNetwork;
 get closed(){return this.stopped;}
 constructor(command:string,args:string[],cwd?:string,env?:NodeJS.ProcessEnv,private cleanup?:()=>Promise<void>,installerNetwork=false,storage:any={}){
  this.ready=this.initialize(command,args,cwd,env,installerNetwork,storage);this.ready.catch(()=>{});
 }
 private async initialize(command:string,args:string[],cwd:string|undefined,env:NodeJS.ProcessEnv|undefined,installerNetwork:boolean,storage:any){
  try{
  let descriptor;env??=process.env;
  if(process.platform==='win32'){
   const prepared=await preparePrivateProcess(storage,env);this.budget=prepared.budget;descriptor=prepared.descriptor;this.wireDirectory=this.budget.privateRoot;
   env={...env,...(storage.privateHome?{HOME:this.wireDirectory,USERPROFILE:this.wireDirectory,APPDATA:this.wireDirectory,LOCALAPPDATA:this.wireDirectory}:{}),TEMP:this.budget.temporary,TMP:this.budget.temporary,TMPDIR:this.budget.temporary};
   if(storage.privateHome)cwd=this.wireDirectory;
  }else this.wireDirectory=privateTemporary('plugin-wire');
  this.receiver=new WireReceiver(join(this.wireDirectory,'host'),{},descriptor?wireAdmission(descriptor):undefined);
  if(command===process.execPath)env={...env,ZELOS_PLUGIN_WIRE_DIR:join(this.wireDirectory,'worker'),...(descriptor?{ZELOS_PLUGIN_WIRE_BUDGET:JSON.stringify(descriptor)}:{})};
  if(this.budget&&command===process.execPath){
   const stdout=new PassThrough(),stderr=new PassThrough(),stdin=new PassThrough();this.child={stdout,stderr,stdin};
   // Attach the receiver before START can produce the first protocol frame.
   this.attachOutput();
   this.owned=await this.budget.launch({program:command,args,cwd:cwd||this.wireDirectory,env,onData:(bytes:Buffer)=>stdout.write(bytes),onErrorData:(bytes:Buffer)=>stderr.write(bytes)});
   stdin.on('data',(bytes:Buffer)=>this.owned.write(bytes));stdin.on('finish',()=>this.owned.endInput());
   this.exited=this.owned.exited;
   void this.owned.primaryExited.then(()=>{this.stopped=true;this.fail(this.budget.signal.reason||Error('插件进程已退出。'+this.errorText));void this.close().catch(()=>{});});
   this.owned.exited.catch((error:Error)=>{this.fail(error);void this.close().catch(()=>{});});
  }else{
   this.child=command==='docker'?executionSpawn(args,{cwd,env}):spawn(command,args,{cwd,env,stdio:['pipe','pipe','pipe'],windowsHide:true,detached:process.platform!=='win32'&&command===process.execPath});
   this.attachOutput();this.exited=new Promise(done=>this.child.once('close',()=>done()));
   this.child.once('error',(error:Error)=>{this.fail(error);void this.close().catch(()=>{});});this.child.once('close',()=>{this.stopped=true;this.installerNetwork?.close();this.fail(Error('插件进程已退出，未自动重放调用。'+this.errorText));void this.close().catch(()=>{});});
  }
  if(installerNetwork)this.installerNetwork=new BrowserNetwork(value=>!this.stopped&&this.send({type:'installer-network',value}),resume=>this.child.stdin.once('drain',resume),async()=>!this.stopped);
  this.child.stdin.on('error',(error:Error)=>{this.fail(error);void this.close().catch(()=>{});});
  }catch(error){this.stopped=true;this.failure=error as Error;await this.budget?.finish().catch(()=>{});throw error;}
 }
 private attachOutput(){
  this.wireInput=receiveWireStream(this.child.stdout,this.receiver!,(message:any)=>this.receive(message),(error:Error)=>{this.fail(error);void this.close().catch(()=>{});},{prefix:'\x1eZELOS'});
  this.child.stderr.on('data',(chunk:Buffer)=>{this.errorText=(this.errorText+String(chunk)).slice(-2000);});
 }
 static local(cwd:string,install=false,storage:any={}){
  const env:NodeJS.ProcessEnv={PI_OFFLINE:'1',npm_config_ignore_scripts:'true',npm_config_audit:'false',npm_config_fund:'false',GIT_TERMINAL_PROMPT:'0',ELECTRON_RUN_AS_NODE:'1'};
  for(const key of ['PATH','Path','SystemRoot','SYSTEMROOT','WINDIR','COMSPEC','PATHEXT','TEMP','TMP','TMPDIR','LANG'])if(process.env[key])env[key]=process.env[key];
  env.PATH=dirname(process.execPath)+delimiter+(env.PATH||env.Path||'');delete env.Path;
  if(install){
   // Preserve only credential-free network routing, never copy npmrc/gitconfig.
   const network=(value:string|undefined)=>{try{const url=new URL(value||'');return ['http:','https:'].includes(url.protocol)&&!url.username&&!url.password?url.href:undefined;}catch{return undefined;}};
   let registry=process.env.npm_config_registry;
   if(!registry)try{registry=/^\s*registry\s*=\s*(\S+)\s*$/m.exec(readFileSync(join(homedir(),'.npmrc'),'utf8'))?.[1];}catch{}
   const selected=network(registry);if(selected)env.npm_config_registry=selected;
   const explicit=network(process.env.HTTPS_PROXY||process.env.https_proxy);if(explicit)env.HTTPS_PROXY=env.HTTP_PROXY=explicit;
   let gitProxy:string|undefined;try{gitProxy=execFileSync('git',['config','--get','http.proxy'],{encoding:'utf8',windowsHide:true,timeout:2000,stdio:['ignore','pipe','ignore']}).trim();}catch{}
   const route=network(gitProxy);if(route){env.GIT_CONFIG_COUNT='1';env.GIT_CONFIG_KEY_0='http.proxy';env.GIT_CONFIG_VALUE_0=route;}
  }
  return new PluginProcess(process.execPath,[fileURLToPath(new URL('./plugin-worker.mjs',import.meta.url))],cwd,env,undefined,false,storage);
 }
 private fail(error:Error){this.failure??=error;for(const entry of this.pending.values()){entry.cleanup();entry.reject(this.failure);}this.pending.clear();}
 private send(message:any){if(this.stopped)throw Error('插件进程已关闭');let writable=true;sendWire(message,(line:string)=>{writable=this.child.stdin.write(line+'\n')&&writable;});return writable;}
 private receive(message:any){
  if(message.type==='installer-network'){
   if(!this.installerNetwork){this.fail(Error('此执行进程无安装网络权限'));void this.close().catch(()=>{});return;}
   void this.installerNetwork.receive(message.value).catch(error=>{this.fail(error);void this.close().catch(()=>{});});return;
  }
  const entry=this.pending.get(message.callId);
  if(message.type==='host'){
   const host=entry?.host||this.contexts.get(message.contextKey);
   void (host?host(message):Promise.reject(Error('此阶段不能访问会话'))).then(value=>this.send({type:'reply',id:message.id,value}),error=>this.send({type:'reply',id:message.id,error:String(error.message||error)})).catch(()=>{});return;
  }
  if(!entry)return;
  if(message.type!=='result')return;this.pending.delete(message.callId);entry.cleanup();message.error?entry.reject(Error(message.error)):entry.resolve(message.value);
 }
 request:PluginRequest=async(message,signal,host)=>{await this.ready;signal?.throwIfAborted();return new Promise((resolve,reject)=>{
  if(this.stopped){reject(this.failure||Error('插件已关闭，请重新加载'));return;}const callId=randomUUID();
  let timer:ReturnType<typeof setTimeout>|undefined;
  const abort=()=>{try{this.send({type:'cancel',target:callId});}catch{}timer=setTimeout(()=>{void this.close().catch(()=>{});},5000);timer.unref();};
  const cleanup=()=>{signal?.removeEventListener('abort',abort);clearTimeout(timer);};
  if(host&&message.snapshot?.sessionId)this.contexts.set(message.snapshot.sessionId,host);
  this.pending.set(callId,{resolve:value=>signal?.aborted?reject(signal.reason||Error('插件调用已取消')):resolve(value),reject,host,cleanup});signal?.addEventListener('abort',abort,{once:true});
  if(signal?.aborted){this.pending.delete(callId);cleanup();reject(signal.reason||Error('插件调用已取消'));return;}try{this.send({...message,callId});}catch(error){this.pending.delete(callId);cleanup();reject(error);}
 });};
 close(){return this.closing??=(async()=>{
  await this.ready.catch(()=>{});
  this.installerNetwork?.close();
  if(this.owned){this.stopped=true;this.fail(Error('插件执行已停止，未自动重放'));await this.owned.stop();await this.owned.outputFinished;}
  else if(!this.stopped&&this.child){this.stopped=true;this.fail(Error('插件执行已停止，未自动重放'));this.child.stdin.destroy();
   if(this.child.pid&&process.platform==='win32'){const killer=spawn('taskkill',['/PID',String(this.child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});killer.on('error',()=>this.child.kill());}
   else if(this.child.pid){try{process.kill(-this.child.pid,'SIGKILL');}catch{this.child.kill('SIGKILL');}}
  }
  this.contexts.clear();await this.cleanup?.();await this.exited;await this.wireInput?.drained();
  await this.receiver?.closeAsync();
  if(this.budget){await this.budget.finish();return;}
  if(this.wireDirectory){const directory=join(this.wireDirectory,'worker');
   try{for(const file of readdirSync(directory))if(/^[a-f0-9-]{36}$/.test(file))unlinkSync(join(directory,file));rmdirSync(directory);}catch{}
   try{unlinkSync(join(this.wireDirectory,'.zelos-owner.json'));rmdirSync(this.wireDirectory);}catch{}
  }
 })().finally(()=>{this.closing=undefined;});}
}
