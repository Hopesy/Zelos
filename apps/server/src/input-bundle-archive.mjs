import {createHash} from 'node:crypto';
import {dirname,join,relative,resolve,sep} from 'node:path';
import {pipeline} from 'node:stream/promises';
import {Transform} from 'node:stream';
import yauzl from 'yauzl';
import {createReadStream,lstat,mkdir,open,readFile,readdir,rename,rm,writeFile} from './guarded-fs.mjs';
import {workspacePath} from './workspace.js';
import {bundleLimits,bundleManifestName,bundlePath,inputBundleManifest} from './input-bundle-contract.js';
import {publishPrepared} from './resource-preparation.mjs';

async function hashFile(path,signal){
  const hash=createHash('sha256');for await(const bytes of createReadStream(path,{signal})){signal?.throwIfAborted();hash.update(bytes);}return hash.digest('hex');
}
function entryName(entry){
  const type=(entry.externalFileAttributes>>>16)&0xf000;
  if(entry.isEncrypted()||(type&&type!==0x8000&&type!==0x4000))throw Error('输入包含加密文件或特殊链接');
  const directory=entry.fileName.endsWith('/');
  if(!bundlePath.safeParse(directory?entry.fileName.slice(0,-1):entry.fileName).success||directory&&entry.uncompressedSize!==0||type===0x4000&&!directory)
    throw Error('输入包条目路径或类型无效');
  return entry.fileName;
}
async function boundedBytes(zip,entry,limit,signal){
  if(entry.uncompressedSize>limit)throw Error('输入包清单超过上限');
  const chunks=[];let total=0;const stream=await zip.openReadStreamPromise(entry);
  try{for await(const bytes of stream){signal?.throwIfAborted();total+=bytes.length;if(total>limit)throw Error('输入包清单超过上限');chunks.push(bytes);}}
  finally{stream.destroy();}
  return Buffer.concat(chunks);
}

/** Validate the immutable upload before admission, without expanding its payload. */
export async function inspectInputBundle(archive,reference,signal){
  signal?.throwIfAborted();const stat=await lstat(archive);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||stat.size>bundleLimits.archive)throw Error('输入包文件大小或类型无效');
  if(await hashFile(archive,signal)!==reference.sha256)throw Error('输入包 SHA256 与声明不一致');
  const zip=await yauzl.openPromise(archive,{strictFileNames:true});let manifest,manifestBytes;const entries=new Map(),names=new Set();let count=0;
  try{
    for await(const entry of zip.eachEntry()){
      signal?.throwIfAborted();if(++count>bundleLimits.files*2+1)throw Error('输入包条目数超过上限');
      const name=entryName(entry),key=name.replace(/\/$/,'').normalize('NFC').toLowerCase();
      if(names.has(key))throw Error('输入包条目重复');names.add(key);
      if(name.endsWith('/'))continue;
      if(name===bundleManifestName){
        manifestBytes=await boundedBytes(zip,entry,bundleLimits.manifest,signal);
        if(createHash('sha256').update(manifestBytes).digest('hex')!==reference.manifestSha256)throw Error('输入包清单 SHA256 与声明不一致');
        manifest=inputBundleManifest.parse(JSON.parse(manifestBytes.toString('utf8')));
      }else entries.set(name,entry.uncompressedSize);
    }
    if(!manifest)throw Error('输入包缺少 bundle-manifest.json');
    if(entries.size!==manifest.files.length||manifest.files.some(file=>entries.get(file.path)!==file.bytes))throw Error('输入包文件与清单不一致');
    // Empty directory entries must be parents of declared files, never extra payload.
    const allowed=new Set([bundleManifestName]);
    for(const file of manifest.files){const parts=file.path.split('/');for(let n=1;n<=parts.length;n++)allowed.add(parts.slice(0,n).join('/').normalize('NFC').toLowerCase());}
    if([...names].some(name=>!allowed.has(name)))throw Error('输入包目录与清单不一致');
    return {manifest,manifestBytes,bytes:manifest.files.reduce((n,file)=>n+file.bytes,0)};
  }finally{zip.close();}
}

