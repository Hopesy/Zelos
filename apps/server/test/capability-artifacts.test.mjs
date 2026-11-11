import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,writeFile,readdir,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {prepareCapability,prepareEmbeddedCapability,importCapability,listCapabilities,manifestSchema,acquireArtifact} from '../src/capability-artifacts.mjs';
import {openStorageLedger} from '../src/storage-ledger.mjs';
import {storageLocation} from '../src/storage-governance.mjs';
import {resolveStorageBudget} from '../src/storage-budget.mjs';
import {capabilityFixture} from './helpers/capability-fixture.mjs';

async function server(t){
  const counts={},http=createServer(async(req,res)=>{counts[req.url]=(counts[req.url]||0)+1;await handler(req,res);});let handler=()=>{};
  await new Promise(resolve=>http.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{http.closeAllConnections();await new Promise(resolve=>http.close(resolve));});
  return {url:`http://127.0.0.1:${http.address().port}`,counts,serve:fn=>handler=fn};
}
test('four callers fetch each object once, one cancellation leaves peers running and cache survives restart',async t=>{
  const http=await server(t),fixture=await capabilityFixture(t,{url:http.url}),controller=new AbortController(),phases=[];
  http.serve(async(req,res)=>{await delay(70);res.end(req.url==='/manifest'?fixture.manifestBytes:fixture.archive);});
  const first=prepareCapability(fixture.ref,fixture.cache,controller.signal);const rejected=assert.rejects(first,/cancelled/);
  const peers=Array.from({length:3},()=>prepareCapability(fixture.ref,fixture.cache,undefined,value=>phases.push(value.phase)));
  await delay(30);controller.abort(Error('cancelled'));await rejected;
  const results=await Promise.all(peers);assert.ok(results.every(value=>value.runtime===results[0].runtime));
  assert.deepEqual(http.counts,{'/manifest':1,'/archive':1});assert.ok(phases.includes('extracting'));assert.ok(phases.includes('ready'));
  const cached=await prepareCapability(fixture.ref,fixture.cache);assert.equal(cached.runtime,results[0].runtime);
  assert.deepEqual(http.counts,{'/manifest':1,'/archive':1});assert.equal((await listCapabilities(fixture.cache))[0].ready,true);
  await writeFile(join(cached.runtime,'entry.mjs'),'corrupt');
  await prepareCapability(fixture.ref,fixture.cache);assert.equal(await readFile(join(cached.runtime,'entry.mjs'),'utf8'),fixture.body);
});
test('all callers can cancel an in-flight transfer, and retry publishes a complete cache',async t=>{
  const http=await server(t),fixture=await capabilityFixture(t,{url:http.url});let streaming;
  const started=new Promise(resolve=>streaming=resolve);
  http.serve(async(req,res)=>{if(req.url==='/manifest')res.end(fixture.manifestBytes);else{res.write(fixture.archive.subarray(0,10));streaming();await delay(180);res.end(fixture.archive.subarray(10));}});
  const controllers=[new AbortController(),new AbortController()];
  const promises=controllers.map(c=>assert.rejects(prepareCapability(fixture.ref,fixture.cache,c.signal),/cancelled/));
  await started;controllers.forEach(c=>c.abort(Error('cancelled')));await Promise.all(promises);
  const result=await prepareCapability(fixture.ref,fixture.cache);assert.equal(await readFile(join(result.runtime,'entry.mjs'),'utf8'),fixture.body);
  assert.equal((await readdir(join(fixture.cache,'objects'))).some(file=>file.endsWith('.partial')||file.endsWith('.lock')),false);
});
test('offline import verifies content, platform, file paths and source identity',async t=>{
  const fixture=await capabilityFixture(t);
  await assert.rejects(prepareCapability(fixture.ref,fixture.cache),/导入运行环境/);
  const imported=await importCapability(fixture.file,fixture.cache);assert.equal(imported.manifest.sha256,fixture.ref.manifest.sha256);
  await importCapability(fixture.file,fixture.cache);assert.equal((await listCapabilities(fixture.cache)).length,1);
  await assert.rejects(prepareCapability({...fixture.ref,arch:'wrong'},fixture.cache),/平台/);
  for(const path of ['../outside','C:/outside','engine/CON','engine/file:stream','engine/file.'])assert.throws(()=>manifestSchema.parse({...fixture.manifest,files:[{...fixture.manifest.files[0],path}]}));
  assert.throws(()=>manifestSchema.parse({...fixture.manifest,sourceIndex:{checksum:'0'.repeat(64),files:fixture.manifest.sourceIndex.files}}));
  await writeFile(join(fixture.root,fixture.manifest.archive.sha256+'.zip'),'bad');
  await assert.rejects(importCapability(fixture.file,fixture.cache),/完整资源归档/);
});
test('a failed hash check leaves no published object and a corrected source retries successfully',async t=>{
  const http=await server(t),fixture=await capabilityFixture(t,{url:http.url});let bad=true;
  http.serve((req,res)=>res.end(req.url==='/manifest'?fixture.manifestBytes:bad?Buffer.alloc(fixture.archive.length):fixture.archive));
  await assert.rejects(prepareCapability(fixture.ref,fixture.cache),/校验失败/);bad=false;
  const result=await prepareCapability(fixture.ref,fixture.cache);assert.equal(result.checksum,fixture.checksum);
});

