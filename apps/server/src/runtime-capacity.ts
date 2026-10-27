/** FIFO capacity, independent of task/model budgets. Waiting never fails work;
 * cancellation removes the waiter immediately and does not consume a slot. */
export class RuntimeCapacity {
  private held=new Set<string>();
  private closed=false;
  private queue:{key:string;resolve:()=>void;reject:(e:Error)=>void;signal?:AbortSignal;abort:()=>void}[]=[];
  constructor(readonly limit:number){}
  restore(key:string){this.held.add(key);}
  release(key:string){this.held.delete(key);this.drain();}
  get waiting(){return this.queue.length;}
  acquire(key:string,signal?:AbortSignal){
    signal?.throwIfAborted();
    if(this.closed)return Promise.reject(new Error('云端服务正在重启'));
    if(this.held.has(key))return Promise.resolve();
    return new Promise<void>((resolve,reject)=>{
      const item={key,resolve,reject,signal,abort:()=>{this.queue=this.queue.filter(i=>i!==item);reject(new Error('等待云端环境已取消'));this.drain();}};
      this.queue.push(item);signal?.addEventListener('abort',item.abort,{once:true});this.drain();
    });
  }
  private drain(){
    while(this.queue.length&&this.held.size<this.limit){
      const item=this.queue.shift()!;item.signal?.removeEventListener('abort',item.abort);
      if(item.signal?.aborted){item.reject(new Error('等待云端环境已取消'));continue;}
      this.held.add(item.key);item.resolve();
    }
  }
  close(){this.closed=true;for(const i of this.queue){i.signal?.removeEventListener('abort',i.abort);i.reject(new Error('云端服务正在重启'));}this.queue=[];}
}
