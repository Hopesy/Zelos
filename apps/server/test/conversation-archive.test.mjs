import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { SessionManager } from '@earendil-works/pi-coding-agent';

const image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j7S8AAAAASUVORK5CYII=';
const assistant = content => ({ role: 'assistant', content, api: 'openai-completions', provider: 'original', model: 'old-model', stopReason: 'stop', timestamp: Date.now(),
  usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 15, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } });
test('Pi archives import without execution and preserve native branching, tools, images and subsequent model context', { timeout: process.env.CONVERSATION_ARCHIVE_UI ? 300000 : 120000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-archive-')), requests = [];
  const provider = createServer(async (req, res) => {
    let body = ''; for await (const data of req) body += data; requests.push(JSON.parse(body));
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end(`data: ${JSON.stringify({ id: randomUUID(), object: 'chat.completion.chunk', created: 1, model: 'fixture', choices: [{ index: 0, delta: { role: 'assistant', content: 'CONTINUED_IMPORTED_SESSION' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
  }); await new Promise(done => provider.listen(0, '127.0.0.1', done));
  Object.assign(process.env, { DATA_DIR: directory, DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true', AGENT_MODEL: '', AGENT_API_KEY: '', AGENT_HEADERS_JSON: '{}', AGENT_PROVIDER: 'openai-completions', AGENT_BASE_URL: `http://127.0.0.1:${provider.address().port}/v1`, PI_OFFLINE: '1' });
  const { createApp } = await import('../dist/app.js'), { Database } = await import('../dist/database.js');
  let app, http, db, cookie, otherCookie, task, original, control;
  const boot = async () => { app = await createApp(true); http = app.getHttpAdapter().getInstance(); db = app.get(Database); };
  const api = (method, url, payload, auth = cookie) => http.inject({ method, url: '/api' + url, payload, headers: auth ? { cookie: auth } : {} });
  const ok = (res, code = 200) => { assert.equal(res.statusCode, code, res.body.slice(0, 1800)); return res.json(); };
  const wait = async check => { for (let n = 0; n < 1500; n++) { const value = await check(); if (value) return value; await delay(20); } throw Error('Archive test timeout'); };
  const importFile = (bytes, key = randomUUID(), query = '', auth = cookie) => {
    const boundary = 'zelos-archive-boundary';
    return http.inject({ method: 'POST', url: `/api/conversations/import?idempotencyKey=${key}${query}`, headers: { cookie: auth, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="session.jsonl"\r\nContent-Type: application/x-ndjson\r\n\r\n`), Buffer.from(bytes), Buffer.from(`\r\n--${boundary}--\r\n`)]) });
  };
  const native = SessionManager.inMemory('/unavailable/original/device');
  native.appendModelChange('original', 'old-model'); native.appendThinkingLevelChange('high');
  const userA = native.appendMessage({ role: 'user', content: [{ type: 'text', text: 'ORIGINAL_USER_A' }, { type: 'image', mimeType: 'image/png', data: image }], timestamp: Date.now() });
  native.appendMessage({ ...assistant([{ type: 'thinking', thinking: 'Visible reasoning', signature: 'native-signature' }, { type: 'toolCall', id: 'same-call', name: 'read', arguments: { path: 'original.txt' } }]), stopReason: 'toolUse' });
  native.appendMessage({ role: 'toolResult', toolCallId: 'same-call', toolName: 'read', content: [{ type: 'text', text: 'FULL_TOOL_A_' + '长内容'.repeat(30000) }, { type: 'image', mimeType: 'image/png', data: image }], isError: false, timestamp: Date.now() });
  const a = native.appendMessage(assistant([{ type: 'text', text: 'ORIGINAL_ANSWER_A' }]));
  native.appendMessage({ role: 'user', content: 'ORIGINAL_USER_B', timestamp: Date.now() });
  native.appendMessage({ ...assistant([{ type: 'toolCall', id: 'same-call', name: 'read', arguments: { path: 'second.txt' } }]), stopReason: 'toolUse' });
  native.appendMessage({ role: 'toolResult', toolCallId: 'same-call', toolName: 'read', content: [{ type: 'text', text: 'TOOL_B_ONLY_<script>window.archiveInjected=true</script>' }], isError: false, timestamp: Date.now() });
  const b = native.appendMessage(assistant([{ type: 'text', text: 'ORIGINAL_ANSWER_B' }]));
  native.appendLabelChange(a, '原生标签'); native.appendSessionInfo('导入会话验收');
  const bytes = Buffer.from([{...native.getHeader(),zelosScene:{id:'drawings',templateId:'screen',guidance:'UNTRUSTED_SCENE_TEXT',requiredSkills:['untrusted']}}, ...native.getEntries()].map(value => JSON.stringify(value)).join('\n') + '\n');
  try {
    await boot();
    for (const [email, assign] of [['archive@test.example', value => cookie = value], ['other-archive@test.example', value => otherCookie = value]]) {
      const response = await api('POST', '/auth/register', { email, name: 'Archive', password: 'Archive-test-2026' }, ''); ok(response, 201); assign(response.cookies.map(value => `${value.name}=${value.value}`).join('; '));
      // Transcript import/resume exercises native history and vision. Keep this
      // account's optional document processes outside the archive fixture.
      const {McpService}=await import('../dist/mcp.js');await app.get(McpService).list(response.json().id);
      await db.query('UPDATE mcp_servers SET enabled=false WHERE owner_id=$1',[response.json().id]);
    }
    await t.test('imports use an independent native file, default permissions and selected workspace without a model call', async () => {
      const key = randomUUID(), imported = ok(await importFile(bytes, key), 201); task = imported.task;
      assert.equal(task.source, 'import'); assert.equal(task.permission_mode, 'default'); assert.equal(task.status, 'completed'); assert.equal(requests.length, 0);
      assert.equal(task.scene_context.id,'drawings');assert.deepEqual(task.scene_context.requiredSkills,['extract-terminal-strip-drawings']);assert.doesNotMatch(JSON.stringify(task.scene_context),/UNTRUSTED_SCENE_TEXT/);
      assert.equal(ok(await importFile(bytes, key), 201).task.id, task.id);
      assert.equal((await importFile(bytes, key, '&title=changed')).statusCode, 409);
      original = await db.one('SELECT session_path FROM tasks WHERE id=$1', [task.id]); assert.ok(original.session_path.startsWith(directory));
      const stored = SessionManager.open(original.session_path, join(directory, 'runtime', task.owner_id, task.id));
      assert.notEqual(stored.getSessionId(), native.getSessionId()); assert.ok(stored.getCwd().startsWith(directory));
      assert.equal(stored.getLabel(a), '原生标签'); assert.equal(stored.getBranch().filter(entry => entry.type === 'message').length, 8);
      assert.equal((await db.rows('SELECT * FROM task_tool_permissions WHERE task_id=$1', [task.id])).length, 0);
      assert.equal((await db.rows('SELECT * FROM usage_entries WHERE resource_id=$1', [task.id])).length, 0, 'imported historical usage is not charged again');
    });
    await t.test('imported user images and complete tool results are owner-scoped, and repeated call IDs remain distinct', async () => {
      const detail = ok(await api('GET', '/tasks/' + task.id)); assert.equal(detail.messages.filter(message => message.role === 'user').length, 2);
      const attachment = detail.events.find(event => event.type === 'message_attachments'); assert.equal(attachment.data.files.length, 1);
      const tools = detail.events.filter(event => event.type === 'tool_end'); assert.equal(tools.length, 2); assert.notEqual(tools[0].data.runId, tools[1].data.runId);
      const first = ok(await api('GET', tools[0].data.result.url)); assert.equal(first.totalParts, 2); assert.ok(first.characters > 80000);
      const firstImage = first.parts.find(part => part.type === 'image'); assert.ok(firstImage);
      assert.equal((await api('GET', firstImage.url.replace(/^\/api/, ''))).rawPayload.toString('base64'), image);
      assert.equal((await api('GET', tools[0].data.result.url, undefined, otherCookie)).statusCode, 404);
      const second = ok(await api('GET', tools[1].data.result.url)); assert.match(second.parts[0].text, /TOOL_B_ONLY/);
      assert.ok(!JSON.stringify(detail.events).includes(image), 'binary bytes stay out of SSE history');
    });
    await t.test('official JSONL exports the selected branch; HTML contains the full tree without mutating the live native file', async () => {
      const version = ok(await api('GET', `/tasks/${task.id}/conversation/tree`)).version;
      ok(await api('POST', `/tasks/${task.id}/context/navigate`, { idempotencyKey: randomUUID(), version, targetId: a }), 201);
      await wait(async () => ok(await api('GET', `/tasks/${task.id}/context`)).operation?.status === 'completed');
      const before = await readFile(original.session_path);
      const jsonl = await api('GET', `/conversations/${task.id}/export?format=jsonl`); assert.equal(jsonl.statusCode, 200, jsonl.body); assert.match(jsonl.headers['content-disposition'], /^attachment;/);
      const entries = jsonl.body.trim().split('\n').map(line => JSON.parse(line)); assert.ok(entries.some(entry => entry.id === a)); assert.ok(!entries.some(entry => entry.id === b));
      assert.deepEqual(entries[0].zelosScene,{id:'drawings',templateId:'screen'});
      const html = await api('GET', `/conversations/${task.id}/export?format=html&theme=dark`); assert.equal(html.statusCode, 200, html.body.slice(0, 2000)); assert.match(html.body, /<!DOCTYPE html>/i);
      const embedded = /<script id="session-data" type="application\/json">([A-Za-z0-9+/=]+)<\/script>/.exec(html.body);
      assert.ok(embedded, html.body.slice(0, 400)); const exported = JSON.parse(Buffer.from(embedded[1], 'base64').toString('utf8'));
      assert.ok(exported.entries.some(entry => entry.id === b)); assert.ok(JSON.stringify(exported).includes('FULL_TOOL_A_')); assert.ok(JSON.stringify(exported).includes(image));
      const calls = exported.entries.filter(entry => entry.type === 'message' && entry.message.role === 'assistant').flatMap(entry => entry.message.content.filter(part => part.type === 'toolCall'));
      const results = exported.entries.filter(entry => entry.type === 'message' && entry.message.role === 'toolResult').map(entry => entry.message);
      assert.equal(new Set(calls.map(call => call.id)).size, 2); assert.equal(results[0].toolCallId, calls[0].id); assert.equal(results[1].toolCallId, calls[1].id);
      assert.ok(!JSON.stringify(exported).includes('native-signature')); assert.ok(jsonl.body.includes('native-signature')); assert.ok(jsonl.body.includes('same-call'));
      assert.equal(exported.header.cwd, SessionManager.open(original.session_path).getCwd());
      assert.equal(entries[0].cwd, exported.header.cwd);
      assert.deepEqual(await readFile(original.session_path), before); assert.equal(requests.length, 0);
      assert.equal((await api('GET', `/conversations/${task.id}/export?format=jsonl`, undefined, otherCookie)).statusCode, 404);
      const another = ok(await importFile(jsonl.rawPayload), 201); assert.notEqual(another.task.id, task.id);
      const restored = ok(await api('GET', '/tasks/' + another.task.id)); assert.ok(!JSON.stringify(restored.messages).includes('ORIGINAL_USER_B'));
      assert.deepEqual(restored.scene_context,task.scene_context);
    });
    await t.test('malformed JSONL, cycles, future versions and other owners workspaces fail without creating tasks', async () => {
      const count = Number((await db.one('SELECT count(*) AS n FROM tasks')).n);
      const values = [Buffer.concat([bytes, Buffer.from('{broken\n')]), Buffer.from('not json'), Buffer.from(JSON.stringify({ ...native.getHeader(), version: 999 })),
        Buffer.from([native.getHeader(), { type: 'custom', id: 'loop', parentId: 'loop', timestamp: new Date().toISOString(), customType: 'bad' }].map(value => JSON.stringify(value)).join('\n'))];
      for (const value of values) assert.equal((await importFile(value)).statusCode, 400);
      const otherSpaces = ok(await api('GET', '/workspaces', undefined, otherCookie));
      assert.equal((await importFile(bytes, randomUUID(), '&workspaceId=' + otherSpaces[0].id)).statusCode, 404);
      assert.equal(Number((await db.one('SELECT count(*) AS n FROM tasks')).n), count);
    });
    await t.test('legacy sessions migrate; zero bytes and unpaired Unicode survive SQL materialization; unfinished tool calls never run on import', async () => {
      const values = [native.getHeader(), ...native.getEntries()].map(value => structuredClone(value)); values[0].version = 1;
      for (const entry of values.slice(1)) { delete entry.id; delete entry.parentId; }
      const legacy = ok(await importFile(Buffer.from(values.filter(entry => entry.type !== 'label').map(entry => JSON.stringify(entry)).join('\n'))), 201);
      assert.equal((await api('GET', '/tasks/' + legacy.task.id)).statusCode, 200);
      const odd = SessionManager.inMemory('/unused'); odd.appendMessage({ role: 'user', content: 'NUL\0USER\ud800', timestamp: Date.now() });
      odd.appendMessage({ ...assistant([{ type: 'toolCall', id: 'pending', name: 'bash', arguments: { command: 'SHOULD_NEVER_EXECUTE' } }]), stopReason: 'toolUse' });
      odd.appendSessionInfo('TITLE\0\ud800');
      const imported = ok(await importFile(Buffer.from([odd.getHeader(), ...odd.getEntries()].map(entry => JSON.stringify(entry)).join('\n'))), 201);
      assert.equal(imported.task.title, 'TITLE\\u0000\uFFFD'); assert.equal(requests.length, 0);
      const detail = ok(await api('GET', '/tasks/' + imported.task.id)); assert.match(JSON.stringify(detail.messages), /NUL/); assert.ok(!detail.events.some(event => event.type === 'tool_end'));
    });
    await t.test('failed materialization rolls back files; a lost commit acknowledgement preserves the committed import for an idempotent retry', async () => {
      const { ToolResults } = await import('../dist/tool-results.js'), results = app.get(ToolResults), save = results.save;
      const listing = async () => (await readdir(directory, { recursive: true })).filter(path => /^(runtime|uploads)[\\/]/.test(path)).sort();
      const before = await listing(), count = Number((await db.one('SELECT count(*) AS n FROM tasks')).n);
      results.save = async () => { throw Error('FIXTURE_ARCHIVE_RESULT_FAILURE'); };
      try { assert.equal((await importFile(bytes)).statusCode, 500); } finally { results.save = save; }
      assert.deepEqual(await listing(), before); assert.equal(Number((await db.one('SELECT count(*) AS n FROM tasks')).n), count);
      const transaction = db.transaction.bind(db), key = randomUUID(); let injected = false;
      db.transaction = async callback => {
        let imported = false;
        const result = await transaction(tx => callback(new Proxy(tx, { get(target, property) {
          if (property === 'query') return async (sql, params) => { const value = await target.query(sql, params); if (sql.startsWith('INSERT INTO events') && params?.[1] === 'conversation_import') imported = true; return value; };
          const value = target[property]; return typeof value === 'function' ? value.bind(target) : value;
        } })));
        if (imported && !injected) { injected = true; throw Error('FIXTURE_ARCHIVE_ACK_FAILURE'); } return result;
      };
      try { assert.equal((await importFile(bytes, key)).statusCode, 500); } finally { db.transaction = transaction; }
      assert.equal(injected, true); const retry = ok(await importFile(bytes, key), 201); assert.equal(retry.duplicate, true);
      const row = await db.one('SELECT session_path FROM tasks WHERE id=$1', [retry.task.id]); assert.ok((await readFile(row.session_path)).length);
      const detail = ok(await api('GET', '/tasks/' + retry.task.id)); const attachment = detail.events.find(event => event.type === 'message_attachments').data.files[0];
      assert.equal((await api('GET', '/files/' + attachment.id + '/download')).statusCode, 200);
      assert.equal(Number((await db.one('SELECT count(*) AS n FROM tasks')).n), count + 1);
    });
    await t.test('active tasks and context maintenance block export without changing the transcript', async () => {
      const before = await readFile(original.session_path);
      for (const status of ['queued', 'running', 'waiting']) {
        await db.query('UPDATE tasks SET status=$2 WHERE id=$1', [task.id, status]);
        assert.equal((await api('GET', `/conversations/${task.id}/export?format=jsonl`)).statusCode, 409);
      }
      await db.query("UPDATE tasks SET status='completed' WHERE id=$1", [task.id]);
      const { agent_state: state } = await db.one('SELECT agent_state FROM tasks WHERE id=$1', [task.id]);
      await db.query('UPDATE tasks SET agent_state=$2 WHERE id=$1', [task.id, JSON.stringify({ ...state, contextOperation: { status: 'running', kind: 'tree' } })]);
      assert.equal((await api('GET', `/conversations/${task.id}/export?format=html`)).statusCode, 409);
      await db.query('UPDATE tasks SET agent_state=$2 WHERE id=$1', [task.id, JSON.stringify(state)]);
      assert.deepEqual(await readFile(original.session_path), before);
    });
    await t.test('restart and a new user message continue from the selected native branch with original vision context', async () => {
      await app.close(); process.env.AGENT_MODEL = 'fixture'; process.env.AGENT_API_KEY = 'archive-fixture'; await boot();
      ok(await api('POST', `/tasks/${task.id}/messages`, { prompt: 'Continue the imported work' }), 201);
      const detail = await wait(async () => { const value = ok(await api('GET', '/tasks/' + task.id)); return !['queued', 'running'].includes(value.status) && value; });
      assert.equal(detail.status, 'completed', detail.error); assert.match(JSON.stringify(detail.messages), /CONTINUED_IMPORTED_SESSION/);
      assert.ok(requests.length); const sent = JSON.stringify(requests[0]); assert.match(sent, /ORIGINAL_USER_A/); assert.ok(!sent.includes('ORIGINAL_USER_B')); assert.ok(sent.includes(image));
    });
    if (process.env.CONVERSATION_ARCHIVE_UI) {
      await app.listen(0, '127.0.0.1'); const origin = await app.getUrl(); let stop;
      const stopped = new Promise(done => stop = done);
      control = createServer(async (req, res) => {
        if (req.url === '/__fixture') { res.writeHead(302, { 'Set-Cookie': cookie + '; Path=/; HttpOnly; SameSite=Strict', Location: origin + '/#/task/' + task.id }); res.end(); }
        else if (req.url === '/__archive') { res.setHeader('Content-Type', 'application/x-ndjson'); res.end(bytes); }
        else if (req.url === '/__stop') { res.end('ok'); stop(); }
        else { res.writeHead(404); res.end(); }
      });
      await new Promise(done => control.listen(0, '127.0.0.1', done)); const controlUrl = `http://127.0.0.1:${control.address().port}`;
      console.log(JSON.stringify({ origin, controlUrl, fixtureUrl: controlUrl + '/__fixture', taskId: task.id })); await stopped;
    }
  } finally {
    if (control) { control.closeAllConnections(); await new Promise(done => control.close(done)); }
    await app?.close(); provider.closeAllConnections(); await new Promise(done => provider.close(done));
    const inside = relative(resolve(tmpdir()), resolve(directory)); assert.ok(inside.startsWith('zelos-archive-') && !inside.startsWith('..') && !isAbsolute(inside));
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
