// Build-only assembly of the desktop plugin's interpreter. The published engine
// owns its requirements and setup checks; the host reuses capability acquisition.
import {readFile,writeFile,mkdir,cp} from 'node:fs/promises';
import {join,dirname,basename} from 'node:path';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {acquireArtifact,prepareEmbeddedCapability,manifestSchema} from '../apps/server/src/capability-artifacts.mjs';
import {safeRuntimePath} from '../apps/server/src/native-runtime.mjs';
import {documentServiceCommand} from '../apps/server/src/document-mcp-command.mjs';

const require=createRequire(new URL('../apps/server/package.json',import.meta.url)),yauzl=require('yauzl');
const lockUrl=new URL('./recad-python.lock.json',import.meta.url);

// The archive SHA is pinned before deriving the per-file index. Extraction and
// repair then follow the same manifest validation as every other capability.
async function prepareLockedArchive(resource,lock,cache){
  const archive=await acquireArtifact(resource.archive,join(cache,'objects'));
  const zip=await yauzl.openPromise(archive,{strictFileNames:true}),files=[];let total=0;
  try{
    for await(const entry of zip.eachEntry()){
      const path=entry.fileName;
      if(!safeRuntimePath(path.replace(/\/$/,''))||entry.isEncrypted()||((entry.externalFileAttributes>>>16)&0xf000)===0xa000)throw Error('Python 资源包含无效路径');
      if(path.endsWith('/'))continue;
      if((total+=entry.uncompressedSize)>256*1024**2||files.length>=10000)throw Error('Python 资源超过构建上限');
      const digest=createHash('sha256');for await(const data of await zip.openReadStreamPromise(entry))digest.update(data);
      files.push({path,bytes:entry.uncompressedSize,sha256:digest.digest('hex')});
    }
  }finally{zip.close();}
  const manifest=manifestSchema.parse({schema:1,name:'recad-'+resource.name,platform:lock.platform,arch:lock.arch,archive:resource.archive,files,
    sourceIndex:{checksum:createHash('sha256').update('{}').digest('hex'),files:{}}});
  return (await prepareEmbeddedCapability(Buffer.from(JSON.stringify(manifest)),cache)).runtime;
}

export async function prepareRecadPython(runtime,cache){
  if(process.platform!=='win32')return; // Linux images use their declared Python environment.
  const lock=JSON.parse(await readFile(lockUrl,'utf8'));
  if(lock.schema!==1||lock.platform!==process.platform||lock.arch!==process.arch)throw Error('ReCAD 私有 Python 尚未提供该平台版本');
  const command=documentServiceCommand('cad',runtime),packageRoot=dirname(dirname(command));
  const pkg=JSON.parse(await readFile(join(packageRoot,'package.json'),'utf8'));
  if(pkg.name+'@'+pkg.version!==lock.package)throw Error('ReCAD Python 锁与引擎版本不一致');
  const requirements=Object.fromEntries((await readFile(join(packageRoot,'requirements.txt'),'utf8')).trim().split(/\r?\n/).map(line=>line.toLowerCase().split('==')));
  if(JSON.stringify(Object.entries(requirements).sort())!==JSON.stringify(Object.entries(lock.requirements).sort()))throw Error('ReCAD Python 锁与公开 requirements 不一致');
  const target=join(runtime,'python');await mkdir(target);
  for(const resource of lock.resources){
    const prepared=await prepareLockedArchive(resource,lock,cache),destination=resource.name==='python'?target:join(target,'Lib','site-packages');
    await cp(prepared,destination,{recursive:true,filter:path=>!['runtime-manifest.json','.native-ready'].includes(basename(path))});
  }
  // Keep isolation, using only relative paths so offline installation can move.
  await writeFile(join(target,'python312._pth'),'python312.zip\n.\nLib/site-packages\n');
  await cp(lockUrl,join(target,'resources.lock.json'));
  const python=join(target,'python.exe');
  const probe='import sys,json,importlib.metadata as m; import pymupdf,fontTools; print(json.dumps({"python":sys.version.split()[0],"requirements":{k:m.version(k) for k in ["pymupdf","fonttools"]}}))';
  const {stdout}=await promisify(execFile)(python,['-I','-B','-c',probe],{windowsHide:true,timeout:30000});
  const result=JSON.parse(stdout);
  if(result.python!==lock.python||JSON.stringify(result.requirements)!==JSON.stringify(lock.requirements))throw Error('ReCAD 私有 Python 版本检查失败');
  // Exercise the package's public readiness check as well as the pinned versions.
  await promisify(execFile)(process.execPath,[command,'setup','--python',python],{windowsHide:true,timeout:30000});
  return result;
}
