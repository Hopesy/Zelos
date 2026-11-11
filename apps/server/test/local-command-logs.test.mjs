import test from 'node:test';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, readdir, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { LocalExecutor } from '../dist/executor/local.js';
import { answerTitleRequest } from './helpers/model-title-fixture.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const shell = process.platform === 'win32' ? 'powershell' : 'bash';
const command = text => process.platform === 'win32' ? `[Console]::Out.Write('${text.replaceAll("'", "''")}')` : `printf '%s' '${text.replaceAll("'", "'\\''")}'`;
const wait = async predicate => { for (let n = 0; n < 1000; n++) { const value = await predicate(); if (value) return value; await delay(30); } throw Error('Timed out'); };
async function cleanup(directory) { const inside = relative(resolve(tmpdir()), resolve(directory)); assert.ok(inside.startsWith('zelos-native-logs-') && !inside.startsWith('..') && !isAbsolute(inside)); await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }

test('native logs are bound to an approved execution, task, run and granted root, and reads never create receipts', { timeout: 30000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-native-logs-')), root = join(directory, 'workspace'), state = join(directory, 'state'); await mkdir(root);
  const grant = { id: randomUUID(), root, name: 'Logs' }, taskId = randomUUID(); let approvals = 0, allowed = true;
  let executor = new LocalExecutor(state, [grant], async () => { approvals++; return allowed; });
  const call = (tool, args, extra = {}) => ({ version: 1, id: randomUUID(), taskId, runId: 'native-log-test', workspaceId: grant.id, tool, args, deadline: Date.now() + 20000, ...extra });
  const lookup = (source, args = {}) => call('command_log', { executionId: source.id, digest: sha(JSON.stringify([source.taskId, source.runId, source.workspaceId, source.tool, source.args])), action: 'stat', ...args }, { authorized: true });
  try {
    const source = call(shell, { command: command('NATIVE 中文🙂\n'), timeout: 10 });
    assert.equal((await executor.execute(source)).error, undefined);
    const receipts = await readdir(join(state, 'receipts')), count = approvals;
    const meta = (await executor.execute(lookup(source))).result; assert.equal(meta.status, 'completed');
    assert.equal(meta.hash, sha('NATIVE 中文🙂\n'));
    const page = (await executor.execute(lookup(source, { action: 'read', offset: 0, hash: meta.hash, bytes: meta.bytes }))).result;
    assert.equal(Buffer.from(page.data, 'base64').toString(), 'NATIVE 中文🙂\n');
    assert.equal(approvals, count); assert.deepEqual(await readdir(join(state, 'receipts')), receipts);
    for (const extra of [{ authorized: false }, { taskId: randomUUID() }, { runId: 'another-run' }, { workspaceId: randomUUID() }]) assert.ok((await executor.execute({ ...lookup(source), ...extra })).error);
    assert.ok((await executor.execute(lookup(source, { executionId: '../../outside' }))).error);
    assert.ok((await executor.execute(lookup(source, { digest: 'a'.repeat(64) }))).error);
    assert.ok((await executor.execute(lookup(source, { action: 'read', offset: -1, hash: meta.hash, bytes: meta.bytes }))).error);
    allowed = false;
    const denied = call(shell, { command: command('DENIED') }); assert.ok((await executor.execute(denied)).error);
    assert.match((await executor.execute(lookup(denied))).error.message, /没有可读取/);
    executor.revokeGrant(grant.id); assert.match((await executor.execute(lookup(source))).error.message, /授权已撤销/);
    await executor.close(); executor = new LocalExecutor(state, [grant], async () => true);
    assert.equal((await executor.execute(lookup(source))).result.hash, meta.hash);
    const output = join(state, 'command-logs', taskId, source.id + '.log');
    await writeFile(output, 'modified'); assert.match((await executor.execute(lookup(source))).error.message, /版本已变化/);
    await rm(output); await writeFile(join(directory, 'outside.txt'), 'outside');
    try { await symlink(join(directory, 'outside.txt'), output); assert.match((await executor.execute(lookup(source))).error.message, /普通文件/); }
    catch (error) { if (!['EPERM', 'EACCES'].includes(error.code)) throw error; }
  } finally { await executor.close(); await cleanup(directory); }
});

