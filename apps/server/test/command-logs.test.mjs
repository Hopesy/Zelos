import test from 'node:test';
import { answerTitleRequest } from './helpers/model-title-fixture.mjs';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve, isAbsolute } from 'node:path';
import { logRedactor } from '../dist/log-redactor.js';
import { consumeRunnerOutput } from '../dist/runner-output.js';
import { runCommand } from '../../../packages/execution-runtime/command.mjs';

test('streaming logs redact credentials at every byte boundary without breaking Unicode or keeping whole lines', () => {
  const input = Buffer.from('开始🙂 provider-key\npassword = "a\\\"b"\nAPI_KEY=hidden\nAuthorization: Bearer generic-token\nBearer another-token\n{"secret":"last-secret"}\nEND\0');
  const expected = '开始🙂 [REDACTED]\npassword = "[REDACTED]"\nAPI_KEY=[REDACTED]\nAuthorization: [REDACTED]\nBearer [REDACTED]\n{"secret":"[REDACTED]"}\nEND\\u0000';
  for (let split = 0; split <= input.length; split++) {
    const redact = logRedactor(['provider-key']);
    assert.equal(redact.push(input.subarray(0, split)) + redact.push(input.subarray(split)) + redact.finish(), expected, 'split ' + split);
  }
  const redact = logRedactor(['provider-key']); let text = '';
  for (const byte of input) text += redact.push(Buffer.from([byte]));
  assert.equal(text + redact.finish(), expected);
  const unicode = logRedactor([]);
  for (let n = 0; n < 10; n++) assert.ok(unicode.push(Buffer.from('错误🙂\n'.repeat(100))).isWellFormed());
  assert.ok(unicode.finish().isWellFormed());
  const long = logRedactor([]);
  assert.equal(long.push(Buffer.from('password=' + 'x'.repeat(1000000))) + long.finish(), 'password=[REDACTED]');
});

test('runner protocol backpressures logs, handles split UTF-8, and caps individual frames rather than total output', async () => {
  const data = Buffer.alloc(65536, 'x').toString('base64'); let chunks = 0, bytes = 0, terminal;
  async function* frames() {
    for (let i = 0; i < 540; i++) yield Buffer.from(JSON.stringify({ type: 'command_output', channel: 'stdout', data }) + '\n');
    for (const byte of Buffer.from(JSON.stringify({ type: 'result', value: '中文🙂' }) + '\n')) yield Buffer.from([byte]);
  }
  await consumeRunnerOutput(Readable.from(frames()), value => { terminal = value; return false; }, async output => {
    chunks++; bytes += Buffer.from(output.data, 'base64').length; if (chunks % 50 === 0) await delay(1);
  });
  assert.ok(bytes > 32 * 1024 * 1024); assert.equal(chunks, 540); assert.equal(terminal.value, '中文🙂');
  for (const frame of ['null\n', '{"type":"command_output","channel":"bad","data":""}\n', '{"type":"command_output","channel":"stdout","data":"!@#$"}\n', '{"type":"result"']) {
    await assert.rejects(consumeRunnerOutput(Readable.from([Buffer.from(frame)]), () => {}));
  }
  await assert.rejects(consumeRunnerOutput(Readable.from([Buffer.alloc(32 * 1024 * 1024 + 1, 'x')]), () => {}), /单条消息/);
});

