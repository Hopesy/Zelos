import {StringDecoder} from 'node:string_decoder';
import {randomUUID} from 'node:crypto';
import type {BashOperations} from '@earendil-works/pi-coding-agent';
import {startOwnedProcess} from '../native-process-owner.mjs';
import {nodeWorkerArgs} from '../node-worker.js';

export type OwnedShellProcess=Awaited<ReturnType<typeof startOwnedProcess>>;
type Pending={onData:(bytes:Buffer)=>void;resolve:(value:{exitCode:number|null})=>void;reject:(error:Error)=>void};

/** One task generation owns a Job and a reusable transport worker. Every
 * command still runs through Pi's public operations with its own environment. */
export async function createOwnedShellSession(cwd:string,env:NodeJS.ProcessEnv,signal:AbortSignal,name?:string){
 const pending=new Map<string,Pending>(),decoder=new StringDecoder('utf8');
 let buffer='',diagnostics='',terminal:Error|undefined;
 const failAll=(error:Error)=>{terminal ||= error;for(const request of pending.values())request.reject(terminal);pending.clear();};
 const args=nodeWorkerArgs(new URL('./owned-shell-worker.mjs',import.meta.url));
 const owner=await startOwnedProcess({program:process.execPath,args,cwd,env,signal,name,onErrorData:bytes=>{diagnostics=(diagnostics+bytes.toString()).slice(-16384);},onData:bytes=>{
   buffer+=decoder.write(bytes);if(buffer.length>1024*1024)throw Error('Shell output protocol exceeded capacity');
   for(;;){const end=buffer.indexOf('\n');if(end<0)break;const line=buffer.slice(0,end);buffer=buffer.slice(end+1);const message=JSON.parse(line);
    const request=pending.get(message.id);if(!request)throw Error('Shell output request identity was invalid');
    if(message.type==='data')request.onData(Buffer.from(message.data,'base64'));
    else if(message.type==='result'){pending.delete(message.id);request.resolve(message.result);}
    else if(message.type==='failure'){pending.delete(message.id);request.reject(Object.assign(Error(message.message),{code:message.code}));}
    else throw Error('Shell output protocol was invalid');
   }
  }});
 void owner.primaryExited.then(()=>owner.outputFinished).then(()=>failAll(signal.aborted&&signal.reason instanceof Error?signal.reason:Error('Shell worker exited before its result'+(diagnostics?'\n'+diagnostics:''))));
 void owner.exited.catch(error=>failAll(error));
 return {owner,
  async stop(){return owner.stop();},
  operations(shell:'bash'|'powershell',shellPath?:string):BashOperations{
   return {exec:async(command,directory,options)=>{
    options.signal?.throwIfAborted();signal.throwIfAborted();if(terminal)throw terminal;
    const id=randomUUID(),abort=()=>{void owner.stop().catch(error=>failAll(error));};
    const result=new Promise<{exitCode:number|null}>((resolve,reject)=>pending.set(id,{resolve,reject,onData:options.onData}));
    options.signal?.addEventListener('abort',abort,{once:true});
    try{
     owner.write(Buffer.from(JSON.stringify({id,shell,shellPath,command,cwd:directory,env:options.env||env,timeout:options.timeout})+'\n'));
     return await result;
    }catch(error){await owner.stop();throw error;}
    finally{options.signal?.removeEventListener('abort',abort);pending.delete(id);}
   }};
  },
 };
}
