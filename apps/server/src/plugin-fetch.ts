import { remoteStream } from './http.js';

/** Pull-driven network bridge: at most one response chunk waits in the pipe. */
export function pluginFetch(signal:AbortSignal){
 const streams=new Map<string,{controller:AbortController;body?:Awaited<ReturnType<typeof remoteStream>>['body'];reader?:AsyncIterator<Buffer>}>();
 signal.addEventListener('abort',()=>{for(const item of streams.values()){item.controller.abort();item.body?.destroy();}streams.clear();},{once:true});
 return async(method:string,args:any[])=>{
  const [id,value,options={}]=args;
  if(method==='fetch.cancel'){const item=streams.get(id);streams.delete(id);item?.controller.abort();item?.body?.destroy();return;}
  if(method==='fetch.read'){
   const item=streams.get(id);if(!item?.reader)throw Error('网络响应已关闭');
   try{const next=await item.reader.next();if(next.done){streams.delete(id);item.body?.destroy();return {done:true};}return {done:false,data:Buffer.from(next.value).toString('base64')};}
   catch(error){streams.delete(id);item.body?.destroy();throw error;}
  }
  if(method!=='fetch.open')throw Error('网络桥接操作无效');
  if(streams.has(id))throw Error('网络请求标识重复');
  const controller=new AbortController(),item:{controller:AbortController;body?:Awaited<ReturnType<typeof remoteStream>>['body'];reader?:AsyncIterator<Buffer>}={controller};streams.set(id,item);
  try{
   const response=await remoteStream(value,{...options,body:options.body===undefined?undefined:Buffer.from(options.body,'base64'),signal:AbortSignal.any([signal,controller.signal]),redirects:options.redirect==='manual'?0:5,timeout:60000});
   if(options.redirect==='error'&&[301,302,303,307,308].includes(response.status)){response.body.destroy();throw Error('请求不允许重定向');}
   item.body=response.body;item.reader=response.body[Symbol.asyncIterator]();
   return {status:response.status,headers:response.headers,url:response.url};
  }catch(error){streams.delete(id);controller.abort();throw error;}
 };
}