test('actual subprocess retains both complete streams, failures and cancellation with an awaited sink', async () => {
  const streams = { stdout: [], stderr: [] };
  const output = await runCommand(process.execPath, ['-e', "process.stdout.write('中文🙂'.repeat(20000));process.stderr.write('ERR'.repeat(10000));process.exitCode=17"], {
    send: async frame => { if (frame.type === 'command_output') { await delay(1); streams[frame.channel].push(Buffer.from(frame.data, 'base64')); } },
  });
  assert.equal(output.exitCode, 17); assert.equal(output.truncated, true);
  assert.equal(Buffer.concat(streams.stdout).toString(), '中文🙂'.repeat(20000)); assert.equal(Buffer.concat(streams.stderr).toString(), 'ERR'.repeat(10000));
  const controller = new AbortController(); let received = '';
  await assert.rejects(runCommand(process.execPath, ['-e', "process.stdout.write('BEFORE_STOP');setInterval(()=>{},1000)"], { signal: controller.signal,
    send: async frame => { if (frame.type === 'command_output') { received += Buffer.from(frame.data, 'base64'); if (received.includes('BEFORE_STOP')) controller.abort(); } },
  })); assert.equal(received, 'BEFORE_STOP');
  await assert.rejects(runCommand('zelos-nonexistent-log-test-command', [], { send: async () => delay(20) }), /ENOENT/);
  await assert.rejects(runCommand(process.execPath, ['-e', "process.stdout.write('sink-error')"], { send: async frame => { if (frame.data) throw Error('disk unavailable'); } }), /disk unavailable/);
});

