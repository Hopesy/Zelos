import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import resources from '../../desktop/main/capability-resources.cjs';
import {capabilityFixture} from './helpers/capability-fixture.mjs';
test('desktop import uses a native file selection and persists ready resources for the executor',async t=>{
  const fixture=await capabilityFixture(t),events=[];let selected={canceled:false,filePaths:[fixture.file]},options;
  const settings={dataRoot:fixture.root,service:fileURLToPath(new URL('../',import.meta.url)),dialog:{showOpenDialog:async(_win,value)=>{options=value;return selected;}},win:()=>({}),changed:value=>events.push(value)};
  const controller=resources.createCapabilityResources(settings);
  assert.deepEqual((await controller.status()).items,[]);
  assert.equal((await controller.import()).ready,true);assert.deepEqual(options.properties,['openFile']);
  assert.ok(events.some(value=>value?.phase==='extracting'));assert.equal(events.at(-1),undefined);
  const restarted=resources.createCapabilityResources(settings);assert.equal((await restarted.status()).items[0].ready,true);
  selected={canceled:false,filePaths:[fixture.file+'.missing']};await assert.rejects(controller.import(),/ENOENT/);assert.equal((await controller.status()).active,false);
  selected={canceled:true,filePaths:[]};assert.equal((await controller.import()).cancelled,true);
});
test('desktop cancellation clears the operation before a second import',async t=>{
  const fixture=await capabilityFixture(t);let choose;
  const controller=resources.createCapabilityResources({dataRoot:fixture.root,service:fileURLToPath(new URL('../',import.meta.url)),dialog:{showOpenDialog:()=>new Promise(resolve=>choose=resolve)},win:()=>({})});
  const run=controller.import();await assert.rejects(controller.import(),/正在准备/);
  assert.equal(controller.cancel().cancelled,true);choose({canceled:false,filePaths:[fixture.file]});assert.equal((await run).cancelled,true);
  assert.equal((await controller.status()).active,false);assert.deepEqual((await controller.status()).items,[]);
});