test('a recovered local log preserves the bytes from an interrupted process without executing it again', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-native-logs-')), root = join(directory, 'workspace'), state = join(directory, 'state'); await mkdir(root);
  const workspaceId = randomUUID(), taskId = randomUUID(), executionId = randomUUID(), runId = 'crash', digest = sha('execution');
  const path = join(state, 'command-logs', taskId); await mkdir(path, { recursive: true });
  await writeFile(join(path, executionId + '.log'), 'BEFORE_CRASH 中文🙂');
  await writeFile(join(path, executionId + '.json'), JSON.stringify({ taskId, runId, workspaceId, digest, root: process.platform === 'win32' ? root.toLowerCase() : root, status: 'running', bytes: 0 }));
  const executor = new LocalExecutor(state, [{ id: workspaceId, name: 'Recovery', root }], async () => { throw Error('must not execute'); });
  try {
    const value = await executor.execute({ version: 1, id: randomUUID(), taskId, runId, workspaceId, tool: 'command_log', authorized: true, deadline: Date.now() + 10000, args: { action: 'stat', executionId, digest } });
    assert.equal(value.result.status, 'interrupted'); assert.equal(value.result.hash, sha('BEFORE_CRASH 中文🙂'));
    assert.deepEqual(await readdir(join(state, 'receipts')).catch(() => []), []);
  } finally { await executor.close(); await cleanup(directory); }
});

test('crash recovery refuses an output file changed during hashing and retains the recoverable index', async () => {
  const { LocalCommandLogs } = await import('../dist/executor/command-logs.js');
  const directory = await mkdtemp(join(tmpdir(), 'zelos-native-logs-')), root = join(directory, 'workspace'), state = join(directory, 'state');
  const taskId = randomUUID(), executionId = randomUUID(), workspaceId = randomUUID(), runId = 'recovery-change', digest = sha('execution');
  const path = join(state, 'command-logs', taskId); await mkdir(path, { recursive: true }); await mkdir(root);
  const index = join(path, executionId + '.json'), output = join(path, executionId + '.log');
  await writeFile(output, 'A'.repeat(131072));
  await writeFile(index, JSON.stringify({ taskId, runId, workspaceId, digest, root: process.platform === 'win32' ? root.toLowerCase() : root, status: 'running', bytes: 0 }));
  const request = { taskId, runId, workspaceId, authorized: true, args: { action: 'stat', executionId, digest } };
  try {
    let checks = 0;
    await assert.rejects(new LocalCommandLogs(state).request(request, root, async () => {
      if (++checks === 3) await writeFile(output, 'B'.repeat(131073));
    }), /读取时发生变化/);
    assert.equal(JSON.parse(await readFile(index, 'utf8')).status, 'running');
    assert.equal((await new LocalCommandLogs(state).request(request, root, async () => {})).hash, sha('B'.repeat(131073)));
  } finally { await cleanup(directory); }
});

