import {spawn} from 'node:child_process';
import {join,isAbsolute} from 'node:path';
import {randomUUID} from 'node:crypto';
import {windowsProcessOwnerSource,windowsProcessOwnerBootstrap} from './windows-process-owner.mjs';

const fail=(code,message)=>Object.assign(Error(message),{code});
const validName=name=>typeof name==='string'&&/^Local\\Zelos-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(name);
const powershell=()=>join(process.env.SystemRoot||'C:/Windows','System32/WindowsPowerShell/v1.0/powershell.exe');
const argumentsForOwner=()=>['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(windowsProcessOwnerBootstrap,'utf16le').toString('base64')];
export const newProcessOwnerName=()=> 'Local\\Zelos-'+randomUUID();

async function ownerRequest(request,env=process.env){
  if(process.platform!=='win32')throw fail('EXECUTION_OWNER_UNAVAILABLE','当前平台的进程归属后端待配置');
  const child=spawn(powershell(),argumentsForOwner(),{env,windowsHide:true,stdio:['pipe','pipe','pipe']});
  let output='',diagnostics='',terminalError;
  const result=new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{terminalError=fail('EXECUTION_OWNER_UNCONFIRMED','进程归属恢复确认超时');child.kill();},20000);timer.unref();
    child.stdin.on('error',()=>{});
    child.stdout.setEncoding('utf8');child.stdout.on('data',chunk=>{output+=chunk;if(output.length>16384){terminalError=fail('EXECUTION_OWNER_PROTOCOL','进程归属恢复回执超限');child.kill();}});
    child.stderr.on('data',chunk=>{diagnostics=(diagnostics+chunk.toString()).slice(0,16384);});
    child.on('error',error=>{terminalError=error;});
    child.on('close',code=>{
      clearTimeout(timer);
      if(terminalError||code!==0){reject(Object.assign(terminalError||fail('EXECUTION_OWNER_UNCONFIRMED','进程归属恢复状态待核对'),{cause:diagnostics}));return;}
      try{resolve(JSON.parse(output));}catch{reject(fail('EXECUTION_OWNER_PROTOCOL','进程归属恢复回执无效'));}
    });
  });
  child.stdin.end(Buffer.from(windowsProcessOwnerSource).toString('base64')+'\n'+Buffer.from(JSON.stringify(request)).toString('base64')+'\n');
  return result;
}
/** Probe the configured Job API without starting user code or creating a named owner. */
export async function probeProcessOwner(env=process.env){
  if(process.platform!=='win32')return {backend:'pi-native',status:'unsupported',probe:'no-native-owner-backend'};
  try{
    const value=await ownerRequest({operation:'probe'},env);
    if(value.type!=='capabilities'||value.active!==0||value.killOnClose!==true)throw fail('EXECUTION_OWNER_PROTOCOL','进程归属探测回执无效');
    return {backend:'windows-job-object',status:'available',probe:'create-configure-query-close'};
  }catch(error){return {backend:'windows-job-object',status:'unavailable',probe:'create-configure-query-close',code:error.code||'EXECUTION_OWNER_UNAVAILABLE'};}
}

/** Host-only recovery context, recorded before admitting any command. */
export async function processOwnerContext(env=process.env){
  const value=await ownerRequest({operation:'session'},env);
  if(value.type!=='session'||!Number.isSafeInteger(value.sessionId)||value.sessionId<0)throw fail('EXECUTION_OWNER_PROTOCOL','Windows会话身份无效');
  return {backend:'windows-job-object',sessionId:value.sessionId};
}
/** Caller must first claim the durable generation from its verified old host. */
export async function recoverOwnedProcess({name,sessionId},env=process.env){
  if(!validName(name)||!Number.isSafeInteger(sessionId)||sessionId<0)throw fail('EXECUTION_OWNER_INVALID','进程恢复身份无效');
  const value=await ownerRequest({operation:'stop',name,sessionId},env);
  if(value.type!=='recovered-stop'||value.active!==0||typeof value.found!=='boolean')throw fail('EXECUTION_OWNER_UNCONFIRMED','进程树恢复停止状态待核对');
  return {stopped:true,activeProcesses:0,backend:'windows-job-object',name,found:value.found};
}
/** Host process lifetime, independent of Pi's command/schema/output implementation.
 * A stopped receipt is emitted only after the OS reports zero job members.
 * @param {{program:string,args?:string[],cwd:string,name?:string,env?:NodeJS.ProcessEnv,signal?:AbortSignal,onData?:(bytes:Buffer)=>void,onErrorData?:(bytes:Buffer)=>void}} options
 */