test('real Pi and Docker preserve complete command logs through API, cancellation, backup and restart', { skip: !process.env.COMMAND_LOGS_DOCKER, timeout: process.env.COMMAND_LOGS_UI ? 600000 : 300000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-command-logs-'));
  const long = 'START 中文🙂\n' + 'x'.repeat(34 * 1024 * 1024) + '\nEND\n';
  const err = '错误🙂\n'.repeat(10000) + 'password=fixture-generic-secret\nfixture-provider-secret\nERR_END\n';
  const expectedErr = err.replace('fixture-generic-secret', '[REDACTED]').replace('fixture-provider-secret', '[REDACTED]');
  const code = `process.stdout.write('START 中文🙂\\n'+'x'.repeat(34*1024*1024)+'\\nEND\\n');process.stderr.write('错误🙂\\n'.repeat(10000)+'password=fixture-generic-secret\\nfixture-provider-secret\\nERR_END\\n')`;
  const command = 'node -e ' + "'" + code.replaceAll("'", "'\\''") + "'";
  let requests = 0, control, cancelNext = false;
  const model = createServer(async (req, res) => {
    let raw='';for await(const chunk of req)raw+=chunk;
    if(answerTitleRequest(JSON.parse(raw),res))return;
    const index = requests++, delta = cancelNext ? { role: 'assistant', tool_calls: [{ index: 0, id: 'cancel_command', type: 'function', function: { name: 'bash', arguments: JSON.stringify({ command: "printf 'CANCEL_TASK_OUTPUT'; sleep 60", timeout: 120 }) } }] }
      : index === 0 ? { role: 'assistant', tool_calls: [{ index: 0, id: 'long_command', type: 'function', function: { name: 'bash', arguments: JSON.stringify({ command, timeout: 120 }) } }] }
      : index === 1 ? { role: 'assistant', tool_calls: [{ index: 0, id: 'verify_command', type: 'function', function: { name: 'finish_task', arguments: JSON.stringify({ outcome: 'completed', summary: '命令执行结束', checks: [{ label: '执行回执', passed: true, evidence: 'workspace_exec 返回 exitCode 0 和输出字节数' }] }) } }] }
      : { role: 'assistant', content: '命令执行结束，完整日志已保存。' };
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end(`data: ${JSON.stringify({ id: randomUUID(), object: 'chat.completion.chunk', created: 1, model: 'fixture', choices: [{ index: 0, delta, finish_reason: delta.tool_calls ? 'tool_calls' : 'stop' }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise(done => model.listen(0, '127.0.0.1', done));
  Object.assign(process.env, { DATA_DIR: join(directory, 'data'), DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true', PI_OFFLINE: '1',
    SANDBOX_IMAGE: process.env.COMMAND_LOGS_DOCKER, AGENT_MODEL: 'fixture', AGENT_API_KEY: 'fixture-provider-secret', AGENT_BASE_URL: `http://127.0.0.1:${model.address().port}/v1` });
  const { createApp } = await import('../dist/app.js'), { Database } = await import('../dist/database.js'), { CommandLogs } = await import('../dist/command-logs.js'),
    { WorkspacesService } = await import('../dist/workspaces.js'), { ExtensionTools } = await import('../dist/extension-tools.js');
  let app = await createApp(true), server = app.getHttpAdapter().getInstance(), db = app.get(Database), cookie;
  const api = async (method, path, payload, expected = 200, auth = cookie) => {
    const response = await server.inject({ method, url: '/api' + path, payload, headers: auth ? { cookie: auth } : {} });
    assert.equal(response.statusCode, expected, response.body.slice(0, 500)); return response;
  };
  const wait = async predicate => { for (let n = 0; n < 3000; n++) { const value = await predicate(); if (value) return value; await delay(50); } throw Error('Timed out'); };
  const sha = value => createHash('sha256').update(value).digest('hex');
  try {
    const registered = await api('POST', '/auth/register', { email: 'command@test.example', password: 'Command-test-2026', name: '命令日志' }, 201); cookie = registered.headers['set-cookie'].split(';')[0];
    const other = await api('POST', '/auth/register', { email: 'other-command@test.example', password: 'Command-test-2026', name: '其他用户' }, 201, ''), otherCookie = other.headers['set-cookie'].split(';')[0];
    const task = (await api('POST', '/tasks', { prompt: '执行命令并保存日志', permissionMode: 'full' }, 201)).json();
    const done = await wait(async () => { const value = (await api('GET', '/tasks/' + task.id)).json(); return !['queued', 'running'].includes(value.status) && value; });
    assert.equal(done.status, 'completed', done.error);
    const end = done.events.find(event => event.type === 'tool_end'); assert.ok(end, JSON.stringify(done)); assert.equal(end.data.error, false);
    const manifest = (await api('GET', end.data.result.url)).json(), url = manifest.commandLog?.url; assert.ok(url); assert.equal(manifest.commandLog.status, 'completed');
    await t.test('longer than the former cumulative limit: exact text, independent streams, small events and authorization', async () => {
      assert.ok(end.data.output.text.length <= 64000); assert.ok(JSON.stringify(end).length < 128000);
      const page = (await api('GET', url)).json(); assert.ok(page.text.startsWith('START 中文🙂')); assert.ok(page.nextOffset); assert.equal(page.streams.stdout.characters, long.length);
      const middle = (await api('GET', url + '?offset=311')).json(); assert.equal(middle.text, long.slice(311, 32311));
      const stdout = await api('GET', url + '/download'); assert.equal(sha(stdout.body), sha(long)); assert.match(stdout.headers['content-disposition'], /attachment/);
      const stderr = (await api('GET', url + '/download?channel=stderr')).body;
      assert.equal(sha(stderr), sha(expectedErr), JSON.stringify({ actualLength: stderr.length, expectedLength: expectedErr.length, tail: stderr.slice(-100) }));
      let offset = 0, text = ''; do { const page = (await api('GET', url + '?channel=stderr&offset=' + offset)).json(); text += page.text; offset = page.nextOffset; } while (offset !== null);
      assert.equal(sha(text), sha(expectedErr));
      await api('GET', url, undefined, 404, otherCookie); await api('GET', url + '/download', undefined, 401, '');
      await api('GET', url + '?offset=-1', undefined, 400); await api('GET', url + '/download?channel=invalid', undefined, 400);
      await api('GET', url + '?channel=combined', undefined, 400); await api('GET', url + '/download?channel=combined', undefined, 400);
    });
    const logs = app.get(CommandLogs), workspaces = app.get(WorkspacesService);
    await t.test('transient sandbox and nonzero exit preserve stdout/stderr before container removal', async () => {
      const tools = app.get(ExtensionTools).create(task, join(directory, 'unused'), async () => {}, false, { runId: 'sandbox', secrets: [] });
      const output = await tools.find(tool => tool.name === 'run_code').execute('failed', { language: 'python', code: 'import sys\nprint("sandbox-out")\nprint("sandbox-err", file=sys.stderr)\nsys.exit(7)' });
      assert.equal(JSON.parse(output.content[0].text).result.exitCode, 7); assert.equal(output.isError, true);
      const ref = await logs.reference(task.id, 'sandbox', 'failed'); assert.equal(ref.status, 'completed');
      assert.equal((await api('GET', ref.url + '/download')).body, 'sandbox-out\n'); assert.equal((await api('GET', ref.url + '/download?channel=stderr')).body, 'sandbox-err\n');
      const failed = await tools.find(tool => tool.name === 'workspace_exec').execute('workspace-failed', { command: 'echo failed-command >&2; exit 8' });
      assert.equal(failed.isError, true); assert.equal(JSON.parse(failed.content[0].text).result.exitCode, 8);
    });
    await t.test('cancellation drains received chunks; duplicate capture cannot rerun a command', async () => {
      const abort = new AbortController(); let seen = '';
      await assert.rejects(logs.capture(task.id, 'cancel', 'command', [], sink => workspaces.run(task, { kind: 'code', language: 'shell', code: "printf 'BEFORE_STOP'; sleep 60", timeoutSeconds: 120 }, abort.signal, undefined, async output => {
        await sink(output); seen += Buffer.from(output.data, 'base64'); if (seen.includes('BEFORE_STOP')) abort.abort();
      })), /停止/);
      const ref = await logs.reference(task.id, 'cancel', 'command'); assert.equal(ref.status, 'interrupted'); assert.equal((await api('GET', ref.url + '/download')).body, 'BEFORE_STOP');
      let reran = false; await assert.rejects(logs.capture(task.id, 'cancel', 'command', [], async () => { reran = true; }), /不能重复执行/); assert.equal(reran, false);
      await logs.capture(task.id, 'legacy', 'command', [], async () => 1);
      const legacy = await logs.reference(task.id, 'legacy', 'command'); assert.equal(legacy.status, 'unavailable'); assert.match((await api('GET', legacy.url)).json().error, /更新后端执行镜像/);
    });
    await t.test('log storage failure reports a partial log and cannot repeat the side effect', async () => {
      const { AgentExecution } = await import('../dist/agent-execution.js');
      const faultTask = await db.one("INSERT INTO tasks(id,owner_id,title,prompt,status,permission_mode) VALUES($1,$2,'Storage test','Storage test','completed','full') RETURNING *", [randomUUID(), task.owner_id]);
      const emit = (type, data) => db.query('INSERT INTO events(task_id,type,data) VALUES($1,$2,$3)', [faultTask.id, type, JSON.stringify(data)]);
      const run = new AgentExecution(db, faultTask, { retries: 0, autoCompact: true }, emit, () => {});
      const query = db.query; let effects = 0;
      const tool = { name: 'workspace_exec', execute: async id => logs.capture(faultTask.id, run.state.runId, id, [], async sink => { effects++; await sink({ channel: 'stdout', data: Buffer.from('z'.repeat(100)).toString('base64') }); }) };
      db.query = async function(sql, values) { if (sql.startsWith('INSERT INTO command_log_chunks')) throw Error('fixture storage error'); return query.call(this, sql, values); };
      try { await assert.rejects(run.wrap(tool).execute('failed', { command: 'side effect' }), error => error.code === 'EXECUTION_UNCERTAIN'); }
      finally { db.query = query; }
      assert.equal(effects, 1); const ref = await logs.reference(faultTask.id, run.state.runId, 'failed'); assert.equal(ref.status, 'interrupted');
      assert.match((await api('GET', ref.url)).json().error, /日志保存失败/);
      const receipts = await db.rows("SELECT data FROM events WHERE task_id=$1 AND type='tool_receipt' ORDER BY id", [faultTask.id]);
      assert.ok(receipts.length > 0); assert.ok(receipts.every(row => row.data.status === 'started')); assert.ok(run.failure);
      await assert.rejects(run.wrap(tool).execute('another-id', { command: 'side effect' }));
      const recovered = new AgentExecution(db, faultTask, { retries: 0, autoCompact: true }, emit, () => {});
      await assert.rejects(recovered.wrap(tool).execute('after-restart', { command: 'side effect' }), /相同操作仍有未确认回执/); assert.equal(effects, 1);
      await api('DELETE', '/tasks/' + faultTask.id);
    });
    let cancelledTask;
    await t.test('cancelling through the task API retains a tool result with its partial log reference', async () => {
      cancelNext = true;
      cancelledTask = (await api('POST', '/tasks', { prompt: '执行可取消的命令', permissionMode: 'full' }, 201)).json();
      await wait(async () => (await api('GET', '/tasks/' + cancelledTask.id)).json().events.some(event => event.type === 'tool_update' && event.data.output?.text.includes('CANCEL_TASK_OUTPUT')));
      await api('POST', '/tasks/' + cancelledTask.id + '/cancel', {}, 201);
      const stopped = await wait(async () => { const value = (await api('GET', '/tasks/' + cancelledTask.id)).json(); return value.status === 'cancelled' && value; });
      const end = stopped.events.find(event => event.type === 'tool_end' && event.data.name === 'bash'); assert.ok(end?.data.result, JSON.stringify(stopped.events));
      const manifest = (await api('GET', end.data.result.url)).json(); assert.equal(manifest.commandLog.status, 'interrupted');
      assert.equal((await api('GET', manifest.commandLog.url + '/download')).body, 'CANCEL_TASK_OUTPUT');
      cancelNext = false;
    });
    await db.query("INSERT INTO command_logs(id,task_id,run_id,call_id,status) VALUES('unfinished',$1,'crash','call','running')", [task.id]);
    await app.close();
    const { createBackup, restoreBackup } = await import('../dist/backup.js');
    const archive = await createBackup(process.env.DATA_DIR, '', 'Command-logs-backup-2026'); process.env.DATA_DIR = join(directory, 'restored');
    await restoreBackup(archive, 'Command-logs-backup-2026', process.env.DATA_DIR, '');
    app = await createApp(true); server = app.getHttpAdapter().getInstance(); db = app.get(Database);
    const login = await api('POST', '/auth/login', { email: 'command@test.example', password: 'Command-test-2026' }, 201, ''); cookie = login.headers['set-cookie'].split(';')[0];
    assert.equal(sha((await api('GET', url + '/download')).body), sha(long)); assert.equal((await db.one("SELECT status FROM command_logs WHERE id='unfinished'")).status, 'interrupted');
    if (process.env.COMMAND_LOGS_UI === '1') {
      await app.listen(0, '127.0.0.1'); const origin = await app.getUrl(); let stop; const stopped = new Promise(done => stop = done);
      control = createServer((req, res) => { if (req.url === '/__fixture') { res.writeHead(302, { 'Set-Cookie': cookie + '; Path=/; HttpOnly; SameSite=Strict', location: origin + '/#/task/' + task.id }); res.end(); } else if (req.url === '/__stop') { res.end('ok'); stop(); } else { res.writeHead(404); res.end(); } });
      await new Promise(done => control.listen(0, '127.0.0.1', done)); const controlUrl = `http://127.0.0.1:${control.address().port}`;
      console.log(JSON.stringify({ origin, fixtureUrl: controlUrl + '/__fixture', controlUrl, taskId: task.id, logUrl: url, cancelledTaskId: cancelledTask.id })); await stopped;
    }
    await api('DELETE', '/tasks/' + cancelledTask.id); await api('DELETE', '/tasks/' + task.id); assert.equal(Number((await db.one('SELECT count(*) AS n FROM command_logs')).n), 0); assert.equal(Number((await db.one('SELECT count(*) AS n FROM command_log_chunks')).n), 0);
  } finally {
    if (control) { control.closeAllConnections(); await new Promise(done => control.close(done)); }
    await app.close(); model.closeAllConnections(); await new Promise(done => model.close(done));
    const inside = relative(resolve(tmpdir()), resolve(directory)); assert.ok(inside.startsWith('zelos-command-logs-') && !inside.startsWith('..') && !isAbsolute(inside));
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
});
