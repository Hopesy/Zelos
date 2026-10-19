import {randomUUID} from 'node:crypto';

export function bridgedFetch(host){return async(input,options)=>{
 const request=new Request(input,options),id=randomUUID();request.signal.throwIfAborted();
 const cancel=()=>host('fetch.cancel',[id]).catch(()=>{}),abort=()=>{void cancel();};
 request.signal.addEventListener('abort',abort,{once:true});
 const finished=()=>request.signal.removeEventListener('abort',abort);
 try{
  const value=await host('fetch.open',[id,request.url,{method:request.method,headers:Object.fromEntries(request.headers),redirect:request.redirect,
   body:['GET','HEAD'].includes(request.method)?undefined:Buffer.from(await request.arrayBuffer()).toString('base64')}]);
  request.signal.throwIfAborted();
  const empty=request.method==='HEAD'||[204,205,304].includes(value.status);
  let body=empty?null:new ReadableStream({
   async pull(controller){try{request.signal.throwIfAborted();const chunk=await host('fetch.read',[id]);if(chunk.done){finished();controller.close();}else controller.enqueue(new Uint8Array(Buffer.from(chunk.data,'base64')));}catch(error){finished();controller.error(error);await cancel();}},
   async cancel(){finished();await cancel();},
  },{highWaterMark:0});
  if(empty){finished();await cancel();}
  const headers=new Headers(Object.entries(value.headers).filter(([,v])=>v!==undefined).map(([k,v])=>[k,Array.isArray(v)?v.join(', '):String(v)]));
  if(body&&['gzip','deflate'].includes(headers.get('content-encoding')))body=body.pipeThrough(new DecompressionStream(headers.get('content-encoding')));
  const response=new Response(body,{status:value.status,headers});Object.defineProperty(response,'url',{value:value.url});Object.defineProperty(response,'redirected',{value:value.url!==request.url});
  return response;
 }catch(error){finished();await cancel();throw error;}
};}
