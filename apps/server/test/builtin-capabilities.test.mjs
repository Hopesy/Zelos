import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {readFile,writeFile} from 'node:fs/promises';
import {prepareBuiltinCapability,builtinCapabilityLabels} from '../src/builtin-capabilities.mjs';
import {importCapability} from '../src/capability-artifacts.mjs';
import {capabilityFixture} from './helpers/capability-fixture.mjs';
import {StorageResourceUse} from '../src/storage-resource-lifecycle.mjs';

test('builtin capabilities keep source fallback, fail missing releases clearly and recover imported bytes',async t=>{
  const f=await capabilityFixture(t),registry=join(f.root,'builtin.json'),options={registry,cache:f.cache};
  assert.equal(await prepareBuiltinCapability('cad',options),null);
  await writeFile(registry,JSON.stringify({schema:1,capabilities:{cad:f.ref}}));
  await assert.rejects(prepareBuiltinCapability('cad',options),/CAD.*导入运行环境/);
  await importCapability(f.file,f.cache);
  const uses=Array.from({length:4},()=>new StorageResourceUse({writer:'host'}));
  f.beforeCleanup(()=>Promise.all(uses.map(use=>use.close())));
  const roots=await Promise.all(uses.map(use=>prepareBuiltinCapability('cad',{...options,use})));
  assert.ok(roots.every(root=>root===roots[0]));
  await writeFile(join(roots[0],'entry.mjs'),'corrupted');
  await assert.rejects(prepareBuiltinCapability('cad',options),/活动消费者/);
  await Promise.all(uses.map(use=>use.close()));
  const repairedUse=new StorageResourceUse({writer:'host'});f.beforeCleanup(()=>repairedUse.close());
  assert.equal(await prepareBuiltinCapability('cad',{...options,use:repairedUse}),roots[0]);
  assert.equal(await readFile(join(roots[0],'entry.mjs'),'utf8'),f.body);
  await assert.rejects(prepareBuiltinCapability('cad',{...options,signal:AbortSignal.abort()}),{name:'AbortError'});
});

test('a release descriptor requires the selected capability and platform',async t=>{
  const f=await capabilityFixture(t),registry=join(f.root,'builtin.json'),options={registry,cache:f.cache};
  await writeFile(registry,JSON.stringify({schema:1,capabilities:{cad:f.ref}}));
  await assert.rejects(prepareBuiltinCapability('ocr',options),/目录缺少/);
  await writeFile(registry,JSON.stringify({schema:1,capabilities:{cad:{...f.ref,arch:'wrong'}}}));
  await assert.rejects(prepareBuiltinCapability('cad',options),/平台/);
  await writeFile(registry,'malformed');await assert.rejects(prepareBuiltinCapability('cad',options),SyntaxError);
});

test('document, connector and storage capabilities reuse verified imports and cancellation',async t=>{
  const f=await capabilityFixture(t),registry=join(f.root,'builtin.json'),options={registry,cache:f.cache};
  await writeFile(registry,JSON.stringify({schema:1,capabilities:Object.fromEntries(Object.keys(builtinCapabilityLabels).map(name=>[name,f.ref]))}));
  await importCapability(f.file,f.cache);
  for(const name of ['documents','pdf-connector','legacy-storage']){
    const runtime=await prepareBuiltinCapability(name,options);assert.equal(await readFile(join(runtime,'entry.mjs'),'utf8'),f.body);
    await assert.rejects(prepareBuiltinCapability(name,{...options,signal:AbortSignal.abort()}),{name:'AbortError'});
  }
  await assert.rejects(prepareBuiltinCapability('../untrusted',options),/未知/);
});
