import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {SkillRuntime,skillRuntimeBinding} from '../dist/skill-runtime.js';
import {importCapability,prepareEmbeddedCapability} from '../src/capability-artifacts.mjs';
import {capabilityFixture,digest} from './helpers/capability-fixture.mjs';
import {exportEmbeddedSkillCapabilities} from '../../../scripts/prepare-skill-capabilities.mjs';
import {openStorageLedger} from '../src/storage-ledger.mjs';
import {storageLocation} from '../src/storage-governance.mjs';

test('Skill runtime verifies dependency metadata, prepares through the common cache, and leaves loaded resources unchanged',async t=>{
  const fixture=await capabilityFixture(t);await fixture.seed();
  await mkdir(join(fixture.root,'state'),{recursive:true});await writeFile(join(fixture.root,'state','layout.json'),JSON.stringify({version:3,scope:'local'}));
  const previous=process.env.ZELOS_CAPABILITY_CACHE;process.env.ZELOS_CAPABILITY_CACHE=fixture.cache;
  t.after(()=>previous===undefined?delete process.env.ZELOS_CAPABILITY_CACHE:process.env.ZELOS_CAPABILITY_CACHE=previous);
  const skill=join(fixture.root,'skill'),runtime=join(skill,'runtime');await mkdir(runtime,{recursive:true});
  const sources={'entry.mjs':'import {readFile,writeFile} from "node:fs/promises"; import {join} from "node:path"; const request=JSON.parse(await readFile(process.argv[2],"utf8")); await writeFile(join(request.private,"result.json"),JSON.stringify({value:{dependency:request.resources.example,environment:request.environmentDirectory}}));',
    'dependency.json':fixture.manifestBytes.toString()};
  const files=Object.fromEntries(Object.entries(sources).map(([path,source])=>[path,digest(source)])),checksum=digest(JSON.stringify(files));
  for(const [path,source]of Object.entries(sources))await writeFile(join(runtime,path),source);
  await writeFile(join(runtime,'runtime-manifest.json'),JSON.stringify({checksum,files}));
  const manifest={format:'zelos.skill-runtime.v2',entry:'entry.mjs',checksum,resources:[{name:'example',platform:process.platform,arch:process.arch,manifest:'dependency.json'}],commands:{prepare:{parameters:{type:'object',additionalProperties:false},paths:[]}}};
  await writeFile(join(skill,'runtime.json'),JSON.stringify(manifest));
  const host=new SkillRuntime(join(fixture.root,'state'));t.after(()=>host.close());
  const execute=async()=>host.execute(fixture.root,{id:randomUUID(),taskId:randomUUID(),binding:await skillRuntimeBinding(skill),args:{skill:'test-skill',command:'prepare',args:{}}},new AbortController().signal);
  const result=await execute();assert.equal(await readFile(join(result.value.dependency,'entry.mjs'),'utf8'),fixture.body);
  if(process.platform==='win32'){
    const ledger=await openStorageLedger((await storageLocation(fixture.cache)).directory);
    try{assert.equal(ledger.db.prepare("SELECT COUNT(*) AS n FROM resource_leases WHERE state='active'").get().n,0,'finished Skill releases its dependency closure');}finally{ledger.close();}
  }
  assert.ok(result.value.environment.endsWith(checksum));
  for(const [path,source]of Object.entries(sources))assert.equal(await readFile(join(runtime,path),'utf8'),source);
  assert.equal((await readdir(join(fixture.root,'state','skill-runs'))).some(name=>name.startsWith('run-')),false);
  await writeFile(join(runtime,'dependency.json'),'{}');await assert.rejects(execute(),/技能资源被修改/);
  await writeFile(join(skill,'runtime.json'),JSON.stringify({...manifest,resources:[{...manifest.resources[0],manifest:'../outside.json'}]}));
  await assert.rejects(skillRuntimeBinding(skill));
});

test('a Skill offline export preserves the online capability identity and cleans temporary downloads',async t=>{
  const fixture=await capabilityFixture(t);
  const server=createServer((_req,res)=>res.end(fixture.archive));await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
  fixture.manifest.archive.urls=[`http://127.0.0.1:${server.address().port}/archive`];
  const manifestBytes=Buffer.from(JSON.stringify(fixture.manifest));
  const bundle={name:'test-skill',files:[{path:'runtime.json',data:Buffer.from(JSON.stringify({resources:[{name:'example',platform:process.platform,arch:process.arch,manifest:'example.json'}]})).toString('base64')},
    {path:'runtime/example.json',data:manifestBytes.toString('base64')}]};
  const artifacts=join(fixture.root,'export'),entries=await exportEmbeddedSkillCapabilities(bundle,artifacts);
  assert.equal(entries.length,1);assert.equal(entries[0].reference.manifest.sha256,digest(manifestBytes));
  assert.equal((await readdir(artifacts)).some(name=>name.startsWith('.skill-resources-')),false);
  const imported=await importCapability(join(artifacts,entries[0].manifest),join(fixture.root,'offline'));
  assert.equal(imported.manifest.sha256,entries[0].reference.manifest.sha256);
  server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
  const ready=await prepareEmbeddedCapability(manifestBytes,join(fixture.root,'offline'));
  assert.equal(await readFile(join(ready.runtime,'entry.mjs'),'utf8'),fixture.body);
});