test('pinned Skill manifests use the shared download, cancellation, recovery and offline cache',async t=>{
  const http=await server(t),fixture=await capabilityFixture(t,{url:http.url});let started;
  const streaming=new Promise(resolve=>started=resolve),controllers=[new AbortController(),new AbortController()];
  http.serve(async(req,res)=>{assert.equal(req.url,'/archive');res.write(fixture.archive.subarray(0,10));started();await delay(120);res.end(fixture.archive.subarray(10));});
  const rejected=controllers.map(controller=>assert.rejects(prepareEmbeddedCapability(fixture.manifestBytes,fixture.cache,controller.signal),/cancelled|aborted/));
  await streaming;controllers.forEach(controller=>controller.abort(Error('cancelled')));await Promise.all(rejected);
  const result=await prepareEmbeddedCapability(fixture.manifestBytes,fixture.cache);
  assert.equal(await readFile(join(result.runtime,'entry.mjs'),'utf8'),fixture.body);
  const count=http.counts['/archive'];
  await prepareEmbeddedCapability(fixture.manifestBytes,fixture.cache);assert.equal(http.counts['/archive'],count);
  assert.equal((await readdir(join(fixture.cache,'objects'))).some(file=>file.endsWith('.partial')||file.endsWith('.lock')),false);
  await assert.rejects(prepareEmbeddedCapability(Buffer.from(JSON.stringify({...fixture.manifest,arch:'wrong'})),fixture.cache),/平台/);
});

test('configured capacity refuses an oversized download before HTTP and an oversized expansion before publication',async t=>{
  const http=await server(t),fixture=await capabilityFixture(t,{url:http.url,body:'x'.repeat(2*1024*1024)});
  await mkdir(join(fixture.root,'state'));
  await writeFile(join(fixture.root,'state/layout.json'),JSON.stringify({version:3,scope:'local'}));
  await writeFile(join(fixture.root,'settings.json'),JSON.stringify({storage:{budget:{limits:{instanceMiB:1}}}}));
  http.serve((_req,res)=>res.end('unexpected'));
  await assert.rejects(acquireArtifact({bytes:2*1024*1024,sha256:'a'.repeat(64),urls:[http.url+'/oversized']},join(fixture.cache,'objects')),{code:'STORAGE_BUDGET_EXCEEDED'});
  assert.deepEqual(http.counts,{});
  // The compressed archive is tiny; the declared expansion exceeds the same 1 MiB policy.
  await fixture.seed();
  await assert.rejects(prepareCapability(fixture.ref,fixture.cache),{code:'STORAGE_BUDGET_EXCEEDED'});
  assert.deepEqual(await readdir(join(fixture.cache,'runtimes')),[]);
  const location=await storageLocation(fixture.cache),ledger=await openStorageLedger(location.directory);
  try{
    const rootId=await ledger.registerRoot(location.root,{instanceId:location.instanceId,policy:resolveStorageBudget(location.settings)});
    assert.equal(ledger.status(rootId).activeOperations,0);
  }finally{ledger.close();}
});