test('real Pi and WebSocket executor provide on-demand native logs with encrypted context and grant checks', { timeout: process.env.LOCAL_COMMAND_LOGS_UI ? 300000 : 120000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-native-logs-')), root = join(directory, 'workspace'), state = join(directory, 'state'); await mkdir(root);
  const expected = 'NATIVE_START 中文🙂\n' + 'L'.repeat(2 * 1024 * 1024) + '\npassword=[REDACTED]\n[REDACTED]\nNATIVE_END\n';
  const sourceCommand = process.platform === 'win32'
    ? "[Console]::Out.Write(\"NATIVE_START 中文🙂`n\"+('L'*2097152)+\"`npassword=unlisted-native-secret`nfixture-local-model-secret`nNATIVE_END`n\")"
    : "printf 'NATIVE_START 中文🙂\\n'; head -c 2097152 /dev/zero | tr '\\0' L; printf '\\npassword=unlisted-native-secret\\nfixture-local-model-secret\\nNATIVE_END\\n'";
  let requests = 0, cancelNext = false, control;
  const model = createServer(async (req, res) => {
    let raw='';for await (const chunk of req) raw+=chunk;
    if(answerTitleRequest(JSON.parse(raw),res))return;
    const n = requests++, name = cancelNext || n === 0 ? shell : n === 1 ? 'finish_task' : '';
    const args = name === shell ? { command: cancelNext ? command('CANCEL_NATIVE\n') + (process.platform === 'win32' ? '; Start-Sleep -Seconds 30' : '; sleep 30') : sourceCommand, timeout: 60 }
      : { outcome: 'completed', summary: '命令执行结束', checks: [{ label: '输出检查', passed: true, evidence: '本机命令返回成功及尾部日志' }] };
    const delta = name ? { role: 'assistant', tool_calls: [{ index: 0, id: cancelNext ? 'native_cancel' : 'native_' + n, type: 'function', function: { name, arguments: JSON.stringify(args) } }] } : { role: 'assistant', content: '本机命令已结束，日志可展开查看。' };
    res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.end(`data: ${JSON.stringify({ id: randomUUID(), object: 'chat.completion.chunk', created: 1, model: 'fixture', choices: [{ index: 0, delta, finish_reason: name ? 'tool_calls' : 'stop' }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise(done => model.listen(0, '127.0.0.1', done));
  Object.assign(process.env, { DATA_DIR: join(directory, 'data'), DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true', PI_OFFLINE: '1', AGENT_MODEL: 'fixture', AGENT_API_KEY: 'fixture-local-model-secret', AGENT_BASE_URL: `http://127.0.0.1:${model.address().port}/v1` });
  const { createApp } = await import('../dist/app.js'), { Database } = await import('../dist/database.js'), { DeviceExecution, DeviceExecutionError } = await import('../dist/device-execution.js');
  let app = await createApp(true), server = app.getHttpAdapter().getInstance(), db = app.get(Database), devices = app.get(DeviceExecution), cookie, worker;
  await app.listen(0, '127.0.0.1'); let origin = await app.getUrl();
  const api = async (method, path, payload, expectedStatus = 200, auth = cookie) => { const response = await server.inject({ method, url: '/api' + path, payload, headers: auth ? { cookie: auth } : {} }); assert.equal(response.statusCode, expectedStatus, response.body.slice(0, 400)); return response; };
  const stopWorker = async () => { if (worker && worker.exitCode === null && !worker.signalCode) { const exited = once(worker, 'exit'); worker.kill(); await exited; } };
  try {
    const registered = await api('POST', '/auth/register', { email: 'native-log@test.example', password: 'Native-log-2026', name: '本机日志' }, 201); cookie = registered.headers['set-cookie'].split(';')[0]; const owner = registered.json();
    const other = await api('POST', '/auth/register', { email: 'native-other@test.example', password: 'Native-log-2026', name: '其他账号' }, 201, ''), otherCookie = other.headers['set-cookie'].split(';')[0];
    const device = await devices.register(owner.id, { name: 'Log fixture', platform: process.platform });
    const workspace = await devices.bind(owner.id, device.id, { id: randomUUID(), name: '本机日志测试' });
    const startWorker = async () => {
      worker = spawn(process.execPath, [fileURLToPath(new URL('../dist/executor/worker.js',import.meta.url))], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'], windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
      worker.stderr.resume(); worker.send({ type: 'start', settings: { origin, token: device.token, stateDir: state, grants: [{ id: workspace.id, root, name: 'Log fixture' }] } });
      await wait(() => devices.online(device.id));
    };
    await startWorker();
    const task = (await api('POST', '/tasks', { prompt: '运行本机命令', workspaceId: workspace.id, permissionMode: 'full' }, 201)).json();
    const done = await wait(async () => { const value = (await api('GET', '/tasks/' + task.id)).json(); return !['queued', 'running'].includes(value.status) && value; }); assert.equal(done.status, 'completed', done.error);
    const end = done.events.find(event => event.type === 'tool_end' && event.data.name === shell); assert.ok(end?.data.result); assert.equal(end.data.error, false);
    const manifest = (await api('GET', end.data.result.url)).json(), url = manifest.commandLog.url;
    assert.equal(manifest.commandLog.source, 'desktop'); assert.equal(manifest.commandLog.status, 'local');
    assert.equal(Number((await db.one('SELECT count(*) AS n FROM command_log_chunks')).n), 0, 'viewing a tool summary must not upload the original log');
    const stored = await db.one('SELECT * FROM command_logs WHERE task_id=$1', [task.id]); assert.doesNotMatch(stored.local_context, /fixture-local-model-secret/);
    const receiptFiles = await readdir(join(state, 'receipts')), executionCount = (await db.one('SELECT count(*) AS n FROM execution_calls')).n;
    await t.test('a broken log transfer can be retried without repeating the native command', async () => {
      const invoke = devices.call; let reads = 0;
      devices.call = function(owner, call, ...args) { if (call.tool === 'command_log' && call.args.action === 'read' && ++reads > 1) throw new DeviceExecutionError('fixture interrupted log read'); return invoke.call(this, owner, call, ...args); };
      try { await api('GET', url + '?channel=combined', undefined, 503); } finally { devices.call = invoke; }
      const row = await db.one('SELECT status FROM command_logs WHERE id=$1', [stored.id]); assert.equal(row.status, 'local');
      assert.ok(Number((await db.one('SELECT count(*) AS n FROM command_log_chunks WHERE log_id=$1', [stored.id])).n) > 0);
      assert.equal(requests, 3); assert.deepEqual(await readdir(join(state, 'receipts')), receiptFiles);
    });
    await t.test('concurrent readers import once, preserve every byte as text, and do not create execution receipts', async () => {
      const invoke = devices.call; let reads = 0;
      devices.call = function(owner, call, ...args) { if (call.tool === 'command_log' && call.args.action === 'read') reads++; return invoke.call(this, owner, call, ...args); };
      let pages;
      try { pages = await Promise.all([api('GET', url + '?channel=combined'), api('GET', url + '?channel=combined')]); } finally { devices.call = invoke; }
      assert.equal(reads, Math.ceil(pages[0].json().streams.combined.bytes / 65536));
      assert.equal(pages[0].json().status, 'completed'); assert.ok(pages[0].json().text.startsWith('NATIVE_START 中文🙂')); assert.equal(pages[0].json().streams.combined.characters, expected.length);
      assert.equal(sha((await api('GET', url + '/download?channel=combined')).body), sha(expected));
      assert.equal((await api('GET', url)).json().channel, 'combined');
      assert.equal(sha((await api('GET', url + '/download')).body), sha(expected));
      await api('GET', url + '?channel=stdout', undefined, 400);
      await api('GET', url + '/download?channel=stdout', undefined, 400);
      const middle = (await api('GET', url + '?channel=combined&offset=32000')).json(); assert.equal(middle.text, expected.slice(32000, 64000));
      assert.deepEqual(await readdir(join(state, 'receipts')), receiptFiles); assert.equal((await db.one('SELECT count(*) AS n FROM execution_calls')).n, executionCount);
      await api('GET', url + '?channel=combined', undefined, 404, otherCookie); await api('GET', url + '/download?channel=combined', undefined, 401, '');
      assert.doesNotMatch(JSON.stringify(pages[0].json()), /local_context|fixture-local-model-secret|executionId/);
    });
    let cancelled;
    await t.test('a stopped task keeps the native bytes and exposes an interrupted log', async () => {
      cancelNext = true; cancelled = (await api('POST', '/tasks', { prompt: '取消本机命令测试', workspaceId: workspace.id, permissionMode: 'full' }, 201)).json();
      await wait(async () => (await api('GET', '/tasks/' + cancelled.id)).json().events.some(event => event.type === 'tool_update' && event.data.output?.text.includes('CANCEL_NATIVE')));
      await api('POST', '/tasks/' + cancelled.id + '/cancel', {}, 201);
      const stopped = await wait(async () => { const value = (await api('GET', '/tasks/' + cancelled.id)).json(); return value.status === 'cancelled' && value; });
      const end = stopped.events.find(event => event.type === 'tool_end' && event.data.name === shell); assert.ok(end?.data.result);
      const log = (await api('GET', end.data.result.url)).json().commandLog;
      const partial = await wait(async () => { const page = (await api('GET', log.url + '?channel=combined')).json(); return page.status !== 'running' && page; });
      assert.equal(partial.status, 'interrupted'); assert.equal(partial.text, 'CANCEL_NATIVE\n'); cancelNext = false;
    });
    await stopWorker(); await wait(() => !devices.online(device.id)); await api('GET', url + '?channel=combined', undefined, 503);
    await app.close();
    const { createBackup, restoreBackup } = await import('../dist/backup.js');
    const archive = await createBackup(process.env.DATA_DIR, '', 'Native-logs-backup-2026'); process.env.DATA_DIR = join(directory, 'restored'); await restoreBackup(archive, 'Native-logs-backup-2026', process.env.DATA_DIR, '');
    app = await createApp(true); server = app.getHttpAdapter().getInstance(); db = app.get(Database); devices = app.get(DeviceExecution); await app.listen(0, '127.0.0.1'); origin = await app.getUrl();
    cookie = (await api('POST', '/auth/login', { email: 'native-log@test.example', password: 'Native-log-2026' }, 201, '')).headers['set-cookie'].split(';')[0];
    await startWorker(); assert.equal(sha((await api('GET', url + '/download?channel=combined')).body), sha(expected));
    if (process.env.LOCAL_COMMAND_LOGS_UI === '1') {
      let stop; const stopped = new Promise(done => stop = done);
      control = createServer((req, res) => { if (req.url === '/__fixture') { res.writeHead(302, { 'Set-Cookie': cookie + '; Path=/; HttpOnly; SameSite=Strict', location: origin + '/#/task/' + task.id }); res.end(); } else if (req.url === '/__stop') { res.end('ok'); stop(); } else { res.writeHead(404); res.end(); } });
      await new Promise(done => control.listen(0, '127.0.0.1', done)); const controlUrl = `http://127.0.0.1:${control.address().port}`;
      console.log(JSON.stringify({ origin, fixtureUrl: controlUrl + '/__fixture', controlUrl, taskId: task.id, cancelledTaskId: cancelled.id })); await stopped;
    }
    await devices.revokeWorkspace(owner.id, device.id, workspace.id); await api('GET', url + '?channel=combined', undefined, 404); await api('GET', url + '/download?channel=combined', undefined, 404);
    await api('DELETE', '/tasks/' + cancelled.id); await api('DELETE', '/tasks/' + task.id); assert.equal(Number((await db.one('SELECT count(*) AS n FROM command_logs')).n), 0);
  } finally {
    if (control) { control.closeAllConnections(); await new Promise(done => control.close(done)); }
    await stopWorker(); await app.close(); model.closeAllConnections(); await new Promise(done => model.close(done)); await cleanup(directory);
  }
});
