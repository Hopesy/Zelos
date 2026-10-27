import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, writeFile, rm, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { answerTitleRequest } from './helpers/model-title-fixture.mjs';

test('real Pi, local transport, permission and persisted result summaries remain consistent', { timeout: process.env.TOOL_SUMMARY_UI ? 300000 : 90000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-summary-flow-')), root = join(directory, 'workspace'); await mkdir(root);
  await writeFile(join(root, 'sample.txt'), 'before\nneedle 中文🙂\nafter');
  await writeFile(join(root, 'long.txt'), 'long output\n'.repeat(2500));
  const shell = process.platform === 'win32' ? 'powershell' : 'bash';
  const command = process.platform === 'win32' ? "Write-Output SUMMARY_READY; while (-not (Test-Path 'release.flag')) { Start-Sleep -Milliseconds 100 }; Write-Output 'failure output'; exit 17"
    : "echo SUMMARY_READY; while [ ! -f release.flag ]; do sleep .1; done; echo 'failure output'; exit 17";
  const script = [
    ['read', { path: 'sample.txt', offset: 2, limit: 1 }], ['ls', {}],
    ['grep', { pattern: 'needle', path: 'sample.txt', context: 1 }], ['find', { pattern: '*.txt' }],
    ['read', { path: 'long.txt' }],
    ['codemode', { code: 'text(await tools.read({path: "sample.txt", offset: 1, limit: 1}));' }],
    [shell, { command, timeout: 240 }], [shell, { command: 'exit 0' }],
    ['finish_task', { outcome: 'completed', summary: '已核对读取、搜索和命令结果', checks: [{ label: '故障演练', passed: true, evidence: '命令按预期返回 17，随后命令正常结束。' }] }],
  ];
  let calls = 0, worker, control, app;
  const model = createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    if (answerTitleRequest(JSON.parse(raw), res)) return;
    const step = script[calls++], delta = step ? { role: 'assistant', tool_calls: [{ index: 0, id: 'summary_' + calls, type: 'function', function: { name: step[0], arguments: JSON.stringify(step[1]) } }] }
      : { role: 'assistant', content: '已核对结果。失败的命令保留退出码和日志，后续命令已正常完成。' };
    res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.end(`data: ${JSON.stringify({ id: randomUUID(), object: 'chat.completion.chunk', created: 1, model: 'fixture', choices: [{ index: 0, delta, finish_reason: step ? 'tool_calls' : 'stop' }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise(done => model.listen(0, '127.0.0.1', done));
  Object.assign(process.env, { DATA_DIR: join(directory, 'data'), DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true', AGENT_PROVIDER: 'openai-completions', AGENT_MODEL: 'fixture', AGENT_API_KEY: 'summary-fixture-secret', AGENT_HEADERS_JSON: '{}', AGENT_BASE_URL: `http://127.0.0.1:${model.address().port}/v1`, PI_OFFLINE: '1', WEB_DIST: resolve('../web/dist') });
  const toolsDir = fileURLToPath(new URL('../../desktop/.stage/service/executor-tools', import.meta.url));
  if (process.platform === 'win32' && await access(join(toolsDir, 'bin/fd.exe')).then(() => true, () => false)) process.env.PI_CODING_AGENT_DIR = toolsDir;
  const { createApp } = await import('../dist/app.js'), { DeviceExecution } = await import('../dist/device-execution.js');
  let server, cookie;
  const api = async (method, path, payload, expected = 200) => { const response = await server.inject({ method, url: '/api' + path, payload, headers: cookie ? { cookie } : {} }); assert.equal(response.statusCode, expected, response.body.slice(0, 800)); return response; };
  const wait = async predicate => { for (let i = 0; i < 1600; i++) { const result = await predicate(); if (result) return result; await delay(25); } throw Error('Timed out'); };
  const stopWorker = async () => { if (worker && worker.exitCode === null && !worker.signalCode) { const exit = once(worker, 'exit'); worker.kill(); await exit; } };
  try {
    app = await createApp(true); server = app.getHttpAdapter().getInstance(); await app.listen(0, '127.0.0.1'); const origin = await app.getUrl(), devices = app.get(DeviceExecution);
    const registered = await api('POST', '/auth/register', { email: 'summary@test.example', name: '工具摘要验收', password: 'Summary-test-2026' }, 201); cookie = registered.headers['set-cookie'].split(';')[0]; const owner = registered.json();
    const device = await devices.register(owner.id, { name: 'Summary fixture', platform: process.platform }), workspace = await devices.bind(owner.id, device.id, { id: randomUUID(), name: '工具结果' });
    worker = spawn(process.execPath, [resolve('dist/executor/worker.js')], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] }); worker.stderr.resume();
    worker.send({ type: 'start', settings: { origin, token: device.token, stateDir: join(directory, 'state'), grants: [{ id: workspace.id, root, name: 'Summary' }] } }); await wait(() => devices.online(device.id));
    const task = (await api('POST', '/tasks', { prompt: '读取文件并检查搜索与命令结果', workspaceId: workspace.id, permissionMode: 'default' }, 201)).json();
    const get = async () => (await api('GET', '/tasks/' + task.id)).json();
    const permission = await wait(async () => { const value = await get(); return value.agent_state?.question?.kind === 'permission' && value; });
    assert.ok(permission.events.some(event => event.type === 'tool_end' && event.data.summary === '第 2 行 · 尚有后续'));
    if (process.env.TOOL_SUMMARY_UI === '1') {
      let stop; const stopped = new Promise(done => stop = done);
      control = createServer(async (req, res) => {
        if (req.url === '/__fixture') { res.writeHead(302, { 'Set-Cookie': cookie + '; Path=/; HttpOnly; SameSite=Strict', location: origin + '/#/task/' + task.id }); res.end(); }
        else if (req.url === '/__release') { await writeFile(join(root, 'release.flag'), 'go'); res.end('ok'); }
        else if (req.url === '/__state') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(await get())); }
        else if (req.url === '/__stop') { await writeFile(join(root, 'release.flag'), 'go'); res.end('ok'); stop(); }
        else { res.writeHead(404); res.end(); }
      });
      await new Promise(done => control.listen(0, '127.0.0.1', done)); const controlUrl = `http://127.0.0.1:${control.address().port}`;
      console.log(JSON.stringify({ origin, fixtureUrl: controlUrl + '/__fixture', controlUrl, taskId: task.id })); await stopped;
    } else {
      await api('POST', `/tasks/${task.id}/answer`, { questionId: permission.agent_state.question.id, answer: permission.agent_state.question.options.find(option => option.startsWith('总是允许')) }, 201);
      await wait(async () => (await get()).events.some(event => event.type === 'tool_update' && event.data.output?.text.includes('SUMMARY_READY')));
      await writeFile(join(root, 'release.flag'), 'go');
    }
    const done = await wait(async () => { const value = await get(); return !['running', 'queued', 'waiting'].includes(value.status) && value; });
    assert.equal(done.status, 'completed', done.error);
    const ends = done.events.filter(event => event.type === 'tool_end'), summaries = ends.map(event => event.data.summary).filter(Boolean);
    for (const expected of ['第 2 行 · 尚有后续', '列出 2 项', '3 行结果', '2 行结果', '第 1–2000 行 · 尚有后续 · 输出已截取', '第 1 行 · 尚有后续', '退出码 17', '退出码 0']) assert.ok(summaries.includes(expected), JSON.stringify(summaries));
    assert.ok(ends.some(event => event.data.summary === '退出码 17' && event.data.error));
    const child = done.events.find(event => event.type === 'tool_start' && event.data.parentToolCallId); assert.ok(child); assert.equal(ends.find(event => event.data.id === child.data.id).data.summary, '第 1 行 · 尚有后续');
    const failed = ends.find(event => event.data.summary === '退出码 17'), result = (await api('GET', failed.data.result.url)).json();
    assert.ok(result.commandLog); assert.match((await api('GET', result.commandLog.url + '/download')).body, /SUMMARY_READY[\s\S]*failure output/);
    await stopWorker(); await app.close(); app = await createApp(true); server = app.getHttpAdapter().getInstance();
    const restored = (await api('GET', '/tasks/' + task.id)).json(); assert.deepEqual(restored.events.filter(event => event.type === 'tool_end').map(event => event.data.summary).filter(Boolean), summaries);
    assert.equal(calls, 10);
  } finally {
    await stopWorker(); if (control) { control.closeAllConnections(); await new Promise(done => control.close(done)); }
    if (app) await app.close(); model.closeAllConnections(); await new Promise(done => model.close(done));
    const inside = relative(resolve(tmpdir()), resolve(directory)); assert.ok(inside.startsWith('zelos-summary-flow-') && !inside.startsWith('..') && !isAbsolute(inside)); await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
