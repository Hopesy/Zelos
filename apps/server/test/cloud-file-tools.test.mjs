import test from 'node:test';
import { answerTitleRequest } from './helpers/model-title-fixture.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { createCanvas } from '@napi-rs/canvas';
import { CloudFileTools } from '../dist/cloud-file-tools.js';
import { LocalExecutor } from '../dist/executor/local.js';

async function cleanup(directory) { const inside = relative(resolve(tmpdir()), resolve(directory)); assert.ok(inside.startsWith('zelos-cloud-files-') && !inside.startsWith('..') && !isAbsolute(inside)); await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
const text = value => value.content.filter(part => part.type === 'text').map(part => part.text).join('\n');
async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-cloud-files-')), root = join(directory, 'workspace'); await mkdir(root);
  const closers = [];
  t.after(async () => { for (const close of closers) await close(); await cleanup(directory); });
  const service = new CloudFileTools(), taskId = randomUUID(), saved = [], events = [];
  const host = { root, taskId, runId: 'files', save: async (path, bytes) => { const file = { id: randomUUID(), path, bytes: Buffer.from(bytes) }; saved.push(file); return file; }, emit: async (type, data) => { events.push({ type, data }); } };
  const call = (name, args, signal, using = host) => service.create(using).find(tool => tool.name === name).execute(randomUUID(), args, signal, undefined, { cwd: root, model: { input: ['text', 'image'] } });
  return { directory, root, service, taskId, host, saved, events, call, closers };
}

test('cloud read, edit and ls match actual local Pi pagination, images, preparation and results', async t => {
  const f = await fixture(t), grant = { id: randomUUID(), root: f.root, name: 'Comparison' };
  const local = new LocalExecutor(join(f.directory, 'state'), [grant], async () => true); f.closers.push(() => local.close());
  const native = async (tool, args) => { const result = await local.execute({ version: 1, id: randomUUID(), taskId: f.taskId, runId: 'native', workspaceId: grant.id, tool, args, deadline: Date.now() + 20000 }); assert.equal(result.error, undefined, result.error?.message); return result.result; };
  await writeFile(join(f.root, 'large.txt'), Array.from({ length: 2505 }, (_, n) => `line-${n + 1} 中文🙂`).join('\n'));
  for (const args of [{ path: 'large.txt' }, { path: 'large.txt', offset: 2001, limit: 2 }]) {
    const cloud = await f.call('read', args), desktop = await native('read', args);
    assert.deepEqual(cloud, desktop); if (!args.offset) assert.match(text(cloud), /Use offset=2001/);
  }
  const image = createCanvas(20, 20).toBuffer('image/png'); await writeFile(join(f.root, 'picture.bin'), image);
  assert.deepEqual(await f.call('read', { path: 'picture.bin' }), await native('read', { path: 'picture.bin' }));
  assert.deepEqual(await f.call('ls', { limit: 2 }), await native('ls', { limit: 2 }));
  await writeFile(join(f.root, 'edit.txt'), '\uFEFFfirst\r\nsecond\r\nthird');
  await f.call('read', { path: 'edit.txt' });
  const edited = await f.call('edit', { path: 'edit.txt', edits: JSON.stringify([{ oldText: 'first', newText: 'changed' }, { oldText: 'third', newText: 'last' }]) });
  assert.ok(edited.details.diff); assert.ok(edited.details.patch);
  assert.equal(await readFile(join(f.root, 'edit.txt'), 'utf8'), '\uFEFFchanged\r\nsecond\r\nlast');
  assert.equal(f.saved.length, 1); assert.ok(f.events.some(e => e.type === 'file_change' && e.data.change.kind === 'modified'));
  const before = await readFile(join(f.root, 'edit.txt'));
  await assert.rejects(f.call('edit', { path: 'edit.txt', edits: [{ oldText: 'changed', newText: 'bad' }, { oldText: 'absent', newText: 'oops' }] }));
  assert.deepEqual(await readFile(join(f.root, 'edit.txt')), before); assert.equal(f.saved.length, 1);
});

