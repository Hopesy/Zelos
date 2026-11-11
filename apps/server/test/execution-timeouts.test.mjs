import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { executionDeadlineTimer, executionTimeoutMs, maxExecutionTimeoutMs } from '../dist/execution-timing.js';
import { LocalExecutor } from '../dist/executor/local.js';
import { WorkspacesService } from '../dist/workspaces.js';
import { SandboxService } from '../dist/sandbox.js';
import { Config } from '../dist/config.js';
const realTimeout = globalThis.setTimeout;
const pause = ms => new Promise(resolve => realTimeout(resolve, ms));
const text = value => (value?.content || []).filter(part => part.type === 'text').map(part => part.text).join('\n');
const shell = process.platform === 'win32' ? 'powershell' : 'bash';
const script = `const fs = require('node:fs'); const file = process.argv[2]; fs.appendFileSync('effects.txt', file+'\\n'); console.log('EXECUTION_READY'); const timer=setInterval(()=>{if(fs.existsSync(file)){clearInterval(timer); console.log('EXECUTION_FINISHED');}},30);`;
async function cleanup(directory) { const path = relative(resolve(tmpdir()), resolve(directory)); assert.ok(path.startsWith('zelos-timeouts-') && !path.startsWith('..') && !isAbsolute(path)); await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
async function until(predicate) { for (let i = 0; i < 500; i++) { const value = await predicate(); if (value) return value; await pause(20); } throw Error('fixture did not become ready'); }

test('optional deadlines stay absent and explicit timers cannot silently overflow or clamp', t => {
  assert.equal(executionTimeoutMs(undefined), undefined); assert.equal(executionTimeoutMs(1800), 1800000);
  for (const value of [null, 0, -1, NaN, Infinity, '120', maxExecutionTimeoutMs / 1000 + 1]) assert.throws(() => executionTimeoutMs(value));
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  let expired = 0;
  const stop = executionDeadlineTimer(null, () => expired++);
  t.mock.timers.tick(24 * 60 * 60 * 1000); assert.equal(expired, 0); stop();
  const future = executionDeadlineTimer(Date.now() + maxExecutionTimeoutMs + 1000, () => expired++);
  t.mock.timers.tick(maxExecutionTimeoutMs); assert.equal(expired, 0);
  t.mock.timers.tick(999); assert.equal(expired, 0); t.mock.timers.tick(1); assert.equal(expired, 1); future();
  const cancelled = executionDeadlineTimer(Date.now() + 1000, () => expired++); cancelled(); t.mock.timers.tick(1001); assert.equal(expired, 1);
});

test('actual local SDK commands outlive retired shell and device caps, honor explicit timeout and remain cancellable', { timeout: 60000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-timeouts-')), root = join(directory, 'workspace'); await mkdir(root); await writeFile(join(root, 'hold.cjs'), script);
  const grant = { id: randomUUID(), root, name: 'Long command' }, executor = new LocalExecutor(join(directory, 'state'), [grant], async () => true);
  const call = (args, extra = {}) => ({ version: 2, id: randomUUID(), taskId: randomUUID(), workspaceId: grant.id, runId: 'long', tool: shell, args, deadline: null, ...extra });
  try {
    for (const scenario of [
      { name: 'no default expiry after one virtual day', elapsed: 86400000 },
      { name: 'explicit shell timeout above the former cap', elapsed: 901000, timeout: 1800 },
      { name: 'explicit transport deadline above the former cap', elapsed: 901000, deadlineMs: 1800000 },
    ]) await t.test(scenario.name, async t => {
      const release = randomUUID() + '.release', invocation = call({ command: 'node hold.cjs ' + release, ...(scenario.timeout ? { timeout: scenario.timeout } : {}) }, scenario.deadlineMs ? { deadline: Date.now() + scenario.deadlineMs } : {});
      let ready = false, settled = false, work;
      t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
      try {
        work = executor.execute(invocation, value => { if (text(value).includes('EXECUTION_READY')) ready = true; });
        void work.then(() => { settled = true; }); await until(() => ready);
        t.mock.timers.tick(scenario.elapsed); await pause(80);
        assert.equal(settled, false); assert.equal(executor.active.get(invocation.id)?.controller.signal.aborted, false);
        t.mock.timers.reset(); await writeFile(join(root, release), 'continue');
        const result = await work; assert.equal(result.error, undefined, result.error?.message); assert.match(text(result.result), /EXECUTION_FINISHED/);
      } finally { t.mock.timers.reset(); executor.cancel(invocation.id); await work; }
    });
    await t.test('explicit short timeout and manual stop keep partial output without replay', async () => {
      const timed = await executor.execute(call({ command: 'node hold.cjs timeout.release', timeout: 2 })); assert.match(timed.error?.message || '', /timed out/i); assert.match(timed.error.message, /EXECUTION_READY/);
      const invocation = call({ command: 'node hold.cjs cancel.release' });
      const stopped = await executor.execute(invocation, value => { if (text(value).includes('EXECUTION_READY')) executor.cancel(invocation.id); });
      assert.equal(stopped.error.code, 'EXECUTION_UNCERTAIN'); assert.match(stopped.error.message, /abort/i);
      assert.deepEqual(await executor.execute(invocation), stopped); assert.equal((await readFile(join(root, 'effects.txt'), 'utf8')).split('cancel.release').length - 1, 1);
      const invalid = await executor.execute(call({ command: 'node hold.cjs invalid.release', timeout: -2 })); assert.equal(invalid.error.code, 'TOOL_ERROR'); assert.doesNotMatch(await readFile(join(root, 'effects.txt'), 'utf8'), /invalid.release/);
      await assert.rejects(executor.execute(call({ command: 'never' }, { version: 1 })), /Invalid execution envelope/);
    });
  } finally { await executor.close(); await cleanup(directory); }
});

test('real Docker workspace and transient code execution have no implicit lifetime and still obey cancellation', { skip: !process.env.CLOUD_NATIVE_DOCKER, timeout: 90000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-timeouts-')); Object.assign(process.env, { DATA_DIR: directory, DATABASE_URL: '', NODE_ENV: 'test', SANDBOX_IMAGE: process.env.CLOUD_NATIVE_DOCKER });
  const sandbox = new SandboxService(), workspaces = new WorkspacesService(new Config(), sandbox), scope = { id: randomUUID(), owner_id: randomUUID() };
  try {
    for (const kind of ['workspace', 'transient']) await t.test(kind + ' continues beyond one virtual day until stopped', async t => {
      const controller = new AbortController(); let ready = false, settled = false, work;
      t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
      try {
        const config = { kind: 'code', language: 'shell', code: 'echo EXECUTION_READY; sleep 3600' }, update = value => { if (value.stdout?.includes('EXECUTION_READY')) ready = true; };
        work = (kind === 'workspace' ? workspaces.run(scope, config, controller.signal, update) : sandbox.run(config, controller.signal, update));
        void work.then(() => { settled = true; }, () => { settled = true; }); await until(() => ready);
        t.mock.timers.tick(86400000); await pause(80); assert.equal(settled, false);
        t.mock.timers.reset(); controller.abort(); await assert.rejects(work, /停止|取消/);
        if (kind === 'workspace') assert.equal((await workspaces.status(scope)).running, false);
        else assert.equal(sandbox.active.size, 0);
      } finally { t.mock.timers.reset(); controller.abort(); await work?.catch(() => {}); }
    });
    await t.test('explicit workspace timeout above 900 seconds and short transient timeout', async t => {
      const controller = new AbortController(); let ready = false, work;
      t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
      try {
        work = workspaces.run(scope, { kind: 'code', language: 'shell', code: 'echo EXECUTION_READY; sleep 3600', timeoutSeconds: 1800 }, controller.signal, value => { if (value.stdout?.includes('EXECUTION_READY')) ready = true; });
        void work.catch(() => {}); await until(() => ready); t.mock.timers.tick(901000); await pause(80);
        assert.equal((await workspaces.status(scope)).running, true); assert.equal((await workspaces.status(scope)).busy, true);
        t.mock.timers.reset(); controller.abort(); await assert.rejects(work, /停止/);
      } finally { t.mock.timers.reset(); controller.abort(); await work?.catch(() => {}); }
      await assert.rejects(sandbox.run({ kind: 'code', language: 'shell', code: 'sleep 60', timeoutSeconds: 1 }), error => error.code === 'COMMAND_TIMEOUT');
      assert.equal(sandbox.active.size, 0);
    });
  } finally { await workspaces.onApplicationShutdown(); await sandbox.onApplicationShutdown(); await cleanup(directory); }
});

test('authenticated device transport negotiates unlimited execution, reconnects without replay and protects older executors', { timeout: 90000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-timeouts-')), root = join(directory, 'workspace'); await mkdir(root); await writeFile(join(root, 'hold.cjs'), script);
  Object.assign(process.env, { DATA_DIR: join(directory, 'data'), DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true', PI_OFFLINE: '1' });
  const { createApp } = await import('../dist/app.js'), { Database } = await import('../dist/database.js'), { DeviceExecution } = await import('../dist/device-execution.js');
  const app = await createApp(true); await app.listen(0, '127.0.0.1');
  const http = app.getHttpAdapter().getInstance(), origin = `http://127.0.0.1:${http.server.address().port}`, db = app.get(Database), devices = app.get(DeviceExecution);
  let worker, legacy; let cookie = '';
  const api = async (method, path, payload) => { const response = await http.inject({ method, url: '/api' + path, payload, headers: cookie ? { cookie } : {} }); assert.ok(response.statusCode < 300, response.body); if (response.cookies.length) cookie = response.cookies.map(c => c.name + '=' + c.value).join('; '); return response.json(); };
  try {
    const owner = await api('POST', '/auth/register', { email: 'long-device@test.example', password: randomUUID(), name: 'Long commands' });
    const device = await api('POST', '/devices/register', { name: 'new worker', platform: process.platform }), workspaceId = randomUUID(), taskId = randomUUID();
    await api('POST', `/devices/${device.id}/workspaces`, { id: workspaceId, name: 'Long task' });
    await db.query("INSERT INTO tasks(id,owner_id,workspace_id,title,prompt,status,permission_mode,agent_state) VALUES($1,$2,$3,'long','long','running','full',$4)", [taskId, owner.id, workspaceId, JSON.stringify({runId:'long'})]);
    worker = spawn(process.execPath, [fileURLToPath(new URL('../dist/executor/worker.js',import.meta.url))], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] }); worker.stderr.resume();
    worker.send({ type: 'start', settings: { origin, token: device.token, stateDir: join(directory, 'state'), grants: [{ id: workspaceId, root, name: 'Long' }] } }); await until(() => devices.online(device.id));
    const input = { id: randomUUID(), taskId, workspaceId, runId: 'long', tool: shell, args: { command: 'node hold.cjs transport.release' } };
    let ready = false, settled = false, work;
    try {
      work = devices.call(owner.id, input, undefined, value => { if (text(value).includes('EXECUTION_READY')) ready = true; });
      void work.then(() => { settled = true; }, () => { settled = true; }); await until(() => ready);
      const envelope = devices.pending.get(input.id).call; assert.equal(envelope.version, 2); assert.equal(envelope.deadline, null); assert.equal(envelope.args.timeout, undefined);
      t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
      t.mock.timers.tick(86400000); await pause(80); assert.equal(settled, false);
    } finally { t.mock.timers.reset(); }
    devices.sockets.get(device.id).terminate(); await until(() => !devices.online(device.id)); await until(() => devices.online(device.id));
    assert.equal(devices.pending.has(input.id), true); await writeFile(join(root, 'transport.release'), 'continue');
    const result = await work; assert.match(text(result), /EXECUTION_FINISHED/); assert.deepEqual(await devices.call(owner.id, input), result);
    assert.equal((await readFile(join(root, 'effects.txt'), 'utf8')).split('transport.release').length - 1, 1);
    const controller = new AbortController(), cancelId = randomUUID();
    await assert.rejects(devices.call(owner.id, { ...input, id: cancelId, args: { command: 'node hold.cjs cancelled-device.release' } }, controller.signal, value => { if (text(value).includes('EXECUTION_READY')) controller.abort(); }), error => error.code === 'EXECUTION_UNCERTAIN');
    const old = await api('POST', '/devices/register', { name: 'old worker', platform: process.platform }), oldWorkspace = randomUUID(); await api('POST', `/devices/${old.id}/workspaces`, { id: oldWorkspace, name: 'Old' });
    legacy = new WebSocket(origin.replace('http:', 'ws:') + '/api/devices/connect', { headers: { Authorization: 'Bearer ' + old.token } });
    legacy.on('error', () => {});
    const calls = []; legacy.on('message', value => { const message = JSON.parse(value); if (message.type === 'call') calls.push(message.call); }); await until(() => devices.online(old.id));
    const rejected = { ...input, id: randomUUID(), workspaceId: oldWorkspace, authorized: true };
    await assert.rejects(devices.call(owner.id, rejected), error => error.code === 'EXECUTOR_UPDATE_REQUIRED');
    assert.equal(calls.length, 0); assert.equal(await db.one('SELECT id FROM execution_calls WHERE id=$1', [rejected.id]), undefined);
    // A replacement connection with an old executor must not receive a pending
    // v2 call and silently reintroduce a ten-minute lifetime or replay it.
    let downgradeReady = false;
    const downgrading = devices.call(owner.id, { ...input, id: randomUUID(), args: { command: 'node hold.cjs downgrade.release' } }, undefined, value => { if (text(value).includes('EXECUTION_READY')) downgradeReady = true; });
    const rejectedDowngrade = assert.rejects(downgrading, error => error.code === 'EXECUTION_UNCERTAIN' && /版本较旧/.test(error.message));
    await until(() => downgradeReady);
    legacy.close(); await once(legacy, 'close');
    legacy = new WebSocket(origin.replace('http:', 'ws:') + '/api/devices/connect', { headers: { Authorization: 'Bearer ' + device.token } });
    legacy.on('error', () => {});
    const replayed = []; legacy.on('message', value => { const message = JSON.parse(value); if (message.type === 'call') replayed.push(message.call); });
    await once(legacy, 'open'); await rejectedDowngrade; assert.deepEqual(replayed, []);
  } finally {
    t.mock.timers.reset(); legacy?.close();
    if (worker && worker.exitCode === null) { const exited = once(worker, 'exit'); worker.send({ type: 'shutdown' }); await exited; }
    await app.close(); await cleanup(directory);
  }
});
