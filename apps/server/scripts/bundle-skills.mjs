import { mkdir, writeFile, readFile, readdir, cp, stat, rm } from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join,relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import { builtinSkill, builtinSkillNames } from '../src/builtin-skills.ts';
const output = new URL('../dist/builtin-skills/', import.meta.url);
await mkdir(output, { recursive: true });
// TypeScript preserves outputs of deleted sources. Retire these known legacy
// resources on incremental builds as well as clean release builds.
for (const path of ['cad-mcp.mjs','cad-mcp.mjs.map','terminal-verifier.js','terminal-verifier.js.map','executor/bash.js','executor/bash.js.map','builtin-skills/terminal-strip.json'])
  await rm(new URL(`../dist/${path}`,import.meta.url),{force:true});
await cp(new URL('../../../packages/scene-library/',import.meta.url),new URL('../dist/scenario-packages/scene-library/',import.meta.url),{recursive:true});
for (const name of builtinSkillNames) {
  const source=fileURLToPath(new URL(`../../../skills/${name}/runtime/`,import.meta.url));
  if(await stat(source).catch(()=>null)){
    const descriptor=new URL(`../../../skills/${name}/runtime.json`,import.meta.url);
    const declared=JSON.parse(await readFile(descriptor,'utf8'));
    // V2 source runtimes are part of the immutable caller-owned Skill export.
    // Preserve its checksum and resources; capability archives prepare on demand.
    if(declared.format==='zelos.skill-runtime.v2'){
      const index=JSON.parse(await readFile(join(source,'runtime-manifest.json'),'utf8'));
      if(createHash('sha256').update(JSON.stringify(index.files)).digest('hex')!==declared.checksum)throw Error('Skill runtime index differs: '+name);
      for(const [path,hash]of Object.entries(index.files))if(createHash('sha256').update(await readFile(join(source,path))).digest('hex')!==hash)throw Error('Skill runtime resource differs: '+name+'/'+path);
      await writeFile(new URL(`${name}.json`,output),JSON.stringify(await builtinSkill(name)));
      continue;
    }
    const files={},ignored=new Set(['.venv','node_modules','__pycache__','.git','ready.json','runtime-manifest.json']);
    // Retired source checkouts may remain locally; distributed engines come
    // exclusively from this skill's locked zelos-recad/zelos-repdf packages.
    if(name==='digitize-drawing')ignored.add('recad');
    async function walk(dir){for(const item of (await readdir(dir,{withFileTypes:true})).sort((a,b)=>a.name<b.name?-1:1)){
      if(ignored.has(item.name)||item.name.endsWith('.pyc'))continue;
      const path=join(dir,item.name);if(item.isSymbolicLink())throw Error('Linked skill runtime resource');
      if(item.isDirectory())await walk(path);else files[relative(source,path).replaceAll('\\','/')]=createHash('sha256').update(await readFile(path)).digest('hex');
    }}await walk(source);
    const checksum=createHash('sha256').update(JSON.stringify(files)).digest('hex');
    const manifest={...declared,checksum,image:`zelos-skill-${name}:${checksum.slice(0,16)}`};
    await writeFile(descriptor,JSON.stringify(manifest,null,2)+'\n');
    const target=new URL(`../dist/skill-runtimes/${name}/`,import.meta.url);
    const runtimeOutput=fileURLToPath(new URL('../dist/skill-runtimes/',import.meta.url));
    if(relative(runtimeOutput,fileURLToPath(target))!==name)throw Error('Invalid skill runtime output path');
    // Native dependencies are provisioned during packaging. Remove leftovers
    // from previous builds so source output contains only declared resources.
    await rm(target,{recursive:true,force:true});await mkdir(target,{recursive:true});
    await cp(source,target,{recursive:true,filter:path=>!relative(source,path).split(/[\\/]/).some(part=>ignored.has(part)||part.endsWith('.pyc'))});
    await writeFile(new URL('runtime-manifest.json',target),JSON.stringify({checksum,files}));
    await writeFile(join(source,'runtime-manifest.json'),JSON.stringify({checksum,files}));
  }
  await writeFile(new URL(`${name}.json`, output), JSON.stringify(await builtinSkill(name)));
}
