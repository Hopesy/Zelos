import {randomUUID} from 'node:crypto';
import type {DeviceCall} from '../device-execution.js';

export type RunScope={taskId:string;runId:string;workspaceId:string};
export interface RunAuthority {
 authorize(call:DeviceCall,signal:AbortSignal):Promise<void>;
 retire(scope:RunScope,signal?:AbortSignal):Promise<void>;
}
export const unavailableRunAuthority:RunAuthority={
 async authorize(){throw Object.assign(Error('执行服务需要支持运行轮次核验，请更新服务并重新连接'),{code:'EXECUTOR_UPDATE_REQUIRED'});},
 async retire(){throw Object.assign(Error('运行轮次核验通道尚未连接'),{code:'DEVICE_UNAVAILABLE'});},
};

/** Nonces belong to one authenticated connection; closed connections settle all
 * requests. These controls grant no model-visible tool and carry no filesystem path. */
export class RunAuthorityClient implements RunAuthority {
 private pending=new Map<string,(error?:Error)=>void>();
 private closed=false;
 constructor(private send:(message:any)=>void,private timeoutMs=10000){}
 authorize(call:DeviceCall,signal:AbortSignal){return this.request('run-authorize',{callId:call.id},signal);}
 retire(scope:RunScope,signal?:AbortSignal){return this.request('run-retire',{scope},signal);}
 receive(message:any){
  if(message.type!=='run-authority-result')return false;
  this.pending.get(message.id)?.(message.ok===true?undefined:Object.assign(Error(String(message.error||'运行轮次核验失败').slice(0,1000)),{code:message.code||'EXECUTION_RUN_RELEASED'}));return true;
 }
 close(){this.closed=true;for(const finish of [...this.pending.values()])finish(Object.assign(Error('运行轮次核验通道已断开'),{code:'DEVICE_UNAVAILABLE'}));}
 private request(type:string,payload:any,signal?:AbortSignal){
  signal?.throwIfAborted();
  if(this.closed) return Promise.reject(Object.assign(Error('运行轮次核验通道已断开'),{code:'DEVICE_UNAVAILABLE'}));
  if(this.pending.size>=32)return Promise.reject(Object.assign(Error('运行轮次核验请求已满，请稍后重试'),{code:'EXECUTION_CONTROL_CAPACITY'}));
  return new Promise<void>((resolve,reject)=>{
   const id=randomUUID();
   const finish=(error?:Error)=>{if(!this.pending.delete(id))return;clearTimeout(timer);signal?.removeEventListener('abort',abort);error?reject(error):resolve();};
   const abort=()=>finish(signal?.reason instanceof Error?signal.reason:Error('运行轮次核验已取消'));
   const timer=setTimeout(()=>finish(Object.assign(Error('运行轮次核验超时'),{code:'DEVICE_UNAVAILABLE'})),this.timeoutMs);timer.unref();
   this.pending.set(id,finish);signal?.addEventListener('abort',abort,{once:true});
   try{if(signal?.aborted)abort();else this.send({type,id,...payload});}catch(error){finish(error as Error);}
  });
 }
}
