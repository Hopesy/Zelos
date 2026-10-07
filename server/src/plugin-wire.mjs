import {mkdtempSync,mkdirSync,openSync,writeSync,closeSync,readFileSync,unlinkSync,rmdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
const chunkSize=192*1024;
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
 if(Buffer.byteLength(json)<=chunkSize){yield json;return;}
 const bytes=Buffer.from(json),id=randomUUID();yield JSON.stringify({wire:'start',id,length:bytes.length});
 for(let offset=0;offset<bytes.length;offset+=chunkSize)yield JSON.stringify({wire:'chunk',id,offset,data:bytes.subarray(offset,offset+chunkSize).toString('base64')});
 yield JSON.stringify({wire:'end',id,sha256:createHash('sha256').update(bytes).digest('hex')});
}
export function sendWire(value,write){for(const frame of wireFrames(value))write(frame);}
export async function sendWireAsync(value,write){for(const frame of wireFrames(value))await write(frame);}
export class WireReceiver{
 constructor(directory){this.directory=directory;this.attachments=new Map();this.closed=false;}
 receive(message){
  if(!message?.wire)return message;
  if(this.closed)throw Error('插件消息接收器已关闭');
  if(!/^[a-f0-9-]{36}$/.test(message.id||''))throw Error('插件附件标识无效');
  if(message.wire==='start'){
   if(this.attachments.has(message.id)||!Number.isSafeInteger(message.length)||message.length<1)throw Error('插件附件声明无效');
   if(!this.directory)this.directory=mkdtempSync(join(tmpdir(),'zelos-plugin-wire-'));
   mkdirSync(this.directory,{recursive:true,mode:0o700});
   const path=join(this.directory,message.id);this.attachments.set(message.id,{path,fd:openSync(path,'wx',0o600),length:message.length,size:0,hash:createHash('sha256')});return;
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
   closeSync(state.fd);state.fd=undefined;const value=JSON.parse(readFileSync(state.path,'utf8'));this.remove(message.id);return value;
  }catch(error){this.remove(message.id);throw Error(`插件附件 ${message.id} 无法处理：${error.message}；原始会话内容仍保留，请重新加载插件后重试`);}
 }
 remove(id){const state=this.attachments.get(id);if(!state)return;this.attachments.delete(id);if(state.fd!==undefined)closeSync(state.fd);try{unlinkSync(state.path);}catch{}}
 close(){this.closed=true;for(const id of this.attachments.keys())this.remove(id);if(this.directory)try{rmdirSync(this.directory);}catch{}}
}
