import test from 'node:test';
import { answerTitleRequest } from './helpers/model-title-fixture.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { createCanvas } from '@napi-rs/canvas';
import { attachmentPreparer } from '../dist/agent-attachments.js';
import { storage } from '../dist/storage.js';

const wait = async operation => { for (let n = 0; n < 600; n++) { const result = await operation(); if (result) return result; await delay(20); } throw Error('Fixture timed out'); };
const images = request => request.messages.flatMap(message => Array.isArray(message.content) ? message.content : []).filter(part => part.type === 'image_url');
const text = request => JSON.stringify(request.messages);
const cleanup = async directory => {
  const inside = relative(resolve(tmpdir()), resolve(directory));
  assert.ok(inside.startsWith('zelos-input-attachments-') && !inside.startsWith('..') && !isAbsolute(inside));
  await rm(directory, { recursive: true, force: true });
};

test('queued attachments reach the actual Pi provider with durable identity and correct timing', { timeout: 90000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-input-attachments-'));
  const requests = [], gates = [];
  let respond = async () => ({ role: 'assistant', content: '处理完成' });
  const remote = createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    const request = JSON.parse(raw); if (answerTitleRequest(request, res)) return;
    requests.push(request);
    const delta = await respond(request, res, requests.length);
    if (res.destroyed) return;
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end(`data: ${JSON.stringify({ id: randomUUID(), object: 'chat.completion.chunk', created: 1, model: 'fixture', choices: [{ index: 0, delta, finish_reason: delta.tool_calls ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 80, completion_tokens: 10, total_tokens: 90 } })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise(done => remote.listen(0, '127.0.0.1', done));
  Object.assign(process.env, { DATA_DIR: directory, DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true', AGENT_MODEL: 'fixture', AGENT_API_KEY: 'attachment-fixture-only', AGENT_BASE_URL: `http://127.0.0.1:${remote.address().port}/v1`, AGENT_HEADERS_JSON: '{}', PI_OFFLINE: '1' });
  const { createApp } = await import('../dist/app.js'), { FilesService } = await import('../dist/files.js'), { Database } = await import('../dist/database.js'), { AgentService } = await import('../dist/agent.js');
  const app = await createApp(true), http = app.getHttpAdapter().getInstance(), db = app.get(Database), files = app.get(FilesService), agent = app.get(AgentService);
  let cookie = '';
  const api = async (method, path, payload, expected = method === 'POST' ? 201 : 200) => {
    const response = await http.inject({ method, url: '/api' + path, payload, headers: { cookie } });
    assert.equal(response.statusCode, expected, response.body);
    return { data: response.json(), cookie: response.cookies.map(c => `${c.name}=${c.value}`).join('; ') };
  };
  const finished = id => wait(async () => { const task = (await api('GET', `/tasks/${id}`)).data; return !['running', 'queued'].includes(task.status) && task; });
  const gate = () => { const value = Promise.withResolvers(); gates.push(value); return value; };
  const hold = async (value, res) => { res.once('close', value.resolve); await value.promise; };
  try {
    const owner = await api('POST', '/auth/register', { email: 'attachments@test.example', password: randomUUID(), name: '附件测试' }); cookie = owner.cookie;
    const canvas = createCanvas(48, 32); canvas.getContext('2d').fillRect(0, 0, 48, 32);
    const png = await files.put(owner.data.id, '补充设计.png', canvas.toBuffer('image/png'));
    const doc = await files.put(owner.data.id, '补充资料.txt', Buffer.from('ATTACHED_DOCUMENT_BODY'));
    const withdrawn = await files.put(owner.data.id, 'WITHDRAWN.txt', Buffer.from('MUST_NOT_ENTER_CONTEXT'));
    const attach = (id, key, prompt, mode, ids) => api('POST', `/tasks/${id}/steer`, { idempotencyKey: key, prompt, mode, fileIds: ids });
    await t.test('pending inputs have no five-item quota or thirty-item visibility cutoff and reach the native queue once', async () => {
      const offset = requests.length, first = gate();
      respond = async (_request, res, count) => {
        if (count === offset + 1) await hold(first, res);
        return { role: 'assistant', content: '处理完成' };
      };
      const task = (await api('POST', '/tasks', { prompt: 'Wait for queued requirements' })).data;
      await wait(() => requests.length === offset + 1);
      const inputs = Array.from({ length: 32 }, (_, n) => ({ key: randomUUID(), prompt: `QUEUED_REQUIREMENT_${n}`, mode: n % 2 ? 'followUp' : 'steer' }));
      for (const input of inputs) await attach(task.id, input.key, input.prompt, input.mode, []);
      await attach(task.id, inputs[0].key, inputs[0].prompt, inputs[0].mode, []);
      const pending = (await api('GET', `/tasks/${task.id}/inputs`)).data.items;
      assert.equal(pending.filter(item => item.status !== 'delivered').length, inputs.length);
      first.resolve(); const done = await finished(task.id); assert.equal(done.status, 'completed', done.error);
      const delivered = (await api('GET', `/tasks/${task.id}/inputs`)).data.items;
      assert.equal(delivered.length, 30, 'settled history remains compact'); assert.ok(delivered.every(item => item.status === 'delivered'));
      for (const input of inputs) {
        assert.equal(done.events.filter(event => event.type === 'input_delivered' && event.data.key === input.key).length, 1);
        assert.equal(requests.at(-1).messages.filter(message => message.role === 'user' && (typeof message.content==='string'?message.content:message.content.filter(part=>part.type==='text').map(part=>part.text).join(''))===input.prompt).length, 1);
      }
    });
    await t.test('images, documents, queue edits and withdrawal preserve steer/follow-up ordering', async () => {
      const offset = requests.length, first = gate(), second = gate();
      respond = async (_request, res, count) => {
        if (count === offset + 1) { await hold(first, res); return { role: 'assistant', tool_calls: [{ index: 0, id: 'list', type: 'function', function: { name: 'ls', arguments: '{}' } }] }; }
        if (count === offset + 2) await hold(second, res);
        return { role: 'assistant', content: '处理完成' };
      };
      const task = (await api('POST', '/tasks', { prompt: 'BASE 查看目录然后回答' })).data;
      await wait(() => requests.length === offset + 1);
      const steerKey = randomUUID(), followKey = randomUUID(), cancelKey = randomUUID();
      await attach(task.id, steerKey, 'STEER_IMAGE', 'steer', [png.id]);
      await attach(task.id, steerKey, 'STEER_IMAGE', 'steer', [png.id]);
      await api('POST', `/tasks/${task.id}/steer`, { idempotencyKey: steerKey, prompt: 'STEER_IMAGE', mode: 'steer', fileIds: [doc.id] }, 409);
      await attach(task.id, followKey, 'FOLLOW_DOC', 'followUp', [doc.id]);
      await attach(task.id, cancelKey, 'WITHDRAWN', 'followUp', [withdrawn.id]);
      await api('PATCH', `/tasks/${task.id}/inputs/${followKey}`, { version: 1, prompt: 'EDITED_FOLLOW_DOC', mode: 'followUp' });
      await api('DELETE', `/tasks/${task.id}/inputs/${cancelKey}`, { version: 1 });
      const list = (await api('GET', `/tasks/${task.id}/inputs`)).data.items;
      assert.equal(list.length, 3); assert.equal(list.find(item => item.key === followKey).files[0].name, doc.name);
      first.resolve(); await wait(() => requests.length === offset + 2);
      assert.equal(images(requests[offset]).length, 0);
      assert.equal(images(requests[offset + 1]).length, 1);
      assert.match(text(requests[offset + 1]), /STEER_IMAGE/);
      assert.doesNotMatch(text(requests[offset + 1]), /FOLLOW_DOC|补充资料|WITHDRAWN/);
      second.resolve(); const done = await finished(task.id); assert.equal(done.status, 'completed', done.error);
      assert.match(text(requests.at(-1)), /EDITED_FOLLOW_DOC/); assert.doesNotMatch(text(requests.at(-1)), /WITHDRAWN/);
      const path = join(storage.workspace(directory,owner.data.id,task.workspace_id), 'input', `${doc.id.slice(0, 8)}-${doc.name}`);
      assert.equal(await readFile(path, 'utf8'), 'ATTACHED_DOCUMENT_BODY');
      const encoded = images(requests[offset + 1])[0].image_url.url.split(',')[1];
      assert.ok(!JSON.stringify(done.events).includes(encoded), 'image data stays in native model context, not event logs');
      assert.equal(done.events.filter(event => event.type === 'agent_input' && event.data.key === steerKey).length, 1);
      const input = (await api('GET', `/tasks/${task.id}/inputs`)).data.items.find(item => item.key === steerKey);
      assert.equal(input.status, 'delivered');
      // Change the task's latest attachments, then replay the earlier image input.
      await api('POST', `/tasks/${task.id}/messages`, { prompt: 'LATEST_OTHER_FILE', fileIds: [doc.id] });
      await finished(task.id);
      const before = requests.length;
      const branch = (await api('POST', `/tasks/${task.id}/conversation/messages/${input.messageId}/replay`, { action: 'edit', prompt: 'REPLAY_IMAGE', idempotencyKey: randomUUID() })).data;
      await finished(branch.id);
      const latestUser = requests[before].messages.find(message => message.role === 'user' && JSON.stringify(message.content).includes('REPLAY_IMAGE'));
      assert.equal(latestUser.content.filter(part => part.type === 'image_url').length, 1);
      assert.match(JSON.stringify(latestUser), /补充设计/); assert.doesNotMatch(JSON.stringify(latestUser), /补充资料/);
      const branchDetail = (await api('GET', `/tasks/${branch.id}`)).data;
      assert.deepEqual(branchDetail.events.find(event => event.type === 'message_attachments' && event.data.files?.length).data.fileIds, [png.id]);
    });
    await t.test('resuming retains initial images once and preserves edits to already materialized attachments',async()=>{
      const first=gate(),offset=requests.length;
      respond=async(_request,res)=>{await hold(first,res);return{role:'assistant',content:'Stopped'};};
      const task=(await api('POST','/tasks',{prompt:'INITIAL_IMAGE_RESUME',fileIds:[png.id,doc.id]})).data;
      await wait(()=>requests.length>offset);
      await api('POST',`/tasks/${task.id}/cancel`,{});await finished(task.id);first.resolve();await agent.releaseSession(task.id);
      const path=join(storage.workspace(directory,owner.data.id,task.workspace_id),'input',`${doc.id.slice(0,8)}-${doc.name}`);
      await writeFile(path,'KEEP_LOCAL_EDITS');respond=async()=>({role:'assistant',content:'Resumed'});
      const before=requests.length;await api('POST',`/tasks/${task.id}/resume`,{idempotencyKey:randomUUID()});
      assert.equal((await finished(task.id)).status,'completed');
      assert.equal(images(requests[before]).length,1,'resume must not append a second copy of the initial image');
      assert.equal(await readFile(path,'utf8'),'KEEP_LOCAL_EDITS');
      const continuation=requests[before].messages.find(message=>message.role==='user'&&JSON.stringify(message.content).includes('继续完成尚未完成的工作。'));
      assert.ok(continuation);assert.doesNotMatch(JSON.stringify(continuation),/INITIAL_IMAGE_RESUME|image_url|已保存步骤/);
    });
    await t.test('unconsumed images recover after stop and native runtime disposal without duplicate delivery', async () => {
      const first = gate(), offset = requests.length;
      respond = async (_request, res) => { await hold(first, res); return { role: 'assistant', content: '停止前的回复' }; };
      const task = (await api('POST', '/tasks', { prompt: 'RECOVERY_BASE' })).data;
      await wait(() => requests.length > offset);
      const key = randomUUID(); await attach(task.id, key, 'RECOVER_IMAGE', 'followUp', [png.id]);
      await api('POST', `/tasks/${task.id}/cancel`, {}); await finished(task.id); first.resolve();
      await agent.releaseSession(task.id);
      const before = requests.length; respond = async () => ({ role: 'assistant', content: '恢复完成' });
      await api('POST', `/tasks/${task.id}/resume`, { idempotencyKey: randomUUID() });
      const done = await finished(task.id); assert.equal(done.status, 'completed', done.error);
      const final = requests.at(-1); assert.ok(requests.length > before); assert.equal(images(final).length, 1);
      assert.equal(final.messages.filter(message => message.role === 'user' && (typeof message.content==='string'?message.content:message.content.filter(part=>part.type==='text').map(part=>part.text).join('')).startsWith('RECOVER_IMAGE')).length, 1);
      assert.equal(done.events.filter(event => event.type === 'input_delivered' && event.data.key === key).length, 1);
      const path = join(storage.workspace(directory,owner.data.id,task.workspace_id), 'input', `${png.id.slice(0, 8)}-${png.name}`);
      await writeFile(path, 'KEEP_WORKSPACE_EDIT'); await agent.releaseSession(task.id);
      await api('POST', `/tasks/${task.id}/messages`, { prompt: 'Keep the existing workspace changes' });
      assert.equal((await finished(task.id)).status, 'completed');
      assert.equal(await readFile(path, 'utf8'), 'KEEP_WORKSPACE_EDIT', 'restored input receipts prevent overwriting already-staged files');
    });
    await t.test('attachment access checks reject other owners; failed preparation remains visibly pending and withdrawable', async () => {
      const other = await api('POST', '/auth/register', { email: 'attachments-other@test.example', password: randomUUID(), name: 'Other' });
      const privateFile = await files.put(other.data.id, 'private.txt', Buffer.from('PRIVATE'));
      const invalid = await files.put(owner.data.id, 'invalid.png', Buffer.from('not an image'));
      const first = gate(), offset = requests.length;
      respond = async (_request, res) => { await hold(first, res); return { role: 'assistant', content: '完成' }; };
      const task = (await api('POST', '/tasks', { prompt: 'BAD_ATTACHMENT_BASE' })).data; await wait(() => requests.length > offset);
      await api('POST', `/tasks/${task.id}/steer`, { prompt: 'PRIVATE', mode: 'steer', idempotencyKey: randomUUID(), fileIds: [privateFile.id] }, 404);
      const key = randomUUID(); await attach(task.id, key, 'INVALID_IMAGE', 'steer', [invalid.id]);
      const list = (await api('GET', `/tasks/${task.id}/inputs`)).data.items;
      assert.equal(list.length, 1); assert.equal(list[0].status, 'pending'); assert.match(list[0].error, /附件准备失败/);
      const healthyKey = randomUUID(); await attach(task.id, healthyKey, 'HEALTHY_LATER', 'followUp', []);
      await api('PATCH', `/tasks/${task.id}/inputs/${healthyKey}`, { version: 1, prompt: 'HEALTHY_EDIT_COMMITTED', mode: 'followUp' });
      assert.equal((await api('GET', `/tasks/${task.id}/inputs`)).data.items.find(item => item.key === healthyKey).version, 2);
      await api('DELETE', `/tasks/${task.id}/inputs/${key}`, { version: 1 });
      first.resolve(); const done = await finished(task.id); assert.equal(done.status, 'completed', done.error);
      assert.ok(!requests.slice(offset).some(request => text(request).includes('INVALID_IMAGE')));
    });
  } finally {
    gates.forEach(gate => gate.resolve()); await app.close(); remote.closeAllConnections(); await new Promise(done => remote.close(done)); await cleanup(directory);
  }
});

test('cloud attachment context contains complete delegation IDs alongside readable paths', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-input-attachments-'));
  try {
    await mkdir(join(directory, 'input'));
    const path = join(directory, 'upload'); await writeFile(path, 'SOURCE_BODY');
    const file = { id: randomUUID(), name: '中文资料.txt', size: 11, path };
    const prepare = attachmentPreparer({ get: async () => file }, {}, { id: 'task', owner_id: 'owner' }, directory, false, true, new AbortController().signal);
    const result = await prepare([file.id]);
    const metadata = JSON.parse(result.text.split('\n').find(line => line.startsWith('{')));
    assert.equal(metadata.fileId, file.id);
    assert.equal(metadata.path, `input/${file.id.slice(0, 8)}-${file.name}`);
    assert.equal(await readFile(join(directory, metadata.path), 'utf8'), 'SOURCE_BODY');
    assert.equal(metadata.name, file.name); assert.equal(metadata.bytes, 11);
    assert.doesNotMatch(result.text, /SOURCE_BODY/);
  } finally { await cleanup(directory); }
});

