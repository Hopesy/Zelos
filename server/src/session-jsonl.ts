import { createHash } from 'node:crypto';
import { open,copyFile,rename,unlink } from 'node:fs/promises';
import {randomUUID} from 'node:crypto';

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

/** Only a torn final append is recoverable. Complete malformed lines and
 * invalid ancestry still fail closed. Caller owns the session writer. */
export async function repairSessionTail(path:string){
 try{await readSessionJsonl(path);return;}catch(error){if((error as NodeJS.ErrnoException).code)throw error;}
 const file=await open(path,'r'),stat=await file.stat();let boundary=-1;
 try{
  if(!stat.size)return;
  const last=Buffer.alloc(1);await file.read(last,0,1,stat.size-1);if(last[0]===10)throw Error('原生会话的完整记录损坏，不能自动删除');
  const buffer=Buffer.alloc(65536);
  for(let end=stat.size;end>0;){const start=Math.max(0,end-buffer.length),size=end-start;await file.read(buffer,0,size,start);const index=buffer.subarray(0,size).lastIndexOf(10);if(index>=0){boundary=start+index+1;break;}end=start;}
 }finally{await file.close();}
 if(boundary<=0)throw Error('原生会话没有完整的可恢复记录');
 const version=await sessionFileHash(path),stage=`${path}.repair-${randomUUID()}`,backup=`${path}.torn-${version}.bak`;
 try{
  await copyFile(path,stage);const output=await open(stage,'r+');try{await output.truncate(boundary);await output.sync();}finally{await output.close();}
  const parsed=await readSessionJsonl(stage);if(parsed.entries[0]?.type!=='session')throw Error('原生会话缺少有效头部');
  const known=new Set<string>();for(const entry of parsed.entries.slice(1)){if(!entry.id||known.has(entry.id)||entry.parentId&&!known.has(entry.parentId))throw Error('原生会话条目关系损坏，不能自动恢复');known.add(entry.id);}
  if(await sessionFileHash(path)!==version)throw Error('原生会话正在变化，未执行尾部恢复');
  await copyFile(path,backup);if(await sessionFileHash(backup)!==version||await sessionFileHash(path)!==version)throw Error('原生会话正在变化，未执行尾部恢复');
  await rename(stage,path);return {backup,removedBytes:stat.size-boundary};
 }finally{await unlink(stage).catch(error=>{if(error.code!=='ENOENT')throw error;});}
}
