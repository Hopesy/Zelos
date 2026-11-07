import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, writeFile, cp, rm, lstat, realpath } from 'node:fs/promises';
import { join, resolve, relative, sep } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import yauzl from 'yauzl';
import {sharePreparation,preparationLock,publishPrepared} from './resource-preparation.mjs';
export async function hashFile(file) { const hash = createHash('sha256'); for await (const data of createReadStream(file)) hash.update(data); return hash.digest('hex'); }
export async function prepareNativeRuntime(runtime, cache, signal, options = {}) {
  signal?.throwIfAborted();
  const descriptor = options.descriptor || await readFile(join(runtime, 'native-runtime.json'), 'utf8').then(JSON.parse).catch(error => { if(error.code==='ENOENT')return null;throw error; });
  if (!descriptor) return runtime;
  if (descriptor.schema !== 1 || !/^[a-f0-9]{64}$/.test(descriptor.sha256) || !Array.isArray(descriptor.files) || descriptor.files.length > 100000 ||
      descriptor.files.some(file => !safePath(file.path) || !Number.isSafeInteger(file.bytes) || file.bytes < 0 || !/^[a-f0-9]{64}$/.test(file.sha256)) ||
      new Set(descriptor.files.map(file => file.path.toLowerCase())).size !== descriptor.files.length) throw Error('技能依赖包索引无效');
  const sourceIndex = options.sourceIndex ? Buffer.from(JSON.stringify(options.sourceIndex)) : await readFile(join(runtime, 'runtime-manifest.json')).catch(error => { if (error.code === 'ENOENT') return Buffer.alloc(0); throw error; });
  const identity = createHash('sha256').update(JSON.stringify(descriptor)).update(sourceIndex).digest('hex');
  const key = resolve(cache, identity);
  return sharePreparation('native:'+key,signal,undefined,async signal => {
    await mkdir(cache, {recursive:true});
    const root = await realpath(cache), target = join(root, identity), stage = target + '.' + randomUUID() + '.partial';
    const release = await preparationLock(root,target+'.lock',signal);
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
      if(valid)return target;
      await remove(target); await mkdir(stage);
      if(options.sourceIndex)await writeFile(join(stage,'runtime-manifest.json'),sourceIndex);
      else await cp(runtime,stage,{recursive:true,filter:file=>!['native-runtime.zip','native-runtime.json'].includes(relative(runtime,file))});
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
          await pipeline(await zip.openReadStreamPromise(entry),createWriteStream(output,{flags:'wx',mode:0o600}),{signal});
          if(await hashFile(output)!==file.sha256)throw Error('技能依赖文件校验失败');expected.delete(name);
        }
      }finally{zip.close();}
      if(expected.size)throw Error('技能依赖包缺少文件');
      signal?.throwIfAborted();await writeFile(join(stage,'.native-ready'),identity);await publishPrepared(stage,target,signal);return target;
    }finally{try { await remove(stage); } finally { await release(); }}
  });
}
export function safeRuntimePath(value){return typeof value==='string'&&value.length<1000&&!value.includes('\\')&&!value.split('/').some(part=>!part||part==='.'||part==='..'||/[<>:"|?*\x00-\x1f]/.test(part)||/[. ]$/.test(part)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part));}
const safePath=safeRuntimePath;
