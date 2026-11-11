import { readFile, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import {writeImmutableStorageFile} from '../storage-writes.mjs';
import {reserveStorageWrite} from '../storage-governance.mjs';
import { gzip, gunzip } from 'node:zlib';
import { promisify } from 'node:util';
const compress=promisify(gzip),decompress=promisify(gunzip);
export type ContentReference={hash:string;size:number;encoding:'gzip'};
export type StorageAdmission=(request:{bytes:number;files:number;signal?:AbortSignal})=>ReturnType<typeof reserveStorageWrite>;
const path=(root:string,hash:string)=>{if(!/^[a-f0-9]{64}$/.test(hash))throw Error('执行对象摘要无效');return join(root,'objects','sha256',hash.slice(0,2),hash+'.gz');};
export async function putContent(root:string,bytes:Buffer,admit:StorageAdmission=request=>reserveStorageWrite(root,request),signal?:AbortSignal):Promise<ContentReference>{
  signal?.throwIfAborted();
  const hash=createHash('sha256').update(bytes).digest('hex'),target=path(root,hash);
  const reference:ContentReference={hash,size:bytes.length,encoding:'gzip'};
  if(await lstat(target).then(()=>true,(error:NodeJS.ErrnoException)=>{if(error.code==='ENOENT')return false;throw error;})){
    await getContent(root,reference,bytes.length);return reference;
  }
  const compressed=await compress(bytes);
  await writeImmutableStorageFile(root,target,compressed,{signal,admit:()=>admit({bytes:compressed.length,files:1,signal})});
  return reference;
}
export async function getContent(root:string,reference:ContentReference,limit=128*1024*1024){
  if(reference.encoding!=='gzip'||!Number.isSafeInteger(reference.size)||reference.size<0||reference.size>limit)throw Error('执行对象大小或编码无效');
  const target=path(root,reference.hash),info=await lstat(target);if(!info.isFile()||info.isSymbolicLink())throw Error('执行对象文件无效');
  const bytes=await decompress(await readFile(target),{maxOutputLength:Math.max(1,reference.size)});
  if(bytes.length!==reference.size||createHash('sha256').update(bytes).digest('hex')!==reference.hash)throw Error('执行对象内容校验失败');return bytes;
}
export async function storeReceipt(root:string,value:any,admit?:StorageAdmission){
  if(value.result===undefined)return value;const bytes=Buffer.from(JSON.stringify(value.result));if(bytes.length<16384)return value;
  const {result,...metadata}=value;return {...metadata,storageVersion:2,resultObject:await putContent(root,bytes,admit)};
}
export async function loadReceipt(root:string,value:any){
  if(value.storageVersion!==2)return value;
  const {storageVersion,resultObject,...metadata}=value;return{...metadata,result:JSON.parse((await getContent(root,resultObject)).toString('utf8'))};
}
