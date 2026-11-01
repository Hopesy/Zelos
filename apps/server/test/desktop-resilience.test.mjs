import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFile, mkdtemp, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { randomUUID, createHash } from 'node:crypto';
import { workspaceUrl, createConnectionRecovery } from '../../desktop/main/connection.cjs';
import { createLifecycle } from '../../desktop/main/lifecycle.cjs';
import { createLogger } from '../../desktop/main/logging.cjs';
import { diagnosticReport } from '../../desktop/main/diagnostics.cjs';
import { prepareFile } from '../../desktop/main/file-actions.cjs';

test('real main-process recovery navigates to the new backend port and preserves the selected conversation', async () => {
  const source = await readFile(new URL('../../desktop/main.cjs', import.meta.url), 'utf8');
  const begin = source.indexOf('const recovery = createConnectionRecovery('), end = source.indexOf('\nfunction openExternal', begin);
  const win = { isDestroyed: () => false, loadURL: async value => { loaded.push(value); } }, loaded = [], probes = [];
  const context = { workspaceUrl, createConnectionRecovery, configuredServerUrl: '', localMode: true, origin: 'http://127.0.0.1:31001', backend: { exitCode: 1 }, lastWorkspaceUrl: 'http://127.0.0.1:31001/#/task/known', stopping: false, development: undefined, process: { env: {} }, win,
    stopBackend: async () => {}, startBackend: async () => 'http://127.0.0.1:31002', testConnection: async value => probes.push(value), session: { defaultSession: { fetch() {} } }, log() {}, showFailure: async () => {}, startupError: '' };
  vm.runInNewContext(source.slice(begin, end) + '\nglobalThis.retry = recovery.retry;', context);
  await context.retry();
  assert.equal(loaded[0], probes[0] + '/#/task/known');
  assert.equal(workspaceUrl('https://service.test', 'https://old.test/?q=1#/task/a'), 'https://service.test/?q=1#/task/a');
  assert.equal(workspaceUrl('https://service.test', 'file:///secret'), 'https://service.test/');
});

test('close keeps active or scheduled work in the tray, coalesces dialogs and requires explicit quit', async () => {
  let dialogs = 0, background = 0, quit = 0, release;
  const lifecycle = createLifecycle({ activity: async () => ({ active: 2, scheduled: 1 }), choose: async () => { dialogs++; return new Promise(resolve => { release = resolve; }); }, background: () => background++, quit: () => quit++, show() {} });
  const first = lifecycle.request(), second = lifecycle.request(); await new Promise(resolve => setImmediate(resolve));
  release('background'); await Promise.all([first,second]);
  assert.equal(dialogs, 1); assert.equal(background, 1); assert.equal(quit, 0); assert.equal(lifecycle.approved(), false);
  const final = lifecycle.request('quit'); await new Promise(resolve => setImmediate(resolve)); release('quit'); await final;
  assert.equal(quit, 1); assert.equal(lifecycle.approved(), true);
});

test('unknown activity and failed tray creation retain the window; idle close can exit', async () => {
  let shown = 0, quit = 0;
  const value = createLifecycle({ activity: async () => { throw Error('offline'); }, choose: async state => { assert.equal(state.unknown, true); return 'background'; }, background: () => { throw Error('tray failure'); }, quit: () => quit++, show: () => shown++ });
  assert.equal(await value.request(), 'cancel'); assert.equal(shown, 1); assert.equal(quit, 0);
  const idle = createLifecycle({ activity: async () => ({ active: 0, scheduled: 0 }), choose: () => assert.fail('idle prompt'), background() {}, show() {}, quit: () => quit++ });
  await idle.request(); assert.equal(quit, 1);
});

test('large remote files stream to a verified snapshot; cancellation and hash errors leave no partial file', async t => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'zelos-large-download-')); t.after(() => rm(dataRoot, { recursive: true, force: true }));
  const chunk = Buffer.alloc(1024 * 1024, 97), hash = createHash('sha256'); for (let i=0;i<21;i++) hash.update(chunk);
  const meta = { name:'large.pdf', size:21*chunk.length, contentHash:hash.digest('hex') };
  let produced = 0, updates = 0;
  const response = () => new Response(new ReadableStream({ pull(controller) { if (produced++ === 21) controller.close(); else controller.enqueue(chunk); } }));
  const options = { id:randomUUID(), origin:'https://service.test', dataRoot, local:false, fetch:async url => url.endsWith('/location') ? Response.json(meta) : response(), progress: () => updates++ };
  const file = await prepareFile(options); assert.equal((await readFile(file.path)).length, meta.size); assert.ok(updates >= 2);
  produced = 0; const controller = new AbortController();
  await assert.rejects(prepareFile({ ...options, id:randomUUID(), signal:controller.signal, progress:value => { if (value.received) controller.abort(); } }), /abort/i);
  produced = 0; await assert.rejects(prepareFile({ ...options, id:randomUUID(), fetch:async url => url.endsWith('/location') ? Response.json({...meta,contentHash:'0'.repeat(64)}) : response() }), /校验失败/);
  assert.equal((await readdir(dataRoot,{recursive:true})).some(name => name.endsWith('.partial')), false);
});

test('diagnostics exports only non-secret fields and logs rotate within a fixed budget', async t => {
  const value = diagnosticReport({desktop:{buildId:'test',token:'secret'},mode:'cloud',origin:'https://private.test',service:{ok:true,build:{buildId:'test',key:'secret'}},execution:{online:true,ownerId:'private-owner',workspaces:[{path:'C:/private',name:'private',directoryState:'missing'}]},browser:{source:'electron-main',workingSetMiB:80,limits:{total:24},pages:[{taskId:'private-task',url:'https://private.test',busy:false,mode:'human'}]}});
  assert.doesNotMatch(JSON.stringify(value), /secret|private/);
  assert.equal(value.browser.pageCount,1);assert.equal(value.browser.workingSetMiB,80);
  const folder = await mkdtemp(join(tmpdir(),'zelos-log-'));t.after(()=>rm(folder,{recursive:true,force:true}));
  const logger = createLogger(join(folder,'desktop.log'), {maxBytes:100,copies:2});
  for(let i=0;i<30;i++)logger.write('line '+i+' x'.repeat(12));await logger.flush();
  assert.equal((await readdir(folder)).length,3);
  assert.match(await readFile(join(folder,'desktop.log'),'utf8'),/line 29/);
});

test('a temporarily unavailable log directory does not interrupt the application and later writes recover',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'zelos-log-fault-'));t.after(()=>rm(folder,{recursive:true,force:true}));
  const logger=createLogger(join(folder,'missing','desktop.log'));
  logger.write('failed write');await new Promise(resolve=>setTimeout(resolve,30));await logger.flush();
  await (await import('node:fs/promises')).mkdir(join(folder,'missing'));
  logger.write('recovered write');await logger.flush();
  assert.match(await readFile(join(folder,'missing','desktop.log'),'utf8'),/recovered write/);
});
