import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';

/** Parse incrementally: total history size does not impose a maintenance cap.
 * Native Pi still owns the in-memory entry index; this avoids an additional
 * whole-file Buffer, decoded string, line array and second parse. */
export async function readSessionJsonl(path: string) {
 const file=await open(path,'r'),entries:any[]=[],hash=createHash('sha256'),decoder=new TextDecoder('utf-8',{fatal:true});
 let pending='',bytes=0;
 const parse=(line:string)=>{if(line.trim())try{entries.push(JSON.parse(line));}catch{throw Error('原生会话包含损坏的 JSONL 记录，请先检查记录');}};
 try {
  const before=await file.stat();if(!before.isFile())throw Error('原生会话不是普通文件');
  const buffer=Buffer.alloc(256*1024);
  for(;;){const {bytesRead}=await file.read(buffer);if(!bytesRead)break;const chunk=buffer.subarray(0,bytesRead);bytes+=chunk.length;hash.update(chunk);pending+=decoder.decode(chunk,{stream:true});let end;
   while((end=pending.indexOf('\n'))>=0){parse(pending.slice(0,end));pending=pending.slice(end+1);}
  }
  pending+=decoder.decode();parse(pending);
  const after=await file.stat();if(bytes!==before.size||after.size!==before.size||after.mtimeMs!==before.mtimeMs)throw Error('原生会话正在变化，请稍后刷新');
  return {entries,version:hash.digest('hex'),size:bytes};
 }finally{await file.close();}
}
export async function sessionFileHash(path:string){
 const file=await open(path,'r'),hash=createHash('sha256');
 try{const buffer=Buffer.alloc(256*1024);for(;;){const {bytesRead}=await file.read(buffer);if(!bytesRead)break;hash.update(buffer.subarray(0,bytesRead));}return hash.digest('hex');}
 finally{await file.close();}
}
