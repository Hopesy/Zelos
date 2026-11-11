import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { LocalExecutor } from '../dist/executor/local.js';

const content = { content: [{ type: 'text', text: 'done' }], details: {} };
async function until(check, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) { if (await check()) return; await delay(10); }
  throw Error('Executor fixture did not reach expected state');
}
async function fixture(t, limits) {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-admission-')), root = join(directory, 'workspace');
  await mkdir(root);
  const grant = { id: randomUUID(), root, name: 'admission' }, state = join(directory, 'state');
  const executor = new LocalExecutor(state, [grant], async () => true, { executionLimits: limits });
  t.after(async () => {
    await executor.close();
    const path = relative(resolve(tmpdir()), resolve(directory));
    assert.ok(path.startsWith('zelos-admission-') && !path.startsWith('..') && !isAbsolute(path));
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const taskId = randomUUID();
  const call = (tool = 'read', extra = {}) => ({ version: 2, id: randomUUID(), taskId, runId: 'admission', workspaceId: grant.id, tool, args: {}, deadline: null, ...extra });
  return { executor, call, root, state, grant };
}

test('bounded local execution cancels and expires queued calls durably while context and plugin replies progress', { timeout: 15000 }, async t => {
  const { executor, call, state, grant } = await fixture(t, { concurrency: 2, maxQueued: 2 });
  const started = []; let release;
  const held = new Promise(resolve => { release = resolve; });
  executor.invoke = async request => {
    if (request.tool === 'workspace_context') return content;
    started.push(request.id); await held; return content;
  };
  executor.plugins.execute = async () => ({ ok: true });
  const first = executor.execute(call()), second = executor.execute(call());
  let cancelledResult, expiredResult;
  try {
    await until(() => started.length === 2);
    const cancelled = call(), expired = call('read', { deadline: Date.now() + 150 });
    const waiting = executor.execute(cancelled), timeout = executor.execute(expired);
    assert.equal((await executor.execute(call())).error.code, 'EXECUTOR_BUSY');
    assert.equal((await executor.execute(call('workspace_context'))).status, 'completed');
    assert.equal((await executor.execute(call('plugin_reply'))).status, 'completed');
    executor.cancel(cancelled.id);
    cancelledResult = await waiting; expiredResult = await timeout;
    assert.equal(cancelledResult.status, 'failed'); assert.equal(expiredResult.status, 'failed');
    assert.equal(started.length, 2, 'queued calls settle before active work is released');
    assert.equal(JSON.parse(await readFile(join(state, 'receipts', cancelled.id + '.json'), 'utf8')).status, 'failed');
    const restarted = new LocalExecutor(state, [grant], async () => true);
    restarted.invoke = async () => assert.fail('cancelled invocation replayed after restart');
    try {
      assert.deepEqual(await restarted.execute(cancelled), cancelledResult);
      assert.deepEqual(await restarted.execute(expired), expiredResult);
    } finally { await restarted.close(); }
  } finally { release(); await Promise.all([first, second]); }
  assert.equal(executor.active.size, 0);
});

test('four isolated children execute together and writes within one child remain ordered', { timeout: 15000 }, async t => {
  const { executor, call } = await fixture(t);
  const started = []; let release;
  const held = new Promise(resolve => { release = resolve; });
  executor.invoke = async request => { started.push(request.id); await held; return content; };
  const requests = Array.from({ length: 4 }, () => call('write', { taskId: randomUUID(), subtaskInputs: [], subtaskLayout: 3 }));
  const work = requests.map(request => executor.execute(request));
  const next = call('write', { taskId: requests[0].taskId, subtaskInputs: [], subtaskLayout: 3 });
  work.push(executor.execute(next));
  try {
    await until(() => started.length === 4);
    assert.deepEqual(new Set(started), new Set(requests.map(request => request.id)));
  } finally { release(); const results=await Promise.all(work);assert.ok(results.every(result => result.status === 'completed'),JSON.stringify(results)); }
  assert.equal(started.at(-1), next.id);
  assert.equal(executor.diagnostics().running, 0);assert.equal(executor.diagnostics().waiting, 0);
});

test('a child write backlog leaves slots for other children and persists scheduling observations', { timeout: 15000 }, async t => {
  const {executor,call,state}=await fixture(t,{concurrency:4,maxQueued:16});let release;const held=new Promise(resolve=>release=resolve),started=[];
  executor.invoke=async request=>{started.push(request.id);await held;return content;};
  const child=randomUUID(),requests=Array.from({length:8},()=>call('write',{taskId:child,subtaskInputs:[]}));
  requests.push(...Array.from({length:3},()=>call('write',{taskId:randomUUID(),subtaskInputs:[]})));
  const work=requests.map(request=>executor.execute(request));let results;
  try{await until(()=>started.length===4);assert.deepEqual(new Set(started),new Set([requests[0],...requests.slice(8)].map(request=>request.id)));}
  finally{release();results=await Promise.all(work);}
  assert.ok(results.every(result=>result.status==='completed'&&result.scheduling.source==='host-monotonic'));
  const saved=JSON.parse(await readFile(join(state,'receipts',requests[1].id+'.json'),'utf8'));
  assert.ok(saved.scheduling.queueMs>0);assert.ok(saved.scheduling.executionMs>=0);
  assert.deepEqual((await executor.execute(requests[1])).scheduling,saved.scheduling);
  assert.equal(executor.diagnostics().running,0);
});

test('plugin control calls deduplicate before async grant lookup and honor cancellation', { timeout: 10000 }, async t => {
  const { executor, call } = await fixture(t);
  let invocations = 0;
  executor.plugins.execute = async (_request, _root, signal) => {
    invocations++;
    await delay(5000, undefined, { signal });
  };
  const request = call('plugin_reply'), first = executor.execute(request), duplicate = executor.execute(request);
  await assert.rejects(executor.execute({ ...request, args: { changed: true } }), /冲突/);
  await until(() => invocations === 1);
  executor.cancel(request.id);
  assert.deepEqual(await first, await duplicate);
  assert.equal(invocations, 1); assert.equal(executor.active.size, 0);
});

test('real shell cancellation reaps descendants before shutdown and queued commands keep zero effects', { timeout: 40000 }, async t => {
  const { executor, call, root } = await fixture(t);
  const source = `const fs=require('node:fs'),{spawn}=require('node:child_process');
if(process.argv[2]==='leaf'){fs.writeFileSync('leaf.pid',String(process.pid));setInterval(()=>{},1000);}
else{fs.writeFileSync('parent.pid',String(process.pid));spawn(process.execPath,[__filename,'leaf'],{stdio:'inherit'});console.log('TREE_READY');setInterval(()=>{},1000);}`;
  await writeFile(join(root, 'tree.cjs'), source);
  const shell = process.platform === 'win32' ? 'powershell' : 'bash';
  const active = call(shell, { args: { command: 'node tree.cjs' }, authorized: true });
  const queued = call(shell, { args: { command: 'node -e "require(\'fs\').writeFileSync(\'effect.txt\',\'unexpected\')"' }, authorized: true });
  const running = executor.execute(active), pending = executor.execute(queued);
  // Windows shell startup may queue behind parallel real acceptance processes.
  // Still fail immediately if the command settles before its descendant starts.
  await Promise.race([
    until(() => readFile(join(root, 'leaf.pid')).then(() => true, () => false), 20000),
    running.then(result => { throw Error('Shell settled before descendant startup: ' + JSON.stringify(result)); }),
  ]);
  const pids = await Promise.all(['parent.pid', 'leaf.pid'].map(file => readFile(join(root, file), 'utf8').then(Number)));
  const closing = executor.close();
  assert.equal(executor.close(), closing, 'shutdown is single-flight');
  await assert.rejects(executor.execute(call()), { code: 'EXECUTOR_CLOSED' });
  await closing;
  assert.equal((await running).status, 'failed'); assert.equal((await pending).status, 'failed');
  for (const pid of pids) assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  await assert.rejects(readFile(join(root, 'effect.txt')), { code: 'ENOENT' });
  assert.equal(executor.active.size, 0);
});