test('cloud file access rejects stale versions, another task, input writes and directory escape', async t => {
  const f = await fixture(t); await writeFile(join(f.root, 'proof.txt'), 'initial');
  await assert.rejects(f.call('write', { path: 'proof.txt', content: 'bad' }), /尚未读取/);
  await f.call('read', { path: 'proof.txt' }); await writeFile(join(f.root, 'proof.txt'), 'user edit');
  await assert.rejects(f.call('edit', { path: 'proof.txt', oldText: 'user edit', newText: 'bad' }), /尚未读取|修改/);
  await f.call('read', { path: 'proof.txt' });
  await assert.rejects(f.call('write', { path: 'proof.txt', content: 'bad' }, undefined, { ...f.host, taskId: randomUUID() }), /尚未读取/);
  await f.call('write', { path: 'proof.txt', content: 'updated' }); assert.equal(await readFile(join(f.root, 'proof.txt'), 'utf8'), 'updated');
  f.service.release(f.taskId); await assert.rejects(f.call('write', { path: 'proof.txt', content: 'bad' }), /尚未读取/);
  await mkdir(join(f.directory, 'outside')); await writeFile(join(f.directory, 'outside/private.txt'), 'private');
  await symlink(join(f.directory, 'outside'), join(f.root, 'link'), process.platform === 'win32' ? 'junction' : 'dir');
  for (const path of ['../outside/private.txt', join(f.directory, 'outside/private.txt'), 'link/private.txt']) await assert.rejects(f.call('read', { path }));
  await assert.rejects(f.call('ls', { path: '../outside' }));
  for (const path of ['link/new.txt', 'input/new.txt', 'fake.docx']) await assert.rejects(f.call('write', { path, content: 'bad' }));
  await assert.rejects(f.call('read', { path: 'proof.txt', offset: 0 }));
  await assert.rejects(f.call('ls', { limit: 1.5 }));
  await assert.rejects(readFile(join(f.directory, 'outside/new.txt')));
  assert.equal(f.saved.length, 1);
});

test('cloud writes keep actual effects explicit when cancelled or artifact persistence fails', async t => {
  const f = await fixture(t), stop = new AbortController(); stop.abort();
  await assert.rejects(f.call('write', { path: 'never.txt', content: 'never' }, stop.signal));
  await assert.rejects(readFile(join(f.root, 'never.txt')));
  await assert.rejects(f.call('write', { path: 'written.txt', content: 'saved on disk' }, undefined, { ...f.host, save: async () => { throw Error('storage failure'); } }), error => error.code === 'EXECUTION_UNCERTAIN');
  assert.equal(await readFile(join(f.root, 'written.txt'), 'utf8'), 'saved on disk');
  const cancelling = new AbortController();
  await assert.rejects(f.call('write', { path: 'cancelled.txt', content: 'also saved' }, cancelling.signal, { ...f.host, emit: async () => { cancelling.abort(); } }), error => error.code === 'EXECUTION_UNCERTAIN');
  assert.equal(await readFile(join(f.root, 'cancelled.txt'), 'utf8'), 'also saved');
});

