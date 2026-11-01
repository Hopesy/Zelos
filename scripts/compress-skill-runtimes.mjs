import { readFile, readdir, stat, lstat, writeFile, rm, realpath } from 'node:fs/promises';
import { join, resolve, relative, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { hashFile } from '../apps/server/src/native-runtime.mjs';
const require = createRequire(new URL('../apps/desktop/package.json',import.meta.url));
export async function compressSkillRuntimes(target) {
  const root=await realpath(join(target,'skill-runtimes'));
  const builderRequire=createRequire(require.resolve('electron-builder'));
  const {getPath7za}=builderRequire('app-builder-lib/out/toolsets/7zip.js');
  for(const entry of await readdir(root,{withFileTypes:true})){
    if(!entry.isDirectory())continue;
    const runtime=join(root,entry.name),bundle=JSON.parse(await readFile(join(target,'builtin-skills',entry.name+'.json'),'utf8'));
    const descriptor=JSON.parse(Buffer.from(bundle.files.find(file=>file.path==='runtime.json').data,'base64').toString());
    // Keep only the source identity and readiness metadata outside the archive.
    // Unicode skill assets stay intact inside ZIP and no longer force NSIS's
    // slower Shell CopyFiles extraction path for the entire application.
    const native=(await readdir(runtime)).filter(value=>!['runtime-manifest.json','ready.json','native-runtime.zip','native-runtime.json'].includes(value));
    const files=[];
    async function walk(file){const item=await lstat(file);if(item.isSymbolicLink())throw Error('Native runtime link');if(item.isDirectory()){for(const name of await readdir(file))await walk(join(file,name));}else if(item.isFile())files.push({path:relative(runtime,file).replaceAll('\\','/'),bytes:item.size,sha256:await hashFile(file)});}
    for(const dir of native){if(typeof dir!=='string'||dir.split(/[\\/]/).some(part=>!part||part==='..'||part.includes(':')))throw Error('Invalid native dependency');await walk(join(runtime,dir));}
    const archive=join(runtime,'native-runtime.zip');
    const packed=spawnSync(await getPath7za(),['a','-tzip','-mx=6',archive,...native],{cwd:runtime,windowsHide:true,encoding:'utf8'});
    if(packed.status!==0)throw Error(packed.stderr||'Native runtime compression failed');
    const checked=spawnSync(await getPath7za(),['t',archive],{windowsHide:true,encoding:'utf8'});if(checked.status!==0)throw Error('Native archive integrity check failed');
    await writeFile(join(runtime,'native-runtime.json'),JSON.stringify({schema:1,sha256:await hashFile(archive),files}));
    for(const dir of native){const path=resolve(runtime,dir),rel=relative(root,path);if(rel.startsWith('..')||!rel.startsWith(entry.name+sep)||await realpath(path)!==path)throw Error('Unexpected runtime staging path');await rm(path,{recursive:true,force:true});}
    console.log(`Compressed ${entry.name}: ${files.length} files, ${Math.round(files.reduce((sum,item)=>sum+item.bytes,0)/1048576)} MiB -> ${Math.round((await stat(archive)).size/1048576)} MiB`);
  }
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await compressSkillRuntimes(resolve(process.argv[2]));
