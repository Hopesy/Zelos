import {mkdir,readFile,writeFile,rm,stat,lstat,realpath,readdir} from 'node:fs/promises';
import {createReadStream,createWriteStream} from 'node:fs';
import {join,dirname,resolve} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {Readable,Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {sharePreparation,publishPrepared} from './resource-preparation.mjs';
import {z} from 'zod';
import {hashFile,prepareNativeRuntime,safeRuntimePath} from './native-runtime.mjs';
import {reserveStorageWrite,publishBudgetedFile,storageByteLimit} from './storage-governance.mjs';
import {lockManagedResource,StorageResourceUse} from './storage-resource-lifecycle.mjs';
import {openStorageLedger} from './storage-ledger.mjs';
import {StorageResources} from './storage-resources.mjs';

const digest=z.string().regex(/^[a-f0-9]{64}$/);
const webUrl=z.string().url().refine(value=>{const url=new URL(value);return ['http:','https:'].includes(url.protocol)&&!url.username&&!url.password;});
export const artifactReference=z.object({sha256:digest,bytes:z.number().int().positive().max(2*1024**3),urls:z.array(webUrl).max(5).default([])}).strict();
export const capabilityReference=z.object({platform:z.string().regex(/^[a-z0-9-]+$/),arch:z.string().regex(/^[a-z0-9-]+$/),manifest:artifactReference}).strict();
export const manifestSchema=z.object({schema:z.literal(1),name:z.string().min(1).max(120),platform:z.string(),arch:z.string(),
  archive:artifactReference,files:z.array(z.object({path:z.string(),bytes:z.number().int().nonnegative(),sha256:digest}).strict()).min(1).max(100000),
  sourceIndex:z.object({checksum:digest,files:z.record(z.string(),digest)}).strict(),
}).strict().superRefine((value,ctx)=>{
  const files=new Map(value.files.map(file=>[file.path,file.sha256]));
  if(value.files.some(file=>!safeRuntimePath(file.path)||['runtime-manifest.json','.native-ready'].includes(file.path)) ||
      new Set(value.files.map(file=>file.path.toLowerCase())).size!==value.files.length ||
      Object.entries(value.sourceIndex.files).some(([path,digest])=>!safeRuntimePath(path)||files.get(path)!==digest) ||
      createHash('sha256').update(JSON.stringify(value.sourceIndex.files)).digest('hex')!==value.sourceIndex.checksum ||
      value.files.reduce((sum,file)=>sum+file.bytes,0)>2*1024**3)
    ctx.addIssue({code:'custom',message:'运行环境文件索引无效'});
});
async function validFile(file,ref){return await lstat(file).then(s=>s.isFile()&&!s.isSymbolicLink()&&s.size===ref.bytes,()=>false)&&await hashFile(file)===ref.sha256;}
export async function acquireArtifact(raw,cache,signal,progress=()=>{},use,onResource){
  const ref=artifactReference.parse(raw);await mkdir(cache,{recursive:true});const root=await realpath(cache),target=join(root,ref.sha256);
  const managed=await lockManagedResource(root,target,{category:'download',family:'artifact',version:ref.sha256},signal);
  const release=()=>managed.release();
  const ready=async()=>{const reference=await managed.ready(use);onResource?.(reference);return target;};
  let reservation,retainedBytes=0,retainedFiles=0,published=false,cleanupFailed=false;
  try{
    signal?.throwIfAborted();if(await validFile(target,ref))return await ready();
    managed.assertMutable();
    if(!ref.urls.length)throw Error(`请先导入运行环境资源包（${ref.sha256.slice(0,12)}），或配置该版本的下载地址`);
    const previous=await lstat(target).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
    reservation=await reserveStorageWrite(root,{bytes:ref.bytes,files:1,signal});signal=reservation.signal;
    let failure;
    for(const source of ref.urls){
      const temporary=target+'.'+randomUUID()+'.partial';
      try{
        signal?.throwIfAborted();let url=source,response;
        for(let redirects=0;redirects<=5;redirects++){
          webUrl.parse(url);response=await fetch(url,{redirect:'manual',signal:AbortSignal.any([...(signal?[signal]:[]),AbortSignal.timeout(30*60*1000)])});
          if([301,302,303,307,308].includes(response.status)){const location=response.headers.get('location');await response.body?.cancel();if(!location||redirects===5)throw Error('运行环境下载重定向无效');url=new URL(location,url).href;continue;}break;
        }
        if(!response?.ok||!response.body)throw Error('运行环境下载失败：HTTP '+response?.status);
        const declared=Number(response.headers.get('content-length'));if(declared&&declared!==ref.bytes){await response.body.cancel();throw Error('运行环境下载长度与清单不符');}
        let bytes=0,last=0;progress({phase:'downloading',sha256:ref.sha256,bytes,total:ref.bytes});
        const counter=new Transform({transform(chunk,_encoding,callback){bytes+=chunk.length;if(bytes>ref.bytes)return callback(Error('运行环境下载超过清单大小'));if(Date.now()-last>250){last=Date.now();progress({phase:'downloading',sha256:ref.sha256,bytes,total:ref.bytes});}callback(null,chunk);}});
        await pipeline(Readable.fromWeb(response.body),counter,createWriteStream(temporary,{flags:'wx',mode:0o600}),{signal});
        if(!await validFile(temporary,ref))throw Error('运行环境文件校验失败');
        signal?.throwIfAborted();await publishPrepared(temporary,target,signal);
        retainedBytes=Math.max(0,ref.bytes-(previous?.isFile()?previous.size:0));retainedFiles=previous?.isFile()?0:1;published=true;return await ready();
      }catch(error){signal?.throwIfAborted();failure=error;}finally{try{await rm(temporary,{force:true});}catch(error){cleanupFailed=true;throw error;}}
    }
    throw failure||Error('运行环境下载失败');
  }finally{try{await release();}finally{if(reservation){if(cleanupFailed)await reservation.abandon();else await reservation.finish({actualBytes:retainedBytes,actualFiles:retainedFiles,outcome:published?'completed':signal?.aborted?'cancelled':'failed'});}}}
}
export { capabilityCache } from './storage-paths.mjs';
// A pinned Skill can carry an upstream archive's small manifest. Registration
// uses the same content-addressed objects and preparation path as offline import.
export async function prepareEmbeddedCapability(bytes,cache,signal,progress,options={}){
  signal?.throwIfAborted();
  if(bytes.length>8*1024*1024)throw Error('运行环境清单超过 8 MiB');
  const manifest=manifestSchema.parse(JSON.parse(bytes.toString('utf8')));
  if(manifest.platform!==process.platform||manifest.arch!==process.arch)throw Error('运行环境清单平台不匹配');
  const sha256=createHash('sha256').update(bytes).digest('hex'),objects=join(cache,'objects');
  await mkdir(objects,{recursive:true});const target=join(objects,sha256),temporary=target+'.'+randomUUID()+'.partial';
  const managed=await lockManagedResource(objects,target,{category:'download',family:'artifact',version:sha256},signal),release=()=>managed.release();
  try{signal?.throwIfAborted();if(!await validFile(target,{bytes:bytes.length,sha256})){managed.assertMutable();await publishBudgetedFile(objects,target,temporary,{bytes:bytes.length,signal},async activeSignal=>{activeSignal.throwIfAborted();await writeFile(temporary,bytes,{flag:'wx'});});}await managed.ready();}
  finally{await rm(temporary,{force:true});await release();}
  return prepareCapability({platform:manifest.platform,arch:manifest.arch,manifest:{sha256,bytes:bytes.length,urls:[]}},cache,signal,progress,options);
}
export async function prepareCapability(raw,cache,signal,progress,options={}){
  if(options.use)signal=AbortSignal.any([...(signal?[signal]:[]),options.use.signal]);
  const ref=capabilityReference.parse(raw);
  if(ref.platform!==process.platform||ref.arch!==process.arch)throw Error('运行环境与本机平台不匹配');
  if(ref.manifest.bytes>8*1024*1024)throw Error('运行环境清单超过 8 MiB');
  const prepared=await sharePreparation('capability:'+resolve(cache)+'\0'+ref.manifest.sha256,signal,progress,async(signal,progress)=>{
    const use=new StorageResourceUse({writer:'host'}),dependencies=[];
    signal=AbortSignal.any([signal,use.signal]);
    try{
    const objects=join(cache,'objects'),file=await acquireArtifact(ref.manifest,objects,signal,progress,use,value=>dependencies.push(value)),manifest=manifestSchema.parse(JSON.parse(await readFile(file,'utf8')));
    if(manifest.platform!==ref.platform||manifest.arch!==ref.arch)throw Error('运行环境清单平台不匹配');
    const archive=await acquireArtifact(manifest.archive,objects,signal,progress,use,value=>dependencies.push(value));
    progress({phase:'extracting',name:manifest.name,sha256:ref.manifest.sha256});
    const runtime=await prepareNativeRuntime(dirname(file),join(cache,'runtimes'),signal,{archive,descriptor:{schema:1,sha256:manifest.archive.sha256,files:manifest.files},sourceIndex:manifest.sourceIndex,use,family:'capability-runtime',onResource:value=>dependencies.push(value)});
    const directory=join(cache,'prepared');await mkdir(directory,{recursive:true});
    const record=join(directory,ref.manifest.sha256+'.json'),temporary=record+'.'+randomUUID()+'.partial';
    const managed=await lockManagedResource(directory,record,{category:'capability',family:'capability:'+manifest.name,version:ref.manifest.sha256,offline:options.offline===true},signal);
    let reference;
    try{
      const value={name:manifest.name,sha256:ref.manifest.sha256,platform:manifest.platform,arch:manifest.arch,bytes:manifest.archive.bytes,runtime:resolve(runtime)};
      const previous=await readFile(record,'utf8').then(JSON.parse).catch(error=>{if(error.code==='ENOENT'||error instanceof SyntaxError)return null;throw error;});
      if(!previous||Object.entries(value).some(([key,item])=>previous[key]!==item)){
        managed.assertMutable();const recordBytes=Buffer.from(JSON.stringify({...value,preparedAt:new Date().toISOString()}));
        await publishBudgetedFile(directory,record,temporary,{bytes:recordBytes.length,signal},async activeSignal=>{activeSignal.throwIfAborted();await writeFile(temporary,recordBytes,{flag:'wx'});});
      }
      reference=await managed.ready(use,dependencies);
    }finally{await managed.release();}
    progress({phase:'ready',name:manifest.name,sha256:ref.manifest.sha256});return {runtime,checksum:manifest.sourceIndex.checksum,resource:reference};
    }finally{await use.close();}
  });
  signal?.throwIfAborted();
  if(options.use)await options.use.retain(prepared.resource,{signal});
  if(options.offline){const ledger=await openStorageLedger(prepared.resource.coordinator);try{new StorageResources(ledger).setProtection(prepared.resource.resourceId,{offline:true});}finally{ledger.close();}}
  return prepared;
}

export async function listCapabilities(cache){
  const directory=join(cache,'prepared'),files=await readdir(directory).catch(error=>{if(error.code==='ENOENT')return [];throw error;}),values=[];
  for(const file of files.filter(name=>/^[a-f0-9]{64}\.json$/.test(name))){
    const value=JSON.parse(await readFile(join(directory,file),'utf8'));
    if(typeof value.runtime!=='string'||!value.runtime.startsWith(resolve(cache,'runtimes')+ (process.platform==='win32'?'\\':'/')))continue;
    const ready=await stat(join(value.runtime,'.native-ready')).then(s=>s.isFile(),()=>false);
    values.push({...value,runtime:undefined,ready});
  }
  return values;
}

// Called only after an explicit desktop file selection. The artifact manifest
// binds its adjacent archive by hash; imported resources use the same cache.
export async function importCapability(file,cache,signal,progress){
  const path=await realpath(file);if((await stat(path)).size>8*1024*1024)throw Error('运行环境清单超过 8 MiB');
  const manifest=manifestSchema.parse(JSON.parse(await readFile(path,'utf8')));
  if(manifest.platform!==process.platform||manifest.arch!==process.arch)throw Error('运行环境与本机平台不匹配');
  const archive=join(dirname(path),manifest.archive.sha256+'.zip');
  if(!await validFile(archive,manifest.archive))throw Error('请选择与完整资源归档位于同一目录的清单文件');
  const objects=join(cache,'objects');await mkdir(objects,{recursive:true});
  const manifestHash=await hashFile(path);
  for(const [source,hash]of [[archive,manifest.archive.sha256],[path,manifestHash]]){
    signal?.throwIfAborted();const target=join(objects,hash),temporary=target+'.'+randomUUID()+'.partial';
    const managed=await lockManagedResource(objects,target,{category:'download',family:'artifact',version:hash,offline:true},signal),release=()=>managed.release();
    try{
      const bytes=source===archive?manifest.archive.bytes:(await stat(path)).size;
      if(await validFile(target,{bytes,sha256:hash})){await managed.ready();continue;}
      managed.assertMutable();
      await publishBudgetedFile(objects,target,temporary,{bytes,signal},async activeSignal=>{
        await pipeline(createReadStream(source),storageByteLimit(bytes),createWriteStream(temporary,{flags:'wx',mode:0o600}),{signal:activeSignal});
        if(await hashFile(temporary)!==hash)throw Error('导入期间资源发生变化');
      });
      await managed.ready();
    }finally{await rm(temporary,{force:true});await release();}
  }
  const ref={platform:manifest.platform,arch:manifest.arch,manifest:{sha256:manifestHash,bytes:(await stat(path)).size,urls:[]}};
  await prepareCapability(ref,cache,signal,progress,{offline:true});return {name:manifest.name,...ref};
}
