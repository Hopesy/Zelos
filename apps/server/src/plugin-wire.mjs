import {mkdtempSync,mkdirSync,openSync,writeSync,closeSync,readSync,lstatSync,fstatSync,unlinkSync,rmdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
const chunkSize=192*1024;
export const wireLimits=Object.freeze({maxMessageBytes:128*1024*1024,maxBufferedBytes:256*1024*1024,maxAttachments:8});
/** Fail before publishing an event instead of silently dropping live values. */
export function assertEventData(value){
 if(value===undefined)return;
 JSON.stringify(value,(_key,item)=>{
  if(['function','symbol','bigint','undefined'].includes(typeof item)||typeof item==='number'&&!Number.isFinite(item)||item instanceof Map||item instanceof Set||item instanceof WeakMap||item instanceof WeakSet||ArrayBuffer.isView(item)||item instanceof ArrayBuffer||item&&typeof item==='object'&&!Array.isArray(item)&&Object.getPrototypeOf(item)!==Object.prototype&&Object.getPrototypeOf(item)!==null)
   throw Error('插件事件只能传输 JSON 数据；请把函数、流、句柄或二进制内容转换为可序列化数据');
  return item;
 });
}
/** Large objects are private pipe attachments. The receiver spools them to an
 * owned file rather than retaining an ever-growing line buffer. Paths never
 * come from a peer. Length, order and digest are verified before JSON parsing. */
function* wireFrames(value){
 const json=JSON.stringify(value);
 if(Buffer.byteLength(json)>wireLimits.maxMessageBytes)throw Error('插件消息超过单次传输容量，请将大型内容保存为文件后传递路径；会话记录未截断');
 if(Buffer.byteLength(json)<=chunkSize){yield json;return;}
 const bytes=Buffer.from(json),id=randomUUID();yield JSON.stringify({wire:'start',id,length:bytes.length});
 for(let offset=0;offset<bytes.length;offset+=chunkSize)yield JSON.stringify({wire:'chunk',id,offset,data:bytes.subarray(offset,offset+chunkSize).toString('base64')});
 yield JSON.stringify({wire:'end',id,sha256:createHash('sha256').update(bytes).digest('hex')});
}
export function sendWire(value,write){for(const frame of wireFrames(value))write(frame);}
export async function sendWireAsync(value,write){for(const frame of wireFrames(value))await write(frame);}
export class WireReceiver{
 constructor(directory,limits={},admission){
  this.directory=directory;this.attachments=new Map();this.closed=false;this.limits={...wireLimits,...limits};
  this.admission=admission;this.reservations=new Map();
  for(const key of Object.keys(wireLimits))if(!Number.isSafeInteger(this.limits[key])||this.limits[key]<1||this.limits[key]>wireLimits[key])throw Error('Invalid plugin transport limits');
 }
 async receiveAsync(message){
  if(!this.admission)return this.receive(message);
  if(message?.wire==='start'){
   this.validateStart(message);await this.admission.verify(this.directory);
   const held=await this.admission.reserve(message.length);this.reservations.set(message.id,held);
  }
  try{if(message?.wire){if(message.wire!=='chunk')await this.admission.verify(this.directory);this.reservations.get(message.id)?.signal.throwIfAborted();}const result=this.receive(message);
   if(message?.wire==='end')await this.settle(message.id,true);return result;
  }catch(error){if(message?.id&&!this.attachments.has(message.id))await this.settle(message.id);throw error;}
 }
 async settle(id,verified=false){const held=this.reservations.get(id);if(!held)return;if(!verified)await this.admission.verify();await held.finish({actualBytes:0,actualFiles:0,keepOnError:true});this.reservations.delete(id);}
 async closeAsync(){if(this.admission&&this.attachments.size)await this.admission.verify(this.directory);this.close();for(const id of this.reservations.keys())await this.settle(id);}
 validateStart(message){
  if(this.closed||!/^[a-f0-9-]{36}$/.test(message.id||'')||this.attachments.has(message.id)||this.reservations.has(message.id)||!Number.isSafeInteger(message.length)||message.length<1)throw Error('插件附件声明无效');
  const reserved=[...this.attachments.values()].reduce((sum,state)=>sum+state.length,0);
  if(message.length>this.limits.maxMessageBytes||reserved+message.length>this.limits.maxBufferedBytes||this.attachments.size>=this.limits.maxAttachments)throw Error('插件传输超出容量，已拒绝附件；会话记录未截断');
 }
 receive(message){
  if(!message?.wire)return message;
  if(this.closed)throw Error('插件消息接收器已关闭');
  if(!/^[a-f0-9-]{36}$/.test(message.id||''))throw Error('插件附件标识无效');
  if(message.wire==='start'){
   if(this.attachments.has(message.id)||!Number.isSafeInteger(message.length)||message.length<1)throw Error('插件附件声明无效');
   const reserved=[...this.attachments.values()].reduce((sum,state)=>sum+state.length,0);
   if(message.length>this.limits.maxMessageBytes||reserved+message.length>this.limits.maxBufferedBytes||this.attachments.size>=this.limits.maxAttachments)
    throw Error('插件传输超出容量，已拒绝附件；会话记录未截断');
   if(!this.directory)this.directory=mkdtempSync(join(tmpdir(),'zelos-plugin-wire-'));
   mkdirSync(this.directory,{recursive:true,mode:0o700});
   const path=join(this.directory,message.id),fd=openSync(path,'wx+',0o600);this.attachments.set(message.id,{path,fd,identity:fstatSync(fd,{bigint:true}),length:message.length,size:0,hash:createHash('sha256')});return;
  }
  const state=this.attachments.get(message.id);if(!state)throw Error('插件附件不存在：'+message.id);
  try{
   if(message.wire==='chunk'){
    if(message.offset!==state.size||typeof message.data!=='string'||message.data.length>chunkSize*2)throw Error('插件附件分块顺序或长度无效');
    const bytes=Buffer.from(message.data,'base64');if(bytes.length>chunkSize||state.size+bytes.length>state.length)throw Error('插件附件超出声明长度');
    let written=0;while(written<bytes.length)written+=writeSync(state.fd,bytes,written,bytes.length-written);
    state.hash.update(bytes);state.size+=bytes.length;return;
   }
   if(message.wire!=='end'||state.size!==state.length||state.hash.digest('hex')!==message.sha256)throw Error('插件附件校验失败');
   const bytes=Buffer.alloc(state.length);let offset=0;while(offset<bytes.length){const count=readSync(state.fd,bytes,offset,bytes.length-offset,offset);if(!count)throw Error('插件附件读取不完整');offset+=count;}
   if(createHash('sha256').update(bytes).digest('hex')!==message.sha256)throw Error('插件附件读取内容已变化');const value=JSON.parse(bytes.toString('utf8'));this.remove(message.id);return value;
  }catch(error){this.remove(message.id);throw Error(`插件附件 ${message.id} 无法处理：${error.message}；原始会话内容仍保留，请重新加载插件后重试`);}
 }
 remove(id){const state=this.attachments.get(id);if(!state)return;if(state.fd!==undefined){closeSync(state.fd);state.fd=undefined;}try{const value=lstatSync(state.path,{bigint:true});if(!value.isFile()||value.isSymbolicLink()||value.nlink!==1n||value.dev!==state.identity.dev||value.ino!==state.identity.ino)throw Object.assign(Error('插件附件文件身份已变化'),{code:'STORAGE_ROOT_CHANGED'});unlinkSync(state.path);}catch(error){if(error.code!=='ENOENT')throw error;}this.attachments.delete(id);}
 close(){this.closed=true;for(const id of this.attachments.keys())this.remove(id);if(this.directory)try{rmdirSync(this.directory);}catch{}}
}

/** Serialize asynchronous disk admission while keeping domain callbacks concurrent. */
export function receiveWireStream(input,receiver,receive,onError,{prefix=''}={}){
 let buffer='',pending=Promise.resolve(),queued=0,failed=false;
 input.setEncoding('utf8');input.on('data',chunk=>{
  if(failed)return;buffer+=chunk;
  for(;;){const end=buffer.indexOf('\n');if(end<0)break;const line=buffer.slice(0,end);buffer=buffer.slice(end+1);const offset=prefix?line.indexOf(prefix):0;if(offset<0)continue;
   input.pause();queued++;pending=pending.then(async()=>{if(failed)return;const message=await receiver.receiveAsync(JSON.parse(line.slice(offset+prefix.length)));if(message)receive(message);}).catch(error=>{failed=true;onError(error);}).finally(()=>{if(--queued===0&&!failed)input.resume();});
  }
  if(Buffer.byteLength(buffer)>1024*1024){failed=true;onError(Error('插件传输帧超过上限'));}
 });
 return {drained:()=>pending};
}
