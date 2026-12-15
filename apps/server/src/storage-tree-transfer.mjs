import {lstat,readdir,mkdir,copyFile,rename,unlink,rmdir,chmod,statfs,open} from 'node:fs/promises';
import {join,dirname,relative,isAbsolute} from 'node:path';
import {randomUUID} from 'node:crypto';
import { WindowsTransferMetadata } from './storage-windows-metadata.mjs';
import {safeStorageDirectory} from './storage-ledger.mjs';
import {transferInventory,transferFileHash,transferSameContent} from './storage-root-copy.mjs';
import {evaluateStorageBudget,evaluateStorageScopes} from './storage-budget.mjs';
const fail=(message)=>Object.assign(Error(message),{code:'STORAGE_ROOT_CHANGED'});
const stat=p=>lstat(p,{bigint:true}).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
const identity=s=>`${s.dev}:${s.ino}`;
const inside=(root,path)=>{const p=relative(root,path);return !isAbsolute(p)&&p!=='..'&&!p.startsWith('../')&&!p.startsWith('..\\');};

function metadataSame(a,b){return process.platform!=='win32'||a.entries.every((e,i)=>e.acl===b.entries[i].acl&&e.attributes===b.entries[i].attributes&&JSON.stringify(e.streams)===JSON.stringify(b.entries[i].streams));}
export async function transferBudget(to,manifest,policy,{instanceBytes=manifest.bytes,instanceFiles=manifest.files,remaining=manifest.bytes}={}){
 const s=await statfs(dirname(to),{bigint:true}),volume={availableBytes:Number(s.bavail*s.bsize),measuredAt:new Date().toISOString()};
 const decision=evaluateStorageBudget(policy,{volume,scanStatus:'complete',bytes:0,reservedBytes:remaining});
 const scope=evaluateStorageScopes(policy,{instance:{status:'complete',measuredAt:new Date().toISOString(),bytes:instanceBytes,files:instanceFiles,reservedBytes:0,reservedFiles:0}},{requestBytes:manifest.bytes,requestFiles:manifest.files});
 if(decision.admission==='refuse'||scope.admission==='refuse')throw Object.assign(Error('迁移复制峰值或目标卷余量不足'),{code:'STORAGE_BUDGET_EXCEEDED'});
}
async function verifyPrefix(source,target,size){
 const input=await open(source,'r'),output=await open(target,'r');try{const length=Number((await output.stat()).size);if(length>size)throw fail('暂存文件超出源文件长度');const a=Buffer.alloc(256*1024),b=Buffer.alloc(a.length);for(let offset=0;offset<length;){const count=Math.min(a.length,length-offset),left=await input.read(a,0,count,offset),right=await output.read(b,0,count,offset);if(left.bytesRead!==count||right.bytesRead!==count||!a.subarray(0,count).equals(b.subarray(0,count)))throw fail('暂存文件含变化内容');offset+=count;}}
 finally{await input.close();await output.close();}
}

