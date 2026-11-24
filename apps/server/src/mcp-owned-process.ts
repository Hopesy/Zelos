import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {StringDecoder} from 'node:string_decoder';
import {ProcessStorage} from './storage-process.mjs';
import {nodeWorkerArgs} from './node-worker.js';

/** Only the host-to-client control channel changes. Pi still owns the MCP
 * transport, authentication, catalog, cancellation and tool execution. */
export async function createOwnedMcpProcess(budget:Awaited<ReturnType<ProcessStorage['prepare']>>,env:NodeJS.ProcessEnv,filesystem?:{readwritePaths:string[];readonlyPaths:string[];deniedPaths:string[]},cwd=budget.privateRoot){
  const child=new EventEmitter() as EventEmitter & {pid?:number;connected:boolean;closed:boolean;exitCode:number|null;signalCode:NodeJS.Signals|null;
    stderr:PassThrough;send:(message:any,callback?:(error:Error|null)=>void)=>boolean;kill:()=>boolean};
  child.on('error',()=>{});child.connected=true;child.closed=false;child.exitCode=null;child.signalCode=null;child.stderr=new PassThrough();
  const decoder=new StringDecoder('utf8');let buffer='';
  const owner=await budget.launch({filesystem,program:process.execPath,args:nodeWorkerArgs(new URL('./mcp-runner.mjs',import.meta.url)),cwd,
    env:{...env,ZELOS_MCP_PARENT_STDIO:'1'},onErrorData:(bytes:Buffer)=>child.stderr.write(bytes),onData:(bytes:Buffer)=>{
      buffer+=decoder.write(bytes);if(buffer.length>16*1024*1024)throw Error('MCP宿主通道消息超过上限');
      for(;;){const end=buffer.indexOf('\n');if(end<0)break;const line=buffer.slice(0,end);buffer=buffer.slice(end+1);child.emit('message',JSON.parse(line));}
    }});
  child.pid=owner.pid;
  child.send=(message,callback)=>{try{if(!child.connected)throw Error('MCP宿主通道已关闭');owner.write(Buffer.from(JSON.stringify(message)+'\n'));callback?.(null);return true;}catch(error){callback?.(error as Error);return false;}};
  child.kill=()=>{void owner.stop().catch(error=>child.emit('error',error));return true;};
  void owner.primaryExited.then((code:number|null)=>{child.connected=false;child.exitCode=code;child.emit('exit',code);void owner.stop().catch(()=>{});});
  void owner.exited.then(()=>{child.closed=true;child.emit('close',child.exitCode);}).catch(error=>{child.closed=true;child.emit('error',error);child.emit('close',child.exitCode);});
  return child;
}
