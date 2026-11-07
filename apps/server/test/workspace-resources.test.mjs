import storage from '../storage-layout.cjs';
import test from 'node:test';
import { answerTitleRequest } from './helpers/model-title-fixture.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { readWorkspaceResources, compileWorkspaceResources, workspacePromptExtension } from '../dist/workspace-resources.js';
import { workspacePath } from '../dist/workspace.js';
import { LocalExecutor } from '../dist/executor/local.js';

async function fixture(t) {
  const base = await mkdtemp(join(tmpdir(), 'zelos-resources-')), root = join(base, 'authorized'); await mkdir(root);
  const context = { base, root, read: () => readWorkspaceResources(path => workspacePath(root, path)), close: async () => {} };
  t.after(async () => { await context.close(); const rel = relative(resolve(tmpdir()), resolve(base)); if (rel.startsWith('zelos-resources-') && !isAbsolute(rel) && !rel.startsWith('..')) await rm(base, { recursive: true, force: true }); });
  return context;
}
test('workspace resource snapshots follow Pi precedence without reading parent or home files', async t => {
  const f = await fixture(t);
  await writeFile(join(f.base, 'AGENTS.md'), 'PARENT_NOT_AUTHORIZED');
  await writeFile(join(f.root, 'AGENTS.override.md'), '\ufeffOverride instruction');
  await writeFile(join(f.root, 'AGENTS.md'), 'Lesser priority');
  await writeFile(join(f.root, 'CLAUDE.md'), 'Other instruction');
  const value = compileWorkspaceResources(await f.read(), 'cloud');
  assert.deepEqual(value.agentsFiles, [{ path: 'AGENTS.override.md', content: 'Override instruction' }]);
  assert.ok(!JSON.stringify(value).includes('PARENT_NOT_AUTHORIZED'));
  const again = compileWorkspaceResources(await f.read(), 'cloud'); assert.equal(value.metadata.version, again.metadata.version);
  await writeFile(join(f.root, 'AGENTS.override.md'), 'Revised instruction');
  assert.notEqual(compileWorkspaceResources(await f.read(), 'cloud').metadata.version, value.metadata.version);
  assert.equal(value.agentsFiles[0].content, 'Override instruction');
});
test('an explicit Zelos home loads user rules before workspace rules and keeps the run snapshot immutable', async t => {
  const f = await fixture(t), home = join(f.base, 'user-home'); await mkdir(home);
  await writeFile(join(home, 'AGENTS.md'), 'User rule'); await writeFile(join(f.root, 'AGENTS.md'), 'Workspace rule');
  const snapshot = await readWorkspaceResources(path => workspacePath(f.root, path), undefined, home, undefined, join(f.base, '.agents'));
  const compiled = compileWorkspaceResources(snapshot, 'desktop');
  assert.deepEqual(compiled.agentsFiles.map(file => file.content), ['User rule', 'Workspace rule']);
  await writeFile(join(home, 'AGENTS.md'), 'Updated user rule');
  assert.equal(compiled.agentsFiles[0].content, 'User rule');
});
test('invalid, oversized and linked resources produce diagnostics and never read linked contents', async t => {
  const f = await fixture(t);
  await writeFile(join(f.root, 'AGENTS.override.md'), Buffer.from([0xff, 0xfe, 0x00]));
  await writeFile(join(f.root, 'AGENTS.md'), 'x'.repeat(32769));
  await writeFile(join(f.root, 'CLAUDE.md'), 'Valid fallback');
  const outside = join(f.base, 'templates'); await mkdir(outside); await writeFile(join(outside, 'secret.md'), 'OUTSIDE_SECRET');
  await mkdir(join(f.root, '.pi')); await symlink(outside, join(f.root, '.pi', 'prompts'), process.platform === 'win32' ? 'junction' : 'dir');
  const value = await f.read(); assert.equal(value.instructions[0].path, 'CLAUDE.md'); assert.ok(value.diagnostics.length >= 3); assert.equal(value.templates.length, 0);
  assert.ok(!JSON.stringify(value).includes('OUTSIDE_SECRET'));
  const oversized = { ...value, instructions: [{ path:'AGENTS.md', content:'中'.repeat(16000), hash:createHash('sha256').update('中'.repeat(16000)).digest('hex') }] };
  assert.throws(() => compileWorkspaceResources(oversized, 'desktop'), /大小无效/);
  value.instructions[0].content = 'tampered'; assert.throws(() => compileWorkspaceResources(value, 'desktop'), /校验失败/);
});
test('native templates preserve quoting, slices and nonrecursive arguments for queued prompts', async t => {
  const f = await fixture(t); await mkdir(join(f.root, '.pi', 'prompts'), { recursive: true });
  await writeFile(join(f.root, '.pi', 'prompts', 'review.md'), '---\ndescription: Review a change\nargument-hint: "<file> [focus]"\n---\nFile=$1; rest=${@:2}; all=$ARGUMENTS; default=${4:-safe}');
  await writeFile(join(f.root, '.pi', 'prompts', 'compact.md'), 'Must not shadow host commands');
  const { prompts, metadata } = compileWorkspaceResources(await f.read(), 'cloud'); assert.equal(prompts.length, 1); assert.equal(metadata.prompts[0].argumentHint, '<file> [focus]'); assert.equal(metadata.diagnostics.length, 1);
  const hook = workspacePromptExtension(prompts).handlers.get('input')[0], key = randomUUID();
  const value = await hook({ text: `[补充指令 ${key}]\n/review "two words" '$1' tail`, images: [] });
  assert.equal(value.text, `[补充指令 ${key}]\nFile=two words; rest=$1 tail; all=two words $1 tail; default=safe`);
  assert.equal(await hook({ text: '/review initial' }), undefined);
  const local = await workspacePromptExtension(prompts, true).handlers.get('input')[0]({ text: '/review initial' });
  assert.match(local.text, /File=initial/);
});
test('desktop execution loads only the granted root and responds to cancellation and revocation', async t => {
  const f = await fixture(t), workspaceId = randomUUID();
  await writeFile(join(f.root, 'AGENTS.md'), 'DESKTOP_CONTEXT'); await writeFile(join(f.base, 'AGENTS.md'), 'HOST_CONTEXT');
  const executor = new LocalExecutor(join(f.base, 'state'), [{ id: workspaceId, name: 'resource fixture', root: f.root }], async () => { throw Error('Read-only resources must not request shell approval'); });
  f.close = () => executor.close();
  const call = () => ({ version: 1, id: randomUUID(), taskId: randomUUID(), workspaceId, runId: randomUUID(), tool: 'workspace_resources', args: {}, deadline: Date.now() + 15000 });
  const result = await executor.execute(call()); assert.equal(result.status, 'completed'); assert.equal(result.result.instructions[0].content, 'DESKTOP_CONTEXT'); assert.ok(!JSON.stringify(result).includes('HOST_CONTEXT'));
  executor.revokeGrant(workspaceId); assert.match((await executor.execute(call())).error.message, /授权/);
  await assert.rejects(readWorkspaceResources(path => workspacePath(f.root, path), AbortSignal.abort()), /abort/i);
});
test('Pi receives native workspace context and templates; metadata remains isolated and refresh applies on the next run', { timeout: 60000 }, async t => {
  const f = await fixture(t); let requests = [], release, reached;
  const arrived = new Promise(done => reached = done), gate = new Promise(done => release = done);
  const model = createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    const payload = JSON.parse(raw); if (answerTitleRequest(payload, res)) return;
    requests.push(payload);
    if (requests.length === 1) { reached(); await gate; }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end(`data: ${JSON.stringify({ id: randomUUID(), object: 'chat.completion.chunk', created: 1, model: 'fixture', choices: [{ index: 0, delta: { role: 'assistant', content: '已根据规范完成文字答复' }, finish_reason: 'stop' }], usage: { prompt_tokens: 60, completion_tokens: 10, total_tokens: 70 } })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise(done => model.listen(0, '127.0.0.1', done));
  Object.assign(process.env, { DATA_DIR: join(f.base, 'data'), DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true', AGENT_MODEL: 'fixture', AGENT_API_KEY: 'resource-fixture-only', AGENT_BASE_URL: `http://127.0.0.1:${model.address().port}/v1`, AGENT_HEADERS_JSON: '{}', PI_OFFLINE: '1' });
  const { createApp } = await import('../dist/app.js'), { Database } = await import('../dist/database.js');
  const app = await createApp(true), server = app.getHttpAdapter().getInstance(), db = app.get(Database);
  f.close = async () => { release(); await app.close(); model.closeAllConnections(); await new Promise(done => model.close(done)); };
  const api = async (method, path, body, cookie) => { const r = await server.inject({ method, url: '/api' + path, payload: body, headers: cookie ? { cookie } : {} }); return { status: r.statusCode, data: r.json(), cookie: r.cookies.map(c => `${c.name}=${c.value}`).join('; ') }; };
  const owner = await api('POST', '/auth/register', { email: 'resources@test.example', name: 'Resources', password: randomUUID() });
  const other = await api('POST', '/auth/register', { email: 'other-resources@test.example', name: 'Other', password: randomUUID() });
  const space = await api('POST', '/workspaces', { name: 'Resource workspace' }, owner.cookie); assert.equal(space.status, 201);
  const root = storage.workspace(process.env.DATA_DIR,owner.data.id,space.data.id); await mkdir(join(root, '.pi', 'prompts'), { recursive: true });
  await writeFile(join(root, 'AGENTS.md'), 'RULE_VERSION_ONE');
  await writeFile(join(root, '.pi', 'prompts', 'review.md'), '---\ndescription: Inspect a file\n---\nInspect $1 and ${2:-check defaults}.');
  const meta = await api('GET', `/workspaces/${space.data.id}/resources`, undefined, owner.cookie); assert.equal(meta.status, 200); assert.equal(meta.data.prompts[0].name, 'review'); assert.ok(!JSON.stringify(meta.data).includes('RULE_VERSION_ONE'));
  assert.equal((await api('GET', `/workspaces/${space.data.id}/resources`, undefined, other.cookie)).status, 404);
  const created = await api('POST', '/tasks', { prompt: '/review "two words"', workspaceId: space.data.id }, owner.cookie); assert.equal(created.status, 201);
  await arrived;
  await writeFile(join(root, 'AGENTS.md'), 'RULE_VERSION_TWO');
  const used = await api('GET', `/tasks/${created.data.id}/resources`, undefined, owner.cookie), next = await api('GET', `/tasks/${created.data.id}/resources/preview`, undefined, owner.cookie);
  assert.notEqual(used.data.version, next.data.version); assert.equal(used.data.version, meta.data.version);
  assert.equal((await api('GET', `/tasks/${created.data.id}/resources/preview`, undefined, other.cookie)).status, 404);
  release();
  const wait = async id => { for (let n = 0; n < 900; n++) { const row = await db.one('SELECT status FROM tasks WHERE id=$1', [id]); if (!['queued', 'running'].includes(row.status)) return row.status; await delay(20); } throw Error('Task did not settle'); };
  assert.equal(await wait(created.data.id), 'completed');
  const detail = (await api('GET', `/tasks/${created.data.id}`, undefined, owner.cookie)).data;
  const finalFrame = detail.events.filter(event => event.type === 'message_frame' && event.data.final).at(-1).data;
  assert.ok(detail.messages.some(message => message.id === finalFrame.id && message.content === finalFrame.blocks.filter(block => block.type === 'text').map(block => block.text).join('')));
  assert.match(JSON.stringify(requests[0].messages), /RULE_VERSION_ONE/); assert.doesNotMatch(JSON.stringify(requests[0].messages), /RULE_VERSION_TWO/); assert.match(JSON.stringify(requests[0].messages), /Inspect two words and check defaults/);
  const follow = await api('POST', `/tasks/${created.data.id}/messages`, { prompt: '继续检查最新规范', fileIds: [] }, owner.cookie); assert.equal(follow.status, 201, JSON.stringify(follow));
  assert.equal(await wait(created.data.id), 'completed'); assert.match(JSON.stringify(requests.at(-1).messages), /RULE_VERSION_TWO/);
  const firstUser = detail.messages.find(message => message.role === 'user'), firstAssistant = detail.messages.find(message => message.role === 'assistant');
  assert.ok(detail.events.some(event => event.type === 'message_link' && event.data.messageId === firstUser.id));
  for (const [messageId, action, prompt] of [[firstUser.id, 'edit', '/review edited'], [firstAssistant.id, 'regenerate', undefined]]) {
    const before = requests.length;
    const replay = await api('POST', `/tasks/${created.data.id}/conversation/messages/${messageId}/replay`, { action, ...(prompt ? {prompt} : {}), idempotencyKey: randomUUID() }, owner.cookie);
    assert.equal(replay.status, 201, JSON.stringify(replay)); assert.equal(await wait(replay.data.id), 'completed');
    const replayRequest = requests[before];
    assert.match(JSON.stringify(replayRequest.messages), action === 'edit' ? /Inspect edited/ : /Inspect two words/);
    assert.doesNotMatch(JSON.stringify(replayRequest.messages), /继续检查最新规范/);
  }
});