test('real Pi uses native cloud files, preserves versions across followups and blocks replay through the legacy write alias', { timeout: 90000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-cloud-files-'));
  Object.assign(process.env, { DATA_DIR: directory, DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true', AGENT_PROVIDER: 'openai-completions', AGENT_MODEL: 'fixture', AGENT_API_KEY: 'fixture', AGENT_HEADERS_JSON: '{}', AGENT_CONCURRENCY: '1', ENCRYPTION_KEY: Buffer.alloc(32, 9).toString('base64') });
  let step = 0, mode = 'normal'; const seen = [];
  const finish = ['finish_task', { outcome: 'completed', summary: '文件已核对', checks: [{ label: 'read', passed: true, evidence: '读取返回更新后的内容' }] }];
  const script = [
    ['write', { path: 'project/proof.txt', content: 'first\n中文🙂\nthird' }],
    ['read', { path: 'project/proof.txt', offset: 2, limit: 1 }],
    ['edit', { path: 'project/proof.txt', edits: [{ oldText: 'first', newText: 'changed' }, { oldText: 'third', newText: 'last' }] }],
    ['ls', { path: 'project' }], ['read', { path: 'project/proof.txt' }], finish, null,
    ['edit', { path: 'project/proof.txt', oldText: 'changed', newText: 'followup' }], finish, null,
  ];
  const remote = createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    const payload = JSON.parse(raw); if (answerTitleRequest(payload, res)) return;
    seen.push(payload);
    const [name, args] = mode === 'failure' ? ['write', { path: 'uncertain.txt', content: 'once only' }] : script[step] || [];
    step++;
    const delta = name ? { role: 'assistant', tool_calls: [{ index: 0, id: randomUUID(), type: 'function', function: { name, arguments: JSON.stringify(args) } }] } : { role: 'assistant', content: '原生文件操作已完成。' };
    res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.end(`data: ${JSON.stringify({ id: randomUUID(), object: 'chat.completion.chunk', created: 1, model: 'fixture', choices: [{ index: 0, delta, finish_reason: name ? 'tool_calls' : 'stop' }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise(done => remote.listen(0, '127.0.0.1', done)); process.env.AGENT_BASE_URL = `http://127.0.0.1:${remote.address().port}/v1`;
  const { createApp } = await import('../dist/app.js'), { AgentService } = await import('../dist/agent.js'), { AgentExecution } = await import('../dist/agent-execution.js'), { FilesService } = await import('../dist/files.js'), { Database } = await import('../dist/database.js');
  const { SandboxService } = await import('../dist/sandbox.js');
  let app;
  try {
    app = await createApp(true); const http = app.getHttpAdapter().getInstance(), db = app.get(Database); let cookie = '';
    // Native file operations do not need Docker. A changing host probe alters
    // the system prompt and correctly invalidates the warm session under test.
    app.get(SandboxService).status = async () => ({ available: false, image: 'file-test', reason: 'image-missing', message: 'File-only fixture', setupHint: 'Not used by this test' });
    const api = async (method, path, payload) => { const response = await http.inject({ method, url: '/api' + path, payload, headers: cookie ? { cookie } : {} }); assert.ok(response.statusCode < 300, response.body); if (response.cookies.length) cookie = response.cookies.map(c => c.name + '=' + c.value).join('; '); return response.json(); };
    const owner = await api('POST', '/auth/register', { email: 'cloud-files@test.example', password: randomUUID(), name: '文件验收' });
    const wait = async id => { for (let i = 0; i < 1000; i++) { const value = await api('GET', '/tasks/' + id); if (!['queued', 'running'].includes(value.status)) return value; await delay(30); } throw Error('task timeout'); };
    const task = await api('POST', '/tasks', { prompt: '使用原生工具创建、编辑并读取文件' }), done = await wait(task.id);
    assert.equal(done.status, 'completed', done.error); assert.equal(step, 7);
    for (const name of ['read', 'write', 'edit', 'ls']) assert.ok(seen[0].tools.some(tool => tool.function.name === name));
    assert.ok(done.events.some(e => e.type === 'tool_end' && e.data.name === 'edit' && !e.data.error));
    assert.equal(done.files.length, 2); assert.equal((await api('GET', `/files/${done.files.find(file => file.version === 2).id}/content`)).content, 'changed\n中文🙂\nlast');
    const pageResult = seen[2].messages.filter(message => message.role === 'tool').at(-1); assert.match(JSON.stringify(pageResult), /中文🙂/); assert.doesNotMatch(JSON.stringify(pageResult), /first/);
    const session = app.get(AgentService).runtimes.entries.get(task.id).session;
    await api('POST', `/tasks/${task.id}/messages`, { prompt: '继续修改同一个文件' }); const followed = await wait(task.id);
    assert.equal(followed.status, 'completed', followed.error); assert.equal(step, 10); assert.equal(app.get(AgentService).runtimes.entries.get(task.id).session, session);
    assert.equal((await api('GET', `/files/${followed.files.find(file => file.version === 3).id}/content`)).content, 'followup\n中文🙂\nlast');
    mode = 'failure'; step = 0; const files = app.get(FilesService), put = files.put; files.put = async () => { throw Error('fixture failed artifact persistence'); };
    let failed;
    try { const task = await api('POST', '/tasks', { prompt: '测试保存失败' }); failed = await wait(task.id); } finally { files.put = put; }
    assert.equal(failed.status, 'failed', failed.error); assert.equal(step, 1); assert.ok(failed.events.some(e => e.type === 'tool_receipt' && e.data.name === 'write' && e.data.status === 'started'));
    const execution = new AgentExecution(db, { ...failed, owner_id: owner.id, permission_mode: 'full' }, { autoCompact: true, retries: 0 }, async () => {}, () => {});
    let repeated = 0;
    await assert.rejects(execution.wrap({ name: 'write_file', execute: async () => { repeated++; } }).execute(randomUUID(), { path: 'uncertain.txt', content: 'once only' }), /未确认回执/);
    assert.equal(repeated, 0);
  } finally { if (app) await app.close(); remote.closeAllConnections(); await new Promise(done => remote.close(done)); await cleanup(directory); }
});
