// Prepare each declared skill's private native runtime alongside its resources.
import {readdir,readFile,writeFile,cp,stat} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {withBuildScratch} from './build-scratch.mjs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const target=resolve(process.argv[2]||'apps/server/dist');
const repository=fileURLToPath(new URL('../',import.meta.url));
for(const entry of await readdir(join(target,'skill-runtimes'),{withFileTypes:true}).catch(()=>[])){
  if(!entry.isDirectory())continue;
  const runtime=join(target,'skill-runtimes',entry.name),cache=fileURLToPath(new URL(`../skills/${entry.name}/runtime/`,import.meta.url));
  const bundle=JSON.parse(await readFile(join(target,'builtin-skills',entry.name+'.json'),'utf8'));
  const descriptor=JSON.parse(Buffer.from(bundle.files.find(file=>file.path==='runtime.json').data,'base64').toString('utf8'));
  const ready=JSON.parse(await readFile(join(cache,'ready.json'),'utf8').catch(()=> '{}'));
  const digest=async name=>createHash('sha256').update(await readFile(join(runtime,name))).digest('hex');
  const locked=await stat(join(runtime,'package-lock.json')).catch(()=>null);
  const platformMatches=ready.platform===process.platform&&ready.arch===process.arch;
  const pythonMatches=platformMatches&&locked&&ready.requirementsSha256===await digest('requirements.lock');
  const current=platformMatches&&(!locked||(pythonMatches&&ready.packageLockSha256===await digest('package-lock.json')));
  const copyDependencies=(from,to)=>cp(from,to,{recursive:true,filter:path=>!path.split(/[\\/]/).includes('__pycache__')});
  async function installFrom(directory){
    for(const dir of descriptor.nativeDependencies){
      if(typeof dir!=='string'||dir.startsWith('/')||dir.split(/[\\/]/).some(part=>!part||part==='..'||part.includes(':')))throw Error('Invalid native dependency path');
      if(dir==='ready.json'&&entry.name==='digitize-drawing'){
        const metadata=JSON.parse(await readFile(join(directory,dir),'utf8'));
        metadata.python=join(runtime,'.venv',process.platform==='win32'?'python.exe':'bin/python');
        await writeFile(join(runtime,dir),JSON.stringify(metadata));
      }else await copyDependencies(join(directory,dir),join(runtime,dir));
    }
  }
  function setup(directory){
    const result=spawnSync(process.execPath,[join(directory,'setup.mjs')],{cwd:directory,stdio:'inherit',windowsHide:true});
    if(result.status!==0)throw Error('Skill runtime preparation failed: '+entry.name);
  }
  if(current){
    await installFrom(cache);
  }else if(entry.name==='digitize-drawing'){
    // Reuse the matching Python environment while installing the locked Node packages.
    await withBuildScratch(join(repository,'.Zelos-temp'),'skill-',async scratch=>{
      const stage=join(scratch,'skills',entry.name,'runtime');
      await cp(runtime,stage,{recursive:true,filter:path=>!descriptor.nativeDependencies.includes(path.slice(runtime.length+1))});
      if(pythonMatches)await copyDependencies(join(cache,'.venv'),join(stage,'.venv'));
      setup(stage);
      await installFrom(stage);
    });
  }else setup(runtime);
  console.log('Prepared private skill runtime: '+entry.name);
}