export async function startOwnedProcess({program,args=[],cwd,name=newProcessOwnerName(),env=process.env,signal,onData=()=>{},onErrorData=()=>{}}){
  if(process.platform!=='win32')throw fail('EXECUTION_OWNER_UNAVAILABLE','当前平台的进程归属后端待配置');
  if(!validName(name)||!isAbsolute(program)||program.includes('\0')||!isAbsolute(cwd)||cwd.includes('\0')||!Array.isArray(args)||args.some(value=>typeof value!=='string'||value.includes('\0')))throw fail('EXECUTION_OWNER_INVALID','进程启动参数无效');
  signal?.throwIfAborted();
  const child=spawn(powershell(),argumentsForOwner(),
    {cwd,env,windowsHide:true,stdio:['pipe','pipe','pipe']});
  let readyResolve,readyReject,exitResolve,exitReject,primaryResolve,outputResolve,closed=false,proof=false,ready=false,buffer='',diagnostics='',terminalError;
  const admitted=new Promise((resolve,reject)=>{readyResolve=resolve;readyReject=reject;});
  const exited=new Promise((resolve,reject)=>{exitResolve=resolve;exitReject=reject;});exited.catch(()=>{});
  const primaryExited=new Promise(resolve=>{primaryResolve=resolve;});
  const outputFinished=new Promise(resolve=>{outputResolve=resolve;});
  let active=0,stopDeadline;
  const send=line=>{if(!closed&&child.stdin.writable)child.stdin.write(line+'\n');};
  const abort=()=>{
    if(closed||stopDeadline)return;
    send('STOP');
    // A blocked stdin relay or failed OS termination must not hold shutdown
    // forever. Closing the owner's sole job handle is the kernel fallback;
    // without the zero-member receipt callers retain their recovery record.
    stopDeadline=setTimeout(()=>{terminalError ||= fail('EXECUTION_OWNER_UNCONFIRMED','进程树停止确认超时，归属后端已请求退出');child.kill();},5000);stopDeadline.unref();
  };
  const deadline=setTimeout(()=>{terminalError=fail('EXECUTION_OWNER_TIMEOUT','进程归属后端启动超时');child.kill();},20000);deadline.unref();
  child.stdin.on('error',()=>{});
  child.stderr.on('data',bytes=>{if(diagnostics.length<16384)diagnostics+=bytes.toString().slice(0,16384-diagnostics.length);});
  child.stdout.setEncoding('utf8');
  child.stdout.on('data',text=>{
    buffer+=text;
    if(buffer.length>1048576){buffer='';terminalError=fail('EXECUTION_OWNER_PROTOCOL','进程归属回执超过上限');abort();return;}
    for(;;){const end=buffer.indexOf('\n');if(end<0)break;const line=buffer.slice(0,end);buffer=buffer.slice(end+1);
      try{const message=JSON.parse(line);
        if(message.type==='ready'){ready=true;clearTimeout(deadline);readyResolve(message.pid);}
        else if(message.type==='stdout'){if(!terminalError)onData(Buffer.from(message.data,'base64'));}
        else if(message.type==='stderr'){if(!terminalError)onErrorData(Buffer.from(message.data,'base64'));}
        else if(message.type==='stdout-end')outputResolve();
        else if(message.type==='stderr-end'){}
        else if(message.type==='members')active=message.active;
        else if(message.type==='primary-exit')primaryResolve(message.code);
        else if(message.type==='stopped'&&message.active===0)proof=true;
        else throw Error('Unknown owner frame');
      }catch(error){terminalError=error;abort();}
    }
  });
  child.on('error',error=>{terminalError=error;});
  child.on('close',(code)=>{
    closed=true;clearTimeout(deadline);clearTimeout(stopDeadline);signal?.removeEventListener('abort',abort);primaryResolve(null);outputResolve();
    const error=terminalError||fail('EXECUTION_OWNER_UNCONFIRMED','进程归属后端退出，进程树停止状态待核对');
    if(!ready)readyReject(Object.assign(error,{cause:diagnostics}));
    if(proof&&code===0&&!terminalError)exitResolve({stopped:true,activeProcesses:0,backend:'windows-job-object',name});
    else exitReject(Object.assign(error,{cause:diagnostics}));
  });
  send(Buffer.from(windowsProcessOwnerSource).toString('base64'));send(Buffer.from(JSON.stringify({program,args,cwd,name}),'utf8').toString('base64'));
  signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();
  const pid=await admitted;
  if(signal?.aborted){abort();await exited;signal.throwIfAborted();}
  send('START');
  return {pid,ownerPid:child.pid,name,exited,primaryExited,outputFinished,get activeProcesses(){return active;},
    write(bytes){send('INPUT:'+Buffer.from(bytes).toString('base64'));},endInput(){send('CLOSE_INPUT');},
    async stop(){abort();return exited;},
  };
}
