import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm,mkdir,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import filesystem from 'node:fs/promises';
import {syncBuiltinESMExports} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
import JSZip from 'jszip';
import {prepareNativeRuntime} from '../src/native-runtime.mjs';
const hash=value=>createHash('sha256').update(value).digest('hex');
async function fixture(t,invalid=false){
  const dir=await mkdtemp(join(tmpdir(),'zelos-native-test-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const runtime=join(dir,'runtime'),cache=join(dir,'cache');await mkdir(runtime);
  const body=Buffer.from('private runtime payload'),zip=new JSZip();zip.file('engine/worker.txt',body);
  const archive=await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'});
  await writeFile(join(runtime,'entry.mjs'),'entry');await writeFile(join(runtime,'native-runtime.zip'),archive);
  await writeFile(join(runtime,'native-runtime.json'),JSON.stringify({schema:1,sha256:hash(archive),files:[{path:'engine/worker.txt',bytes:body.length,sha256:invalid?'0'.repeat(64):hash(body)}]}));
  return {runtime,cache,body};
}
test('private dependencies unpack once with hashes and concurrent tasks share the same ready runtime',async t=>{
  const value=await fixture(t);const [a,b]=await Promise.all([prepareNativeRuntime(value.runtime,value.cache),prepareNativeRuntime(value.runtime,value.cache)]);
  assert.equal(a,b);assert.deepEqual(await readFile(join(a,'engine/worker.txt')),value.body);assert.equal(await readFile(join(a,'entry.mjs'),'utf8'),'entry');
  assert.equal((await readdir(value.cache)).some(name=>name.endsWith('.partial')||name.endsWith('.lock')),false);
});
test('bad dependency bytes and cancelled callers keep incomplete runtime out of use',async t=>{
  const value=await fixture(t,true);await assert.rejects(prepareNativeRuntime(value.runtime,value.cache),/校验失败/);
  assert.deepEqual(await readdir(value.cache),[]);
  const aborted=new AbortController();aborted.abort();await assert.rejects(prepareNativeRuntime(value.runtime,value.cache,aborted.signal),/abort/i);
});

test('private runtime cache repairs removed or modified files and follows source revisions',async t=>{
  const value=await fixture(t), first=await prepareNativeRuntime(value.runtime,value.cache);
  await writeFile(join(first,'engine/worker.txt'),'damaged');
  assert.equal(await prepareNativeRuntime(value.runtime,value.cache),first);
  assert.deepEqual(await readFile(join(first,'engine/worker.txt')),value.body);
  await rm(first,{recursive:true});
  assert.equal(await prepareNativeRuntime(value.runtime,value.cache),first);
  await writeFile(join(value.runtime,'runtime-manifest.json'),JSON.stringify({files:{'entry.mjs':hash('new entry')}}));
  await writeFile(join(value.runtime,'entry.mjs'),'new entry');
  const second=await prepareNativeRuntime(value.runtime,value.cache);
  assert.notEqual(second,first);
  assert.equal(await readFile(join(second,'entry.mjs'),'utf8'),'new entry');
});

function lockedPublication(t,action){
  const original=filesystem.rename;
  const mock=t.mock.method(filesystem,'rename',async(from,to)=>{
    if(String(from).endsWith('.partial'))await action(from,to);
    return original(from,to);
  });
  syncBuiltinESMExports();t.after(()=>{mock.mock.restore();syncBuiltinESMExports();});
}
test('Windows transient publish locks keep verified staging bytes and share the completed runtime', {skip:process.platform!=='win32'},async t=>{
  const value=await fixture(t);let attempts=0;
  lockedPublication(t,async(from)=>{
    assert.deepEqual(await readFile(join(from,'engine/worker.txt')),value.body);
    if(++attempts<3)throw Object.assign(Error('temporary native scanner lock'),{code:attempts===1?'EPERM':'EBUSY'});
  });
  const [first,second]=await Promise.all([prepareNativeRuntime(value.runtime,value.cache),prepareNativeRuntime(value.runtime,value.cache)]);
  assert.equal(first,second);assert.equal(attempts,3);assert.deepEqual(await readFile(join(first,'engine/worker.txt')),value.body);
  assert.deepEqual(await readdir(value.cache),[first.split(/[\\/]/).at(-1)]);
});
test('Windows persistent publish locks stop after bounded retries and reclaim partial runtime', {skip:process.platform!=='win32'},async t=>{
  const value=await fixture(t);let attempts=0;
  lockedPublication(t,async()=>{attempts++;throw Object.assign(Error('held lock'),{code:'EACCES'});});
  await assert.rejects(prepareNativeRuntime(value.runtime,value.cache),{code:'EACCES'});
  assert.equal(attempts,21);assert.deepEqual(await readdir(value.cache),[]);
});
test('Windows publish cancellation reclaims staging', {skip:process.platform!=='win32'},async t=>{
  const value=await fixture(t),controller=new AbortController();let attempts=0;
  lockedPublication(t,async()=>{attempts++;setTimeout(()=>controller.abort(),10);throw Object.assign(Error('held lock'),{code:'EPERM'});});
  await assert.rejects(prepareNativeRuntime(value.runtime,value.cache,controller.signal),/abort/i);
  for(let i=0;i<100&&(await readdir(value.cache)).length;i++)await delay(10);
  assert.equal(attempts,1);assert.deepEqual(await readdir(value.cache),[]);
});
test('unrelated publication IO errors fail promptly and reclaim staging',async t=>{
  const value=await fixture(t);let attempts=0;
  lockedPublication(t,async()=>{attempts++;throw Object.assign(Error('disk full'),{code:'ENOSPC'});});
  await assert.rejects(prepareNativeRuntime(value.runtime,value.cache),{code:'ENOSPC'});
  assert.equal(attempts,1);assert.deepEqual(await readdir(value.cache),[]);
});
