import test from 'node:test';
import assert from 'node:assert/strict';
import { createPreviewRequest } from '../src/lib/preview-request.ts';

test('old document and page responses cannot replace a newer preview, even when transport ignores abort', async () => {
  const pending = [];
  globalThis.fetch = (url, options) => new Promise(resolve => pending.push({url,signal:options.signal,resolve}));
  const preview = createPreviewRequest();
  const old = preview.load('/files/old/layout?page=1');
  const latest = preview.load('/files/new/layout?page=2');
  assert.equal(pending[0].signal.aborted,true);
  pending[1].resolve(new Response(JSON.stringify({page:2,contentHash:'new'}))); await latest;
  pending[0].resolve(new Response(JSON.stringify({page:1,contentHash:'old'}))); await old;
  assert.deepEqual(preview.value.value,{page:2,contentHash:'new'});
  assert.equal(preview.busy.value,false); assert.equal(preview.error.value,'');
});
test('closing or switching account clears images and cancels requests; failures can be retried', async () => {
  let resolve;
  globalThis.fetch = () => new Promise(done => { resolve = done; });
  const preview = createPreviewRequest(), loading = preview.load('/files/private/layout');
  preview.reset(); resolve(new Response(JSON.stringify({image:'private'}))); await loading;
  assert.equal(preview.value.value,null); assert.equal(preview.busy.value,false);
  globalThis.fetch = async () => new Response(JSON.stringify({message:'设备离线'}),{status:503});
  await preview.load('/files/local/layout'); assert.equal(preview.error.value,'设备离线');
  globalThis.fetch = async () => new Response(JSON.stringify({page:1}));
  await preview.load('/files/local/layout'); assert.deepEqual(preview.value.value,{page:1}); assert.equal(preview.error.value,'');
});
