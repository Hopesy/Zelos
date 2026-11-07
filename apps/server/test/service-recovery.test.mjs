import test from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve, isAbsolute } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { ClientFactory, JsonRpcTransportFactory } from '@a2a-js/sdk/client';
import { SendMessageRequest, GetTaskRequest, TaskState } from '@a2a-js/sdk';
import { respond } from './mcp-fixture.mjs';
import { answerTitleRequest } from './helpers/model-title-fixture.mjs';

async function until(read, check) {
  let value;
  for (let n = 0; n < 250; n++) { value = await read(); if (check(value)) return value; await delay(40); }
  throw Error('Recovery fixture timed out: ' + JSON.stringify(value));
}

test('hard process termination preserves service identities, frozen resources, files, Pi history and uncertain effects', { timeout: 90000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'zelos-service-recovery-'));
  const requests = [], effects = [], held = new Set(); let serverId, step = 0, child, origin, stderr = '';
  const mcp = createServer(async (req, res) => {
    if (req.method !== 'POST') { res.writeHead(405); res.end(); return; }
    let raw = ''; for await (const chunk of req) raw += chunk;
    const input = JSON.parse(raw);
    if (input.method === 'tools/call') {
      effects.push({ text: input.params.arguments.text, authorization: req.headers.authorization });
      if (input.params.arguments.text === 'uncertain-effect') {
        held.add(res); res.on('close', () => held.delete(res)); return;
      }
    }
    const output = await respond(input);
    res.writeHead(output ? 200 : 202, { 'content-type': 'application/json' }); res.end(output ? JSON.stringify(output) : '');
  });
  const model = createServer(async (req, res) => {
    if (req.method !== 'POST') { res.writeHead(405); res.end(); return; }
    let raw = ''; for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw); if (answerTitleRequest(body, res)) return;
    requests.push(body);
    const question = JSON.stringify(body.messages).includes('QUESTION_FIXTURE');
    const answered = body.messages.some(message => message.role === 'user' && JSON.stringify(message.content).includes('cabinet-A'));
    const verified = question && body.messages.some(message => message.role === 'assistant' && message.tool_calls?.some(call => call.function?.name === 'finish_task'));
    const text = question ? 'question-call' : step++ === 0 ? 'known-effect' : 'uncertain-effect';
    const tool = question ? answered ? 'finish_task' : 'ask_user' : 'mcp__z_' + serverId.replaceAll('-', '') + '__echo';
    const args = question ? answered ? { outcome: 'completed', summary: 'Question recovered', checks: [{ label: 'Answer', passed: true, evidence: 'cabinet-A' }] }
      : { title: 'Which cabinet?', options: ['cabinet-A', 'cabinet-B'] } : { text };
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const delta = verified ? { role: 'assistant', content: 'Question recovered: cabinet-A' } : { role: 'assistant', tool_calls: [{ index: 0, id: text, type: 'function', function: { name: tool, arguments: JSON.stringify(args) } }] };
    res.end('data: ' + JSON.stringify({ id: randomUUID(), object: 'chat.completion.chunk', created: 1, model: body.model,
      choices: [{ index: 0, delta, finish_reason: verified ? 'stop' : 'tool_calls' }] }) + '\n\ndata: [DONE]\n\n');
  });
  await Promise.all([new Promise(ok => mcp.listen(0, '127.0.0.1', ok)), new Promise(ok => model.listen(0, '127.0.0.1', ok))]);
  const modelOrigin = `http://127.0.0.1:${model.address().port}`;
  const pending = new Map();
  const command = (action, options = {}) => new Promise((accept, reject) => {
    const id = randomUUID(), timer = setTimeout(() => { pending.delete(id); reject(Error('IPC timeout: ' + action)); }, 15000);
    pending.set(id, { accept: value => { clearTimeout(timer); accept(value); }, reject: error => { clearTimeout(timer); reject(error); } });
    child.send({ id, action, ...options });
  });
  async function start() {
    child = fork(new URL('./helpers/service-recovery-process.mjs', import.meta.url), [], {
      windowsHide: true, stdio: ['ignore', 'ignore', 'pipe', 'ipc'], env: { ...process.env,
        DATA_DIR: join(root, 'data'), ZELOS_HOME: join(root, 'home'), HOME: root, USERPROFILE: root,
        DATABASE_URL: '', NODE_ENV: 'test', PI_OFFLINE: '1', ZELOS_TEST_ALLOW_LOOPBACK: 'true',
        ZELOS_IMAGE_PROFILE: 'core', AGENT_MODEL: '', AGENT_API_KEY: '', AGENT_BASE_URL: '', AGENT_CONCURRENCY: '2' },
    });
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-6000); });
    child.on('message', value => {
      const request = pending.get(value.id); if (!request) return;
      pending.delete(value.id); value.error ? request.reject(Error(value.error)) : request.accept(value.value);
    });
    child.on('exit', () => { for (const request of pending.values()) request.reject(Error('Fixture exited: ' + stderr)); pending.clear(); });
    origin = await new Promise((accept, reject) => {
      const timer = setTimeout(() => reject(Error('Startup timeout: ' + stderr)), 20000);
      child.once('exit', () => { clearTimeout(timer); reject(Error('Startup failed: ' + stderr)); });
      child.on('message', value => { if (value.ready) { clearTimeout(timer); accept(value.ready); } });
    });
  }
  async function kill() {
    const exited = once(child, 'exit'); child.kill('SIGKILL'); await exited; child = null;
  }
  const api = async (method, endpoint, body, cookie) => {
    const response = await fetch(origin + '/api' + endpoint, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const value = await response.json(); assert.ok(response.ok, JSON.stringify(value)); return { value, response };
  };
  const clientFor = token => new ClientFactory({ transports: [new JsonRpcTransportFactory({ fetchImpl: (url, init = {}) => {
    const headers = new Headers(init.headers); headers.set('Authorization', 'Bearer ' + token); return fetch(url, { ...init, headers });
  } })] }).createFromUrl(origin);
  try {
    await start();
    const a = await command('provision', { name: 'xdterminal-service' }), b = await command('provision', { name: 'xdtrace-service' });
    const login = await api('POST', '/auth/login', { email: a.email, password: a.password });
    const cookie = login.response.headers.get('set-cookie').split(';')[0];
    await api('POST', '/models', { provider: 'openai-completions', model: 'frozen-v1', baseUrl: modelOrigin + '/v1', apiKey: 'model-fixture-key', options: { reasoning: false } }, cookie);
    await api('POST', '/model-profiles', { name: 'caller', expectedRevision: 0 }, cookie);
    const install = async version => (await api('POST', '/skill-packages', { name: 'recovery-skill', files: [{ path: 'SKILL.md',
      data: Buffer.from(`---\nname: recovery-skill\ndescription: RECOVERY_SKILL_V${version}\n---\nRECOVERY_SKILL_V${version}\n`).toString('base64') }] }, cookie)).value;
    let skill = await install(1);
    let server = (await api('POST', '/mcp', { name: 'caller', target: 'cloud', connection: { transport: 'http', url: `http://127.0.0.1:${mcp.address().port}/mcp`, exposure: 'direct', headers: { Authorization: 'Bearer caller-fixture-key' } } }, cookie)).value;
    server = (await api('POST', `/mcp/${server.id}/probe`, { version: server.version }, cookie)).value;
    server = (await api('PATCH', `/mcp/${server.id}/enabled`, { version: server.version, enabled: true }, cookie)).value; serverId = server.id;
    const declaration = revision => ({ name: 'caller', expectedRevision: revision, execution: { kind: 'isolated' }, skills: [{ id: skill.id, checksum: skill.checksum }], mcp: [{ id: server.id, version: server.version }] });
    await api('POST', '/service-resources', declaration(0), cookie);
    const bytes = Buffer.from('service recovery source fixture'), form = new FormData(); form.append('file', new Blob([bytes]), 'source.txt');
    const upload = await fetch(origin + '/api/a2a/files', { method: 'POST', headers: { authorization: 'Bearer ' + a.credential.token }, body: form });
    assert.equal(upload.status, 201); const file = await upload.json();
    const request = SendMessageRequest.fromJSON({ message: { messageId: randomUUID(), role: 'ROLE_USER', parts: [{ text: 'Exercise durable caller tools' },
      { data: { type: 'zelos.task.v1', modelProfile: 'caller', resources: { name: 'caller', revision: 1 }, fileIds: [file.id] } }] }, configuration: { returnImmediately: true } });
    let client = await clientFor(a.credential.token); const submitted = await client.sendMessage(request);
    assert.equal((await client.sendMessage(request)).id, submitted.id, 'repeated durable message reuses the accepted task');
    const questionTask = await client.sendMessage(SendMessageRequest.fromJSON({ message: { messageId: randomUUID(), role: 'ROLE_USER',
      parts: [{ text: 'QUESTION_FIXTURE' }, { data: { type: 'zelos.task.v1', modelProfile: 'caller', resources: { name: 'caller', revision: 1 } } }] }, configuration: { returnImmediately: true } }));
    await api('POST', '/models', { provider: 'openai-completions', model: 'new-v2', baseUrl: modelOrigin + '/new', apiKey: 'changed-fixture-key' }, cookie);
    await api('POST', '/model-profiles', { name: 'caller', expectedRevision: 1 }, cookie);
    skill = await install(2); await api('POST', '/service-resources', declaration(1), cookie);
    await command('start');
    await until(async () => effects.length, count => count === 2);
    const waiting = await until(() => client.getTask(GetTaskRequest.fromJSON({ id: questionTask.id })), task => task.status.state === TaskState.TASK_STATE_INPUT_REQUIRED);
    const before = await command('inspect', { taskId: submitted.id });
    assert.equal(before.model.model, 'frozen-v1'); assert.equal(before.resources.metadata.revision, 1);
    assert.equal(before.modelBinding.metadata.profileRevision, 1);
    assert.ok(before.receipts.some(r => r.data.status === 'completed'));
    assert.ok(before.receipts.some(r => r.data.status === 'started' && r.data.providerCallId === 'uncertain-effect'));
    assert.match(before.native, /known-effect/); assert.match(before.native, /uncertain-effect/);
    assert.match(JSON.stringify(requests), /RECOVERY_SKILL_V1/); assert.doesNotMatch(JSON.stringify(requests), /RECOVERY_SKILL_V2/);
    const headers = { authorization: 'Bearer ' + a.credential.token };
    const initialActivity = await (await fetch(origin + `/api/a2a/tasks/${submitted.id}/activity`, { headers })).json();
    await kill(); await start();
    client = await clientFor(a.credential.token);
    const recovered = await client.getTask(GetTaskRequest.fromJSON({ id: submitted.id }));
    assert.equal(recovered.metadata.interrupted, true);
    assert.equal((await client.sendMessage(request)).id, submitted.id);
    const restoredQuestion = await client.getTask(GetTaskRequest.fromJSON({ id: questionTask.id }));
    assert.equal(restoredQuestion.status.state, TaskState.TASK_STATE_INPUT_REQUIRED);
    assert.deepEqual(restoredQuestion.status.message.metadata.question, waiting.status.message.metadata.question);
    const after = await command('inspect', { taskId: submitted.id });
    assert.equal(after.task.owner_id, a.ownerId); assert.equal(after.task.status, 'interrupted');
    assert.deepEqual(after.modelBinding, before.modelBinding); assert.deepEqual(after.resources, before.resources);
    assert.equal(after.native, before.native); assert.deepEqual(after.receipts, before.receipts);
    for (const message of before.messages) assert.ok(after.messages.some(item => item.id === message.id));
    const downloaded = await fetch(origin + `/api/a2a/files/${file.id}`, { headers }); assert.equal(downloaded.status, 200);
    assert.equal(createHash('sha256').update(Buffer.from(await downloaded.arrayBuffer())).digest('hex'), file.content_hash);
    const next = await (await fetch(origin + `/api/a2a/tasks/${submitted.id}/activity?after=${initialActivity.nextCursor}`, { headers })).json();
    assert.ok(next.items.some(item => item.type === 'state' && item.status === 'interrupted'));
    assert.ok(next.items.every(item => !initialActivity.items.some(old => old.eventId === item.eventId)));
    const denied = await fetch(origin + `/api/a2a/tasks/${submitted.id}/activity`, { headers: { authorization: 'Bearer ' + b.credential.token } }); assert.equal(denied.status, 404);
    const answer = SendMessageRequest.fromJSON({ message: { messageId: randomUUID(), role: 'ROLE_USER', taskId: questionTask.id, contextId: questionTask.contextId,
      parts: [{ text: 'cabinet-A' }, { data: { type: 'zelos.task.v1', questionId: waiting.status.message.metadata.question.id } }] }, configuration: { returnImmediately: true } });
    const replies = await Promise.all([client.sendMessage(answer), client.sendMessage(answer)]);
    assert.ok(replies.every(task => task.id === questionTask.id));
    await command('start');
    await until(() => client.getTask(GetTaskRequest.fromJSON({ id: questionTask.id })), task => task.status.state === TaskState.TASK_STATE_COMPLETED);
    const answeredState = await command('inspect', { taskId: questionTask.id });
    assert.equal(answeredState.messages.filter(message => message.role === 'user' && message.content === 'cabinet-A').length, 1);
    assert.equal(effects.length, 2, 'unconfirmed effects remain available for reconciliation');
    assert.deepEqual(effects.map(effect => effect.authorization), ['Bearer caller-fixture-key', 'Bearer caller-fixture-key']);
  } catch (error) { console.error(error); throw error; } finally {
    if (child && child.exitCode === null) await kill();
    for (const response of held) response.destroy();
    model.closeAllConnections(); mcp.closeAllConnections();
    await Promise.all([new Promise(ok => model.close(ok)), new Promise(ok => mcp.close(ok))]);
    const rel = relative(resolve(tmpdir()), resolve(root)); assert.ok(rel.startsWith('zelos-service-recovery-') && !isAbsolute(rel) && !rel.startsWith('..'));
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
