import 'reflect-metadata';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, readdir, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { LocalExecutor } from '../dist/executor/local.js';
import { LocalPreviews } from '../dist/executor/previews.js';
import { electronRenderer } from './preview-electron.mjs';
import { fileURLToPath } from 'node:url';

async function fixture(t, render) {
  const dir = await mkdtemp(join(tmpdir(), 'zelos-preview-')), root = join(dir, 'files'), state = join(dir, 'state'); await mkdir(root);
  const grant = { id: randomUUID(), root, name: 'preview' }, taskId = randomUUID();
  const executor = new LocalExecutor(state, [grant], async () => assert.fail('static preview must not start a shell'), { render });
  const cleanup = [];
  t.after(async () => { await executor.close(); for (const finish of cleanup) await finish(); await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
  const call = (tool, args = {}) => ({ version: 1, id: randomUUID(), taskId, runId: 'preview', workspaceId: grant.id, tool, args, deadline: Date.now() + 60000 });
  const execute = async (tool, args) => ok(await executor.execute(call(tool, args)));
  await mkdir(join(root, 'dist')); await writeFile(join(root, 'dist/index.html'), '<!doctype html><title>Local preview</title><script type="module" src="./app.js"></script><h1>网页预览</h1>');
  await writeFile(join(root, 'dist/app.js'), 'document.querySelector("h1").textContent="Actual JS executed";');
  return { dir, root, state, grant, taskId, executor, call, execute, cleanup };
}
function ok(receipt) { assert.equal(receipt.status, 'completed', receipt.error?.message); return receipt.result; }

test('static preview enforces grant, instance, file and receipt boundaries', async t => {
  const { root, state, executor, grant, call, execute, cleanup } = await fixture(t);
  const started = await execute('start_preview', { path: 'dist' }), previewId = started.preview.previewId;
  const before = await readdir(join(state, 'receipts'));
  assert.equal((await execute('preview_status')).previewId, previewId);
  const page = await execute('preview_fetch', { previewId, path: '' }); assert.match(Buffer.from(page.body, 'base64').toString(), /Local preview/);
  assert.match(Buffer.from((await execute('preview_fetch', { previewId, path: 'app.js?v=1' })).body, 'base64').toString(), /Actual JS/);
  await mkdir(join(root, 'dist/.git')); await writeFile(join(root, 'dist/.git/config'), 'private');
  await writeFile(join(root, 'dist/secret.env'), 'private'); await writeFile(join(root, 'dist/.env'), 'private');
  await writeFile(join(root, 'dist/large.js'), Buffer.alloc(8 * 1024 * 1024 + 1));
  await writeFile(join(root, 'dist/.git/index.html'), '<h1>hidden</h1>');
  assert.equal((await executor.execute(call('start_preview', { path: 'dist/.git' }))).status, 'failed');
  await symlink(root, join(root, 'dist/link'), process.platform === 'win32' ? 'junction' : 'dir');
  for (const path of ['../dist/index.html', '%2e%2e/index.html', '%252e%252e/index.html', '.git/config', '.env', 'secret.env', 'large.js', 'link/dist/index.html', 'missing.js', 'a\\b', '/index.html', '%00', '%ff']) {
    assert.equal((await execute('preview_fetch', { previewId, path })).status, 404, path);
  }
  assert.equal((await readdir(join(state, 'receipts'))).length, before.length + 1, 'only the rejected start, never preview reads, writes a durable receipt');
  const wrongTask = call('preview_fetch', { previewId, path: '' }); wrongTask.taskId = randomUUID(); assert.equal((await executor.execute(wrongTask)).status, 'failed');
  const invalid = await executor.execute(call('start_preview', { command: 'evil', port: 4173 })); assert.equal(invalid.status, 'failed');
  assert.equal((await execute('preview_status')).previewId, previewId, 'invalid restart keeps old preview');
  const again = await execute('start_preview', { path: 'dist/index.html' }); assert.notEqual(again.preview.previewId, previewId);
  assert.equal((await executor.execute(call('preview_fetch', { previewId, path: '' }))).status, 'failed');
  await execute('stop_preview'); assert.equal((await execute('preview_status')).running, false);
  const startCall = call('start_preview', { path: 'dist' }); ok(await executor.execute(startCall));
  await executor.close();
  const restarted = new LocalExecutor(state, [grant], async () => false); cleanup.unshift(() => restarted.close());
  ok(await restarted.execute(startCall)); assert.equal(ok(await restarted.execute(call('preview_status'))).running, false, 'receipt replay must not relaunch services');
  ok(await restarted.execute(call('start_preview', { path: 'dist' })));
  restarted.setGrants([]); assert.equal((await restarted.execute(call('preview_status'))).status, 'failed');
});

test('idle preview expires and rendering rejects changing resources', async t => {
  const { root, grant, executor } = await fixture(t);
  const preview = new LocalPreviews(async request => {
    await fetch(request.url); await writeFile(join(root, 'dist/index.html'), '<h1>Changed</h1>');
    return { pages: [], errors: [] };
  }); t.after(() => preview.close());
  const guard = path => executor.path(grant, path), signal = new AbortController().signal;
  await preview.start('one', grant.id, 'dist', guard, signal);
  await assert.rejects(preview.inspect('one', grant.id, signal), /发生变化/);
  preview.sweep(Date.now() + 31 * 60000); assert.equal(preview.status('one', grant.id).running, false);
});

test('real desktop Chromium renders two viewports, reports errors and cancels without exposing remote network', { timeout: 90000 }, async t => {
  let renderer, lastRequest;
  const f = await fixture(t, async (request, signal) => { lastRequest = request; return renderer.render(request, signal); });
  renderer = await electronRenderer(join(f.dir, 'electron-profile')); f.cleanup.push(() => renderer.stop());
  let remoteRequests = 0;
  const remote = createServer((_req, res) => { remoteRequests++; res.end('forbidden'); }); await new Promise(r => remote.listen(0, '127.0.0.1', r)); f.cleanup.push(() => new Promise(r => { remote.close(r); remote.closeAllConnections(); }));
  await writeFile(join(f.root, 'dist/index.html'), `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Responsive proof</title><style>body{margin:0;background:#f5f4ee;color:#252a23;font:24px Arial}main{padding:60px}h1{font-size:64px}button{background:#526942;color:white;border:0;border-radius:18px;padding:20px}@media(max-width:600px){main{padding:24px}h1{font-size:38px}}</style><main><p>ZELOS / LOCAL PREVIEW</p><h1>网页交付已就绪</h1><button id="proof">等待脚本</button></main><script type="module" src="./app.js"></script>`);
  await writeFile(join(f.root, 'dist/app.js'), 'document.querySelector("#proof").textContent="本机脚本已执行"; document.title="JS proof";');
  const started = await f.execute('start_preview', { path: 'dist' });
  const result = await f.execute('inspect_preview', { includeImages: true });
  assert.equal(result.review.passed, true, JSON.stringify(result.review)); assert.equal(result.localFiles, undefined); assert.equal(result.content.filter(b => b.type === 'image').length, 2);
  assert.deepEqual(result.review.viewports.map(p => [p.width, p.height, p.title]), [[1440,900,'JS proof'],[390,844,'JS proof']]);
  const images = result.content.filter(block => block.type === 'image');
  for (const image of images) { const bytes = Buffer.from(image.data, 'base64'); assert.equal(bytes.subarray(1,4).toString(), 'PNG'); assert.ok(bytes.length > 3000); }
  assert.ok(!(await readdir(f.root)).some(name=>name === '.zelos-review' || name === '.zelos-preview'));
  if (process.env.ZELOS_PREVIEW_PROOF) { await mkdir(process.env.ZELOS_PREVIEW_PROOF, { recursive: true }); for (const [index, image] of images.entries()) await writeFile(join(process.env.ZELOS_PREVIEW_PROOF, index === 0 ? 'desktop.png' : 'mobile.png'), Buffer.from(image.data, 'base64')); }
  const oneShot = await f.execute('render_artifact', { path: 'dist/index.html' }); assert.equal(oneShot.review.visualInput, false); assert.ok(!oneShot.content.some(b => b.type === 'image'));
  assert.equal((await f.execute('preview_status')).previewId, started.preview.previewId, 'one-shot rendering preserves running preview');
  // Build a real Vue app with Vite, including CSS and an imported JS chunk.
  const { build } = await import('../../web/node_modules/vite/dist/node/index.js');
  const viteRoot = join(f.root, 'vue-source'); await mkdir(viteRoot);
  await writeFile(join(viteRoot, 'index.html'), '<div id="app"></div><script type="module" src="./main.js"></script>');
  await writeFile(join(viteRoot, 'main.js'), 'import {createApp,h} from "vue"; import "./site.css"; createApp({render:()=>h("h1",{},"Vue build preview")}).mount("#app"); import("./title.js").then(m=>document.title=m.title);');
  await writeFile(join(viteRoot, 'title.js'), 'export const title="Vite Vue proof";'); await writeFile(join(viteRoot, 'site.css'), 'body{margin:0;background:#f5f4ee}');
  await build({ configFile: false, root: viteRoot, base: './', logLevel: 'silent', resolve: { alias: { vue: fileURLToPath(new URL('../../web/node_modules/vue/dist/vue.esm-bundler.js', import.meta.url)) } }, build: { outDir: join(f.root, 'vue-dist') } });
  await f.execute('start_preview', { path: 'vue-dist' });
  const vue = await f.execute('inspect_preview'); assert.equal(vue.review.passed, true, JSON.stringify(vue.review));
  assert.ok(vue.review.viewports.every(page => page.title === 'Vite Vue proof'));
  assert.ok(vue.review.resources.some(resource => resource.path.endsWith('.css')));
  assert.ok(vue.review.resources.filter(resource => resource.path.endsWith('.js')).length >= 2);
  await f.execute('start_preview', { path: 'dist' });
  // Capture the new capability after the intentional replacement.
  await f.execute('inspect_preview');
  const privateUrl = lastRequest.url;
  assert.equal((await fetch(new URL('/', privateUrl))).status, 404);
  const url = `http://127.0.0.1:${remote.address().port}/private`;
  await writeFile(join(f.root, 'dist/app.js'), `document.body.style.width='2000px'; console.error('runtime-error-marker'); fetch('${url}').catch(()=>{}); window.open('${url}');`);
  await writeFile(join(f.root, 'dist/index.html'), `<body><script src="./app.js"></script><img src="${url}"><img src="missing.png"></body>`);
  const failed = await f.execute('inspect_preview'); assert.equal(failed.review.passed, false); assert.ok(failed.review.errors.some(e => /runtime-error-marker/.test(e))); assert.equal(failed.review.viewports[0].overflow, true); assert.equal(remoteRequests, 0);
  assert.ok(!JSON.stringify(failed.review).includes(new URL(privateUrl).pathname), 'capability token must not reach cloud/model diagnostics');
  const abort = new AbortController(), work = renderer.render(lastRequest, abort.signal); abort.abort(); await assert.rejects(work, /取消/);
  f.executor.cancelAll(); assert.equal((await f.execute('preview_status')).running, false);
  await assert.rejects(fetch(privateUrl), /fetch failed/);
});
