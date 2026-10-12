import {spawn,execFileSync,type ChildProcessWithoutNullStreams} from 'node:child_process';
import {readFileSync,mkdtempSync,rmdirSync,readdirSync,unlinkSync} from 'node:fs';import {homedir,tmpdir} from 'node:os';import {join,dirname,delimiter} from 'node:path';
import {sendWire,WireReceiver} from './plugin-wire.mjs';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {privateTemporary} from './private-temporary.js';
import {BrowserNetwork} from './browser-network.js';
import {executionSpawn} from './managed-execution.mjs';

export type PluginRequest=(message:any,signal?:AbortSignal,host?:(request:any)=>Promise<any>)=>Promise<any>;
/** Private framed pipe, never a TCP listener. Extension stdout is redirected
 * by the worker; a process exit fails every outstanding call without replay. */
export class PluginProcess {
 private child:ChildProcessWithoutNullStreams;
 private pending=new Map<string,{resolve:(value:any)=>void;reject:(error:Error)=>void;host?:(request:any)=>Promise<any>;cleanup:()=>void}>();
 private contexts=new Map<string,NonNullable<Parameters<PluginRequest>[2]>>();
 private stopped=false;private buffer='';private errorText='';private exited:Promise<void>;private closing?:Promise<void>;
 private wireDirectory=privateTemporary('plugin-wire');private receiver=new WireReceiver(join(this.wireDirectory,'host'));
 private installerNetwork?:BrowserNetwork;
 get closed(){return this.stopped;}
 constructor(command:string,args:string[],cwd?:string,env?:NodeJS.ProcessEnv,private cleanup?:()=>Promise<void>,installerNetwork=false){
  if(command===process.execPath)env={...env,ZELOS_PLUGIN_WIRE_DIR:join(this.wireDirectory,'worker')};
  this.child=command==='docker'?executionSpawn(args,{cwd,env}):spawn(command,args,{cwd,env,stdio:['pipe','pipe','pipe'],windowsHide:true,detached:process.platform!=='win32'&&command===process.execPath});
  if(installerNetwork)this.installerNetwork=new BrowserNetwork(value=>!this.stopped&&this.send({type:'installer-network',value}),resume=>this.child.stdin.once('drain',resume),async()=>!this.stopped);
  this.exited=new Promise(done=>this.child.once('close',()=>done()));
  this.child.stdin.on('error',error=>{this.fail(error);void this.close();});
  this.child.stdout.setEncoding('utf8');this.child.stdout.on('data',(chunk:string)=>{
   this.buffer+=chunk;
   let i;while((i=this.buffer.indexOf('\n'))>=0){const line=this.buffer.slice(0,i);this.buffer=this.buffer.slice(i+1);const frame=line.indexOf('\x1eZELOS');if(frame<0){this.errorText=(this.errorText+line+'\n').slice(-2000);continue;}try{const message=this.receiver.receive(JSON.parse(line.slice(frame+6)));if(message)this.receive(message);}catch(error){this.fail(error as Error);void this.close();}}
   if(Buffer.byteLength(this.buffer)>1024*1024){this.fail(Error('插件传输帧损坏，已保留会话内容，请重新加载插件'));void this.close();}
  });
  this.child.stderr.on('data',chunk=>{this.errorText=(this.errorText+String(chunk)).slice(-2000);});
  this.child.once('error',error=>this.fail(error));this.child.once('close',()=>{this.stopped=true;this.installerNetwork?.close();this.fail(Error('插件进程已退出，未自动重放调用。'+this.errorText));});
 }
 static local(cwd:string,install=false){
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
  return new PluginProcess(process.execPath,[fileURLToPath(new URL('./plugin-worker.mjs',import.meta.url))],cwd,env);
 }
 private fail(error:Error){for(const entry of this.pending.values()){entry.cleanup();entry.reject(error);}this.pending.clear();}
 private send(message:any){if(this.stopped)throw Error('插件进程已关闭');let writable=true;sendWire(message,(line:string)=>{writable=this.child.stdin.write(line+'\n')&&writable;});return writable;}
 private receive(message:any){
  if(message.type==='installer-network'){
   if(!this.installerNetwork){this.fail(Error('此执行进程无安装网络权限'));void this.close();return;}
   void this.installerNetwork.receive(message.value).catch(error=>{this.fail(error);void this.close();});return;
  }
  const entry=this.pending.get(message.callId);
  if(message.type==='host'){
   const host=entry?.host||this.contexts.get(message.contextKey);
   void (host?host(message):Promise.reject(Error('此阶段不能访问会话'))).then(value=>this.send({type:'reply',id:message.id,value}),error=>this.send({type:'reply',id:message.id,error:String(error.message||error)})).catch(()=>{});return;
  }
  if(!entry)return;
  if(message.type!=='result')return;this.pending.delete(message.callId);entry.cleanup();message.error?entry.reject(Error(message.error)):entry.resolve(message.value);
 }
 request:PluginRequest=(message,signal,host)=>new Promise((resolve,reject)=>{
  if(this.stopped){reject(Error('插件已关闭，请重新加载'));return;}const callId=randomUUID();
  let timer:ReturnType<typeof setTimeout>|undefined;
  const abort=()=>{try{this.send({type:'cancel',target:callId});}catch{}timer=setTimeout(()=>{void this.close();},5000);timer.unref();};
  const cleanup=()=>{signal?.removeEventListener('abort',abort);clearTimeout(timer);};
  if(host&&message.snapshot?.sessionId)this.contexts.set(message.snapshot.sessionId,host);
  this.pending.set(callId,{resolve:value=>signal?.aborted?reject(signal.reason||Error('插件调用已取消')):resolve(value),reject,host,cleanup});signal?.addEventListener('abort',abort,{once:true});
  if(signal?.aborted){this.pending.delete(callId);cleanup();reject(signal.reason||Error('插件调用已取消'));return;}try{this.send({...message,callId});}catch(error){this.pending.delete(callId);cleanup();reject(error);}
 });
 close(){return this.closing||=(async()=>{
  this.installerNetwork?.close();
  if(!this.stopped){this.stopped=true;this.fail(Error('插件执行已停止，未自动重放'));this.child.stdin.destroy();
   if(this.child.pid&&process.platform==='win32'){const killer=spawn('taskkill',['/PID',String(this.child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});killer.on('error',()=>this.child.kill());}
   else if(this.child.pid){try{process.kill(-this.child.pid,'SIGKILL');}catch{this.child.kill('SIGKILL');}}
  }
  this.contexts.clear();try{await this.cleanup?.();await this.exited;}finally{
   this.receiver.close();const directory=join(this.wireDirectory,'worker');
   try{for(const file of readdirSync(directory))if(/^[a-f0-9-]{36}$/.test(file))unlinkSync(join(directory,file));rmdirSync(directory);}catch{}
   try{unlinkSync(join(this.wireDirectory,'.zelos-owner.json'));rmdirSync(this.wireDirectory);}catch{}
  }
 })();}
}
