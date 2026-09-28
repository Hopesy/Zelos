// Isolated UI fixture; no production credentials or user data are loaded.
import { createServer } from 'node:http';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { artifactTurn } from './artifact-model.mjs';
const dataDir = await mkdtemp(join(tmpdir(), 'zelos-artifact-ui-'));
const localMode = process.argv.includes('--local');
const model = createServer(async (request, response) => {
  let raw = ''; for await (const chunk of request) raw += chunk;
  const input = JSON.parse(raw); await delay(1400);
  const called = input.messages.flatMap(message => message.tool_calls || []).map(call => call.function.name);
  const steps = [
    ['write', { path: '验收报告.md', content: '# 本机成果\n\n第一版内容。\n' }],
    ['read', { path: '验收报告.md' }],
    ['edit', { path: '验收报告.md', oldText: '第一版内容。', newText: '第二版内容：已完成本机验收。' }],
    ['finish_task', { outcome: 'completed', summary: '本机成果已完成，可切换版本查看。', checks: [{ label: '回读与编辑', passed: true, evidence: 'read 和 edit 真实回执' }] }],
  ];
  const next = steps[called.length];
  const native = localMode && input.tools?.some(tool => tool.function.name === 'write');
  const delta = native ? next ? { role: 'assistant', tool_calls: [{ index: 0, id: randomUUID(), type: 'function', function: { name: next[0], arguments: JSON.stringify(next[1]) } }] } : { role: 'assistant', content: '本机成果已完成。' } : artifactTurn(input);
  response.writeHead(200, { 'Content-Type': 'text/event-stream' });
  response.end('data: ' + JSON.stringify({ id: 'artifact-fixture', object: 'chat.completion.chunk', created: 1, model: 'artifact-fixture', choices: [{ index: 0, delta, finish_reason: delta.tool_calls ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 } }) + '\n\ndata: [DONE]\n\n');
});
await new Promise(resolve => model.listen(0, '127.0.0.1', resolve));
Object.assign(process.env, { DATA_DIR: dataDir, DATABASE_URL: '', NODE_ENV: 'test', PUBLIC_APP_URL: '', WEB_DIST: resolve('web/dist'), ALLOW_REGISTRATION: 'false', AGENT_PROVIDER: 'openai-completions', AGENT_MODEL: 'artifact-fixture', AGENT_API_KEY: 'local-fixture', AGENT_BASE_URL: `http://127.0.0.1:${model.address().port}/v1` });
const { createApp } = await import('../dist/app.js');
const app = await createApp(true), server = app.getHttpAdapter().getInstance();
const registration = await server.inject({ method: 'POST', url: '/api/auth/register', payload: { email: 'artifact@zelos.test', password: 'Artifact-local-test-2026', name: '成果验收' } });
if (registration.statusCode !== 201) throw Error(registration.body);
const cookie = registration.headers['set-cookie'].split(';')[0];
await app.listen(3055, '127.0.0.1');
let worker, workspaceId;
if (localMode) {
  const { DeviceExecution } = await import('../dist/device-execution.js');
  const devices = app.get(DeviceExecution), owner = registration.json().id;
  const device = await devices.register(owner, { name: '隔离验收设备', platform: process.platform });
  workspaceId = randomUUID();
  await devices.bind(owner, device.id, { id: workspaceId, name: '本机验收目录' });
  const root = join(dataDir, 'local-workspace'); await mkdir(root);
  worker = spawn(process.execPath, [resolve('server/dist/executor/worker.js')], { cwd: resolve('server'), windowsHide: true, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  // This fixture grants only its fresh temporary directory. Real desktop prompts are unchanged.
  worker.on('message', message => { if (message.type === 'approval') worker.send({ type: 'approval', id: message.id, allowed: true }); });
  worker.send({ type: 'start', settings: { origin: 'http://127.0.0.1:3055', token: device.token, stateDir: join(dataDir, 'executor'), grants: [{ id: workspaceId, name: '本机验收目录', root }], officeRoot: process.env.ZELOS_TEST_OFFICE_ROOT } });
  for (let i = 0; !devices.online(device.id); i++) { if (i > 100) throw Error('Fixture worker failed to connect'); await delay(100); }
}
await writeFile('desktop/.qa/artifacts-runtime.json', JSON.stringify({ origin: 'http://127.0.0.1:3055', dataDir, cookie, workspaceId }));
console.log('Artifact UI fixture ready: http://127.0.0.1:3055');
const stop = async () => { worker?.kill(); model.closeAllConnections(); model.close(); await app.close(); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