async function verifyExpanded(root,manifest,manifestSha256,signal){
  const expected=new Map(manifest.files.map(file=>[file.path,file])),directories=new Set(['']);
  for(const file of manifest.files){const parts=file.path.split('/');for(let n=1;n<parts.length;n++)directories.add(parts.slice(0,n).join('/'));}
  let count=0;
  async function visit(dir){
    for(const entry of await readdir(join(root,dir),{withFileTypes:true})){
      signal?.throwIfAborted();if(++count>bundleLimits.files*2+1)throw Error('输入包展开目录条目超过上限');
      const name=dir?dir+'/'+entry.name:entry.name;
      if(entry.isSymbolicLink())throw Error('输入包展开目录含链接');
      if(entry.isDirectory()){if(!directories.has(name))throw Error('输入包展开目录已变化');await visit(name);continue;}
      const file=expected.get(name),stat=await lstat(join(root,name));
      if(!stat.isFile()||stat.nlink!==1||name!==bundleManifestName&&(!file||stat.size!==file.bytes))throw Error('输入包展开文件已变化');
      if(await hashFile(join(root,name),signal)!==(name===bundleManifestName?manifestSha256:file.sha256))throw Error('输入包展开文件 SHA256 已变化');
      if(file)expected.delete(name);
    }
  }
  const index=await workspacePath(root,bundleManifestName),stat=await lstat(index);
  if(!stat.isFile()||stat.nlink!==1||stat.size>bundleLimits.manifest||await hashFile(index,signal)!==manifestSha256)throw Error('输入包展开清单已变化');
  await visit('');if(expected.size)throw Error('输入包展开文件缺失');
}

/** Stage, verify, then atomically expose evidence at a deterministic task-local path. */
export async function expandInputBundle(archive,reference,root,signal,inspected){
  const checked=inspected||await inspectInputBundle(archive,reference,signal);
  const path=`input/bundles/${reference.fileId}`,target=await workspacePath(root,path);
  // A task has one running host. Reclaim its own interrupted stage on recovery.
  const stageRelative=`input/bundles/.${reference.fileId}.partial`,stage=await workspacePath(root,stageRelative);
  const removeStage=async()=>{
    const inside=relative(resolve(root),resolve(stage));if(!inside.startsWith('input'+sep+'bundles'+sep)||inside.split(sep).length!==3)throw Error('输入包临时目录位置无效');
    await rm(stage,{recursive:true,force:true});
  };
  await removeStage();
  const existing=await lstat(target).catch(error=>{if(error.code!=='ENOENT')throw error;});
  if(existing){if(!existing.isDirectory()||existing.isSymbolicLink())throw Error('输入包展开目录类型无效');await verifyExpanded(target,checked.manifest,reference.manifestSha256,signal);return {path,files:checked.manifest.files.length,bytes:checked.bytes};}
  await mkdir(dirname(stage),{recursive:true});await mkdir(stage);
  try{
    const zip=await yauzl.openPromise(archive,{strictFileNames:true}),expected=new Map(checked.manifest.files.map(file=>[file.path,file]));
    try{
      for await(const entry of zip.eachEntry()){
        signal?.throwIfAborted();const name=entryName(entry);if(name.endsWith('/')||name===bundleManifestName)continue;
        const file=expected.get(name);if(!file||entry.uncompressedSize!==file.bytes)throw Error('输入包条目已变化');
        const output=await workspacePath(stage,name);await mkdir(dirname(output),{recursive:true});
        const handle=await open(output,'wx',0o600),hash=createHash('sha256');let bytes=0;
        const meter=new Transform({transform(chunk,encoding,done){bytes+=chunk.length;if(bytes>file.bytes)return done(Error('输入包文件超过声明大小'));hash.update(chunk);done(null,chunk);}});
        try{await pipeline(await zip.openReadStreamPromise(entry),meter,handle.createWriteStream({autoClose:true}),{signal});}
        finally{await handle.close();}
        if(bytes!==file.bytes||hash.digest('hex')!==file.sha256)throw Error('输入包文件 SHA256 或大小校验失败');expected.delete(name);
      }
      if(expected.size)throw Error('输入包展开文件缺失');
    }finally{zip.close();}
    signal?.throwIfAborted();await writeFile(join(stage,bundleManifestName),checked.manifestBytes,{flag:'wx',mode:0o600});
    await publishPrepared(stage,target,signal,rename);return {path,files:checked.manifest.files.length,bytes:checked.bytes};
  }finally{await removeStage();}
}
