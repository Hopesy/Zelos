import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import runtime from '../../desktop/runtime/office-runtime.cjs';

test('on-demand engine refuses corrupt downloads and cancels one shared installation without activation', { skip: process.platform !== 'win32' }, async t => {
  const original = globalThis.fetch, root = await mkdtemp(join(tmpdir(), 'zelos-engine-'));
  t.after(async () => { globalThis.fetch = original; await rm(root, { recursive: true, force: true }); });
  const engine = runtime.createOfficeRuntime(root);
  globalThis.fetch = async url => ({ ok: true, url, body: (async function* () { yield Buffer.from('corrupt'); })() });
  await assert.rejects(engine.install(), /校验失败/);
  assert.equal((await engine.status()).ready, false);
  assert.deepEqual(await readdir(join(root, 'office-engine')), []);
  let calls = 0;
  globalThis.fetch = async (_url, options) => { calls++; return new Promise((_, reject) => { options.signal.addEventListener('abort', () => reject(Error('aborted')), { once: true }); }); };
  const first = engine.install(), second = engine.install();
  const checked = Promise.all([assert.rejects(first, /已取消/), assert.rejects(second, /已取消/)]);
  for (let i = 0; i < 50 && !calls; i++) await delay(10);
  assert.equal(calls, 1); assert.equal(engine.cancel().cancelled, true);
  await checked;
  assert.equal((await engine.status()).phase, 'cancelled');
  assert.equal((await engine.status()).ready, false);
  assert.deepEqual(await readdir(join(root, 'office-engine')), []);
});
