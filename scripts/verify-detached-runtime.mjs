import {mkdir,cp,copyFile,writeFile,readdir,readFile,stat} from 'node:fs/promises';
import {join,relative} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import assert from 'node:assert/strict';
import {withBuildScratch,requireBuildSpace} from './build-scratch.mjs';
import {packageDesktopDependencies} from './package-desktop-service.mjs';
import {prepareDocumentCapabilities} from './prepare-document-capabilities.mjs';
import {pruneContainer} from './prune-container.mjs';
import {verifyPi} from '../apps/server/scripts/verify-pi.mjs';
import {importCapability} from '../apps/server/src/capability-artifacts.mjs';

const root=fileURLToPath(new URL('../',import.meta.url)),source=join(root,'apps/server');
await requireBuildSpace(tmpdir());
let scratchDirectory;
const result=await withBuildScratch(tmpdir(),'zelos-detached-verify-',async scratch=>{
  scratchDirectory=scratch;
  const service=join(scratch,'service'),output=join(scratch,'artifacts'),cache=join(scratch,'cache'),jobs=join(scratch,'jobs');
  console.log('Preparing isolated base dependency closure');
  const packages=await packageDesktopDependencies(source,service);
  await cp(join(source,'dist'),join(service,'dist'),{recursive:true,filter:path=>!path.endsWith('.map')&&!/^(builtin-skills|skill-runtimes)([\\/]|$)/.test(relative(join(source,'dist'),path))});
  for(const name of await readdir(source))if(name.endsWith('.cjs')||name==='cli-entry.mjs')await copyFile(join(source,name),join(service,name));
  const pruning=await pruneContainer(service);
  const originalCache=process.env.JITI_FS_CACHE;process.env.JITI_FS_CACHE=join(scratch,'jiti-cache');
  let pi;
  try{pi=await verifyPi(service);}finally{if(originalCache===undefined)delete process.env.JITI_FS_CACHE;else process.env.JITI_FS_CACHE=originalCache;}
  console.log('Base dependency closure and Pi version verified; preparing individual capabilities');
  const entries=await prepareDocumentCapabilities(source,output,undefined,{names:['documents','pdf-connector','legacy-storage'],scratchRoot:jobs,descriptorDirectory:join(service,'dist')});
  assert.deepEqual(await readdir(jobs),[],'Capability jobs must release their expanded files and temporary archives');
  for(const entry of entries)await importCapability(join(output,'capabilities',entry.manifest),cache);
  await copyFile(join(root,'tests/tooling/fixtures/detached-runtime-probe.mjs'),join(service,'verify.mjs'));
  const outputText=await new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,['verify.mjs'],{cwd:service,windowsHide:true,env:{...process.env,ZELOS_TEST_STORAGE_MANIFEST:join(output,'capabilities',entries.find(entry=>entry.name==='legacy-storage').manifest),ZELOS_CAPABILITY_CACHE:cache,ZELOS_IMAGE_PROFILE:'',DATABASE_URL:'',ZELOS_HOME:join(scratch,'home'),JITI_FS_CACHE:join(scratch,'jiti-cache')},stdio:['ignore','pipe','pipe']});
    let stdout='',stderr='';child.stdout.on('data',data=>{stdout+=data;});child.stderr.on('data',data=>{stderr+=data;});
    const timer=setTimeout(()=>{child.kill();},120000);
    child.once('error',error=>{clearTimeout(timer);reject(error);});
    child.once('exit',code=>{clearTimeout(timer);code===0?resolve(stdout):reject(Error(stderr||stdout||'Detached runtime probe failed'));});
  });
  const probe=JSON.parse(outputText.trim().split('\n').at(-1));assert.equal(probe.ok,true);
  let dependencyBytes=0,dependencyFiles=0;
  async function count(dir){for(const entry of await readdir(dir,{withFileTypes:true})){const file=join(dir,entry.name);if(entry.isDirectory())await count(file);else{dependencyBytes+=(await stat(file)).size;dependencyFiles++;}}}
  await count(join(service,'node_modules'));
  return {ok:true,piVersion:pi.version,packages:packages.length,dependencyBytes,dependencyFiles,pruning,capabilities:entries.map(({name,bytes})=>({name,bytes})),checks:probe.checks};
});
assert.equal(await stat(scratchDirectory).catch(()=>null),null,'Verification scratch directory must be removed');
await mkdir(join(root,'logs'),{recursive:true});
await writeFile(join(root,'logs/detached-runtime-verification.json'),JSON.stringify({...result,scratchCleaned:true},null,2)+'\n');
console.log(JSON.stringify({...result,scratchCleaned:true},null,2));