test('attachment preparation uses the selected local workspace and propagates cancellation', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-input-attachments-'));
  try {
    await mkdir(join(directory, 'input'));
    const path = join(directory, 'upload'); await writeFile(path, 'LOCAL_TRANSFER');
    const file = { id: randomUUID(), name: 'notes.txt', path }, task = { id: 'task', owner_id: 'owner', workspace_id: 'space' };
    const calls = [], controller = new AbortController();
    const files = { get: async () => file, bytes: async () => Buffer.from('LOCAL_TRANSFER') };
    const devices = { call: async (owner, call, signal) => { calls.push({ owner, call, signal });return {absolutePath:join(directory,'input','notes.txt')}; } };
    const prepare = attachmentPreparer(files, devices, task, directory, true, true, controller.signal);
    const result = await prepare([file.id]);
    assert.match(result.text, /本机附加文件/); assert.equal(calls[0].call.tool, 'import_file'); assert.equal(calls[0].call.workspaceId, 'space'); assert.equal(calls[0].signal, controller.signal);
    file.device_id = 'device'; file.execution_workspace_id = 'elsewhere'; file.relative_path = 'notes.txt';
    await assert.rejects(prepare([file.id]), /其他本机工作空间/);
    file.execution_workspace_id = 'space';
    assert.match((await prepare([file.id])).text, /notes.txt/); assert.equal(calls.length, 1, 'local files need no re-import');
    await assert.rejects(attachmentPreparer(files, devices, task, directory, false, true, controller.signal)([file.id]), /尚未上传/);
    controller.abort(); await assert.rejects(prepare([file.id]), /abort/i); assert.equal(calls.length, 1);
  } finally { await cleanup(directory); }
});
