/** Observe a provider's final result exactly once, whether Pi consumes events,
 * calls result(), or does both. Keep the native stream's remaining methods. */
export function observeModelUsage<T extends {result:()=>Promise<any>}>(stream:T,record:(message:any)=>Promise<void>):T{
 let saved:Promise<void>|undefined;
 const save=(message:any)=>saved||=(async()=>{const usage=message?.usage;if(usage&&['input','output','cacheRead','cacheWrite'].some(key=>Number(usage[key])>0))await record(message);})();
 return new Proxy(stream,{get(target,key){
  if(key==='result')return async()=>{const message=await target.result();await save(message);return message;};
  if(key===Symbol.asyncIterator)return async function*(){for await(const event of target as any){if(event.type==='done')await save(event.message);else if(event.type==='error')await save(event.error);yield event;}};
  const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
 }});
}
