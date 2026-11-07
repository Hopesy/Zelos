// Prepare each declared skill's private native runtime alongside its resources.
import {readdir,readFile,cp,stat} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const target=resolve(process.argv[2]||'apps/server/dist');
for(const entry of await readdir(join(target,'skill-runtimes'),{withFileTypes:true}).catch(()=>[])){
  if(!entry.isDirectory())continue;
  const runtime=join(target,'skill-runtimes',entry.name),cache=fileURLToPath(new URL(`../skills/${entry.name}/runtime/`,import.meta.url));
  const bundle=JSON.parse(await readFile(join(target,'builtin-skills',entry.name+'.json'),'utf8'));
  const descriptor=JSON.parse(Buffer.from(bundle.files.find(file=>file.path==='runtime.json').data,'base64').toString('utf8'));
  const ready=JSON.parse(await readFile(join(cache,'ready.json'),'utf8').catch(()=> '{}'));
  const digest=async name=>createHash('sha256').update(await readFile(join(cache,name))).digest('hex');
  const locked=await stat(join(cache,'package-lock.json')).catch(()=>null);
  const current=!locked||(ready.packageLockSha256===await digest('package-lock.json')&&ready.requirementsSha256===await digest('requirements.lock'));
  if(current&&ready.platform===process.platform&&ready.arch===process.arch){
    for(const dir of descriptor.nativeDependencies){
      if(typeof dir!=='string'||dir.startsWith('/')||dir.split(/[\\/]/).some(part=>!part||part==='..'||part.includes(':')))throw Error('Invalid native dependency path');
      await cp(join(cache,dir),join(runtime,dir),{recursive:true,filter:path=>!path.split(/[\\/]/).includes('__pycache__')});
    }
  }else{
    const result=spawnSync(process.execPath,[join(runtime,'setup.mjs')],{cwd:runtime,stdio:'inherit',windowsHide:true});
    if(result.status!==0)throw Error('Skill runtime preparation failed: '+entry.name);
  }
  console.log('Prepared private skill runtime: '+entry.name);
}