export class TreeTransfer {
  #metadata=new WindowsTransferMetadata();
  close(){return this.#metadata.close();}
  async restoreMetadata(from,to,manifest){await this.#metadata.read(to,[...manifest.entries].reverse(),{source:from,restore:true});}
  async snapshot(root){const manifest=await transferInventory(root);manifest.entries=await this.#metadata.read(root,manifest.entries);manifest.bytes+=manifest.entries.reduce((n,e)=>n+(e.streams||[]).reduce((s,v)=>s+v.bytes,0),0);return manifest;}
  async verify(root,manifest,{identities=false}={}){const actual=await this.snapshot(root);if(!transferSameContent(actual,manifest)||!metadataSame(actual,manifest)||identities&&actual.entries.some((e,i)=>e.identity!==manifest.entries[i].identity))throw fail('迁移目录内容或身份已变化');return actual;}
  async prepare(from,to){const manifest=await this.snapshot(from);const result={...manifest,sourceIdentity:identity(await lstat(from,{bigint:true})),parentIdentity:identity(await lstat(dirname(to),{bigint:true})),staging:join(dirname(to),'.zelos-transfer-'+randomUUID()),stageIdentity:null,stage:'copying',copiedBytes:0};if(Buffer.byteLength(JSON.stringify(result))>16*1024*1024)throw fail('迁移清单达到16MiB上限');return result;}
  async publish(from,to,context,{save,check=async()=>{},onProgress,signal}={}){
   await safeStorageDirectory(dirname(to));if(identity(await lstat(dirname(to),{bigint:true}))!==context.parentIdentity||!inside(dirname(to),context.staging)||context.staging===to)throw fail('复制父目录或暂存位置已变化');
   if(context.stage==='copying'){
    await this.verify(from,context,{identities:true});let s=await stat(context.staging);
    if(!s){await mkdir(context.staging,{mode:0o700});s=await stat(context.staging);}
    await safeStorageDirectory(context.staging);if(context.stageIdentity?identity(s)!==context.stageIdentity:(await readdir(context.staging)).length)throw fail('复制暂存目录身份待核对');context.stageIdentity=identity(s);await save();
    const partial=await transferInventory(context.staging,{hash:false}),known=new Set(context.entries.map(e=>e.path));if(partial.entries.some(e=>!known.has(e.path)))throw fail('暂存目录含未知内容');
    let copied=0;
    for(const e of context.entries){signal?.throwIfAborted();if(!e.path)continue;const src=join(from,e.path),dst=join(context.staging,e.path);await safeStorageDirectory(dirname(dst));
     if(e.kind==='directory'){await mkdir(dst).catch(error=>{if(error.code!=='EEXIST')throw error;});await safeStorageDirectory(dst);continue;}
     const prior=await stat(dst);if(prior&&(!prior.isFile()||prior.isSymbolicLink()||prior.nlink!==1n))throw fail('暂存文件身份待核对');
     if(!prior||await transferFileHash(dst)!==e.hash){if(prior)await verifyPrefix(src,dst,e.bytes);await check();await copyFile(src,dst);const fd=await open(dst,'r+');try{await fd.sync();}finally{await fd.close();}}
     if(await transferFileHash(dst)!==e.hash)throw fail('复制文件内容核验失败');await chmod(dst,e.mode);copied+=e.bytes;context.copiedBytes=copied;await save();await onProgress?.({phase:'copied-file',path:e.path,copiedBytes:copied});
    }
    for(const e of [...context.entries].reverse())if(e.kind==='directory')await chmod(join(context.staging,e.path),e.mode);
    await this.#metadata.read(context.staging,[...context.entries].reverse(),{source:from,restore:true});
    await this.verify(from,context,{identities:true});await this.verify(context.staging,context);context.stage='publishing';await save();
   }
   if(context.stage==='publishing'){
    await check();const stage=await stat(context.staging),target=await stat(to);if(stage){if(identity(stage)!==context.stageIdentity||target)throw fail('复制发布目录身份待核对');await rename(context.staging,to);}
    if(identity(await lstat(to,{bigint:true}))!==context.stageIdentity)throw fail('复制目标目录已被替换');await this.verify(to,context);context.stage='published';await save();
   }
  }
  async cleanup(from,to,context,{signal}={}){
   if(!context.finalManifest)throw fail('等待迁移目标回读');await this.verify(to,context.finalManifest,{identities:true});
   const source=await stat(from);if(!source)return;if(identity(source)!==context.sourceIdentity)throw fail('原目录已被替换');
   // Verify all surviving source entries before deleting any, including streams
   // and ACLs. A crash during unlink resumes using the remaining manifest subset.
   const remaining=await this.snapshot(from),byPath=new Map(context.entries.map(e=>[e.path,e]));
   for(const e of remaining.entries){const old=byPath.get(e.path);if(!old||e.identity!==old.identity||e.kind!==old.kind||e.kind==='file'&&(e.hash!==old.hash||JSON.stringify(e.streams)!==JSON.stringify(old.streams))||e.acl!==old.acl)throw fail('原目录包含新增或变化内容，请核对后恢复');}
   for(const e of [...remaining.entries].reverse()){signal?.throwIfAborted();const path=join(from,e.path);await safeStorageDirectory(dirname(path));if(identity(await lstat(path,{bigint:true}))!==e.identity)throw fail('回收期间目录项身份变化');if(e.kind==='file'){if(await transferFileHash(path)!==e.hash)throw fail('回收期间文件变化');await unlink(path);}else await rmdir(path);}
  }
}
