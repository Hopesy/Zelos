import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, writeFile, rm, lstat, realpath, opendir } from 'node:fs/promises';
import { join, resolve, relative, sep } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import yauzl from 'yauzl';
import {sharePreparation,publishPrepared} from './resource-preparation.mjs';
import {lockManagedResource} from './storage-resource-lifecycle.mjs';
import {reserveStorageWrite} from './storage-governance.mjs';
import {inspectStorage} from './storage-inventory.mjs';
import {estimateStorageFootprint} from './storage-budget.mjs';
export async function hashFile(file) { const hash = createHash('sha256'); for await (const data of createReadStream(file)) hash.update(data); return hash.digest('hex'); }
async function copyRuntimeSources(source, destination, meter, signal, path = '', depth = 0) {
  if (depth > 64) throw Error('运行环境源目录层数超过上限');
  for await (const entry of await opendir(join(source, path))) {
    signal.throwIfAborted();
    const name = path ? path + '/' + entry.name : entry.name;
    if (['native-runtime.zip', 'native-runtime.json'].includes(name)) continue;
    const from = join(source, name), to = join(destination, name), info = await lstat(from);
    if (info.isSymbolicLink()) throw Error('运行环境源目录包含链接');
    if (info.isDirectory()) { await mkdir(to); await copyRuntimeSources(source, destination, meter, signal, name, depth + 1); }
    else if (info.isFile()) {
      await meter.add(0, 1);
      await pipeline(createReadStream(from), meter.stream(), createWriteStream(to, { flags: 'wx', mode: info.mode & 0o777 }), { signal });
    } else throw Error('运行环境源目录包含特殊文件');
  }
}
export async function prepareNativeRuntime(runtime, cache, signal, options = {}) {
  if(options.use)signal=AbortSignal.any([...(signal?[signal]:[]),options.use.signal]);
  signal?.throwIfAborted();
  const descriptor = options.descriptor || await readFile(join(runtime, 'native-runtime.json'), 'utf8').then(JSON.parse).catch(error => { if(error.code==='ENOENT')return null;throw error; });
  if (!descriptor) return runtime;
  if (descriptor.schema !== 1 || !/^[a-f0-9]{64}$/.test(descriptor.sha256) || !Array.isArray(descriptor.files) || descriptor.files.length > 100000 ||
      descriptor.files.some(file => !safePath(file.path) || !Number.isSafeInteger(file.bytes) || file.bytes < 0 || !/^[a-f0-9]{64}$/.test(file.sha256)) ||
      new Set(descriptor.files.map(file => file.path.toLowerCase())).size !== descriptor.files.length) throw Error('技能依赖包索引无效');
  const sourceIndex = options.sourceIndex ? Buffer.from(JSON.stringify(options.sourceIndex)) : await readFile(join(runtime, 'runtime-manifest.json')).catch(error => { if (error.code === 'ENOENT') return Buffer.alloc(0); throw error; });
  const identity = createHash('sha256').update(JSON.stringify(descriptor)).update(sourceIndex).digest('hex');
  const key = resolve(cache, identity);
  const prepared=await sharePreparation('native:'+key,signal,undefined,async signal => {
    await mkdir(cache, {recursive:true});
    const root = await realpath(cache), target = join(root, identity), stage = target + '.' + randomUUID() + '.partial';
    const managed = await lockManagedResource(root,target,{category:'capability',family:options.family||'native:'+createHash('sha256').update(resolve(runtime)).digest('hex'),version:identity},signal);
    const release = () => managed.release();
    let reservation,retainedBytes=0,retainedFiles=0,published=false,usageKnown=true;
    const remove = async value => { if (!relative(root,resolve(value)).startsWith(identity) || relative(root,resolve(value)).includes(sep)) throw Error('技能缓存位置无效'); await rm(value,{recursive:true,force:true,maxRetries:3}); };
    try {
      const archive = options.archive || join(runtime,'native-runtime.zip');
      if(await hashFile(archive)!==descriptor.sha256)throw Error('技能依赖包校验失败');
      let valid = await readFile(join(target,'.native-ready'),'utf8').then(value=>value===identity,()=>false);
      if(valid){
        for(const file of descriptor.files){
          signal?.throwIfAborted();const local=join(target,file.path);
          if (!safePath(file.path) || await lstat(local).then(value=>!value.isFile()||value.isSymbolicLink()||value.size!==file.bytes,()=>true) || await hashFile(local)!==file.sha256){valid=false;break;}
          const resolved=await realpath(local);if(!resolved.startsWith(target+sep)){valid=false;break;}
        }
      }
      if(valid)return {target,reference:await managed.ready()};
      managed.assertMutable();
      const before=await inspectStorage(target,{kind:'development',timeoutMs:30000});
      if(!['missing','complete'].includes(before.status))throw Error('运行环境旧目录用量扫描尚未完整');
      const source=options.sourceIndex?{bytes:sourceIndex.length,files:1,status:'complete'}:await inspectStorage(runtime,{kind:'development',timeoutMs:30000});
      if(source.status!=='complete')throw Error('运行环境源目录用量扫描尚未完整');
      const footprint=estimateStorageFootprint([
        {key:'previous',bytes:before.bytes,files:before.files,present:true},
        {key:'expanded',bytes:descriptor.files.reduce((sum,file)=>sum+file.bytes,0),files:descriptor.files.length,present:false},
        {key:'copied-source',bytes:source.bytes,files:source.files,present:false},
        {key:'ready-marker',bytes:64,files:1,present:false},
      ]);
      reservation=await reserveStorageWrite(root,{bytes:footprint.additionalBytes,files:footprint.additionalFiles,signal});signal=reservation.signal;
      let writtenBytes=0,writtenFiles=0;
      const meter={
        async add(bytes,files=0){writtenBytes+=bytes;writtenFiles+=files;await reservation.ensure(writtenBytes,writtenFiles);},
        stream(maxBytes=Number.MAX_SAFE_INTEGER){let bytes=0;return new Transform({transform(chunk,_encoding,callback){
          bytes+=chunk.length;if(bytes>maxBytes)return callback(Object.assign(Error('技能依赖展开超过清单大小'),{code:'STORAGE_WRITE_LIMIT'}));
          meter.add(chunk.length).then(()=>callback(null,chunk),callback);
        }});},
      };
      await remove(target); await mkdir(stage);
      if(options.sourceIndex){await meter.add(sourceIndex.length,1);await writeFile(join(stage,'runtime-manifest.json'),sourceIndex);}
      else await copyRuntimeSources(runtime,stage,meter,signal);
      const expected=new Map(descriptor.files.map(file=>[file.path,file]));
      const zip=await yauzl.openPromise(archive);let total=0,count=0;
      try {
        for await(const entry of zip.eachEntry()){
          signal?.throwIfAborted();
          const name=entry.fileName;
          if(!safePath(name.replace(/\/$/,''))||entry.isEncrypted()||((entry.externalFileAttributes>>>16)&0xf000)===0xa000)throw Error('技能依赖包含无效条目');
          if(name.endsWith('/'))continue;
          const file=expected.get(name); if(!file||file.bytes!==entry.uncompressedSize)throw Error('技能依赖条目与索引不符');
          total+=entry.uncompressedSize;if(total>2*1024**3||++count>100000)throw Error('技能依赖包超过上限');
          const output=join(stage,name);await mkdir(resolve(output,'..'),{recursive:true});
          await meter.add(0,1);
          await pipeline(await zip.openReadStreamPromise(entry),meter.stream(file.bytes),createWriteStream(output,{flags:'wx',mode:0o600}),{signal});
          if(await hashFile(output)!==file.sha256)throw Error('技能依赖文件校验失败');expected.delete(name);
        }
      }finally{zip.close();}
      if(expected.size)throw Error('技能依赖包缺少文件');
      signal?.throwIfAborted();await meter.add(64,1);await writeFile(join(stage,'.native-ready'),identity);await reservation.check();await publishPrepared(stage,target,signal);published=true;usageKnown=false;
      const after=await inspectStorage(target,{kind:'development',timeoutMs:30000});
      if(after.status!=='complete')throw Error('运行环境发布后用量扫描尚未完整');
      retainedBytes=Math.max(0,after.bytes-before.bytes);retainedFiles=Math.max(0,after.files-before.files);usageKnown=true;return {target,reference:await managed.ready()};
    }finally{
      try { await remove(stage); } catch(error) {usageKnown=false;throw error;}
      finally{try{await release();}finally{if(reservation){if(!usageKnown)await reservation.abandon();else await reservation.finish({actualBytes:retainedBytes,actualFiles:retainedFiles,outcome:published?'completed':signal?.aborted?'cancelled':'failed'});}}}
    }
  });
  signal?.throwIfAborted();
  if(options.use)await options.use.retain(prepared.reference,{signal});
  options.onResource?.(prepared.reference);
  return prepared.target;
}
export function safeRuntimePath(value){return typeof value==='string'&&value.length<1000&&!value.includes('\\')&&!value.split('/').some(part=>!part||part==='.'||part==='..'||/[<>:"|?*\x00-\x1f]/.test(part)||/[. ]$/.test(part)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part));}
const safePath=safeRuntimePath;
