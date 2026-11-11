import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { startModelCatalogFixture } from './model-catalog-fixture.mjs';

test('conversation reasoning stays isolated through followup, fork, resume and restart', { timeout: 120000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-conversation-thinking-'));
  // Exercise legacy SQL migrations/account records in their original database layout.
  await mkdir(join(directory,'state'));await writeFile(join(directory,'state','layout.json'),JSON.stringify({version:2,scope:'accounts'}));
  Object.assign(process.env, { DATA_DIR: directory, DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true',
    AGENT_MODEL: '', AGENT_API_KEY: '', AGENT_HEADERS_JSON: '{}', PI_OFFLINE: '1', WEB_DIST: resolve('../web/dist') });
  const mock = await startModelCatalogFixture();
  const { createApp } = await import('../dist/app.js'), { Database } = await import('../dist/database.js');
  let app = await createApp(true), http = app.getHttpAdapter().getInstance(), db = app.get(Database), cookie = '', control;
  const api = (method, path, payload, auth = cookie) => http.inject({ method, url: '/api' + path, payload, headers: auth ? { cookie: auth } : {} });
  const ok = (response, status = 200) => { assert.equal(response.statusCode, status, response.body); return response.json(); };
  const done = async id => { for (let n = 0; n < 1000; n++) {
    const task = ok(await api('GET', '/tasks/' + id));
    if (!['queued', 'running'].includes(task.status)) { assert.equal(task.status, 'completed', task.error); return task; }
    await delay(20);
  } throw Error('Conversation did not settle'); };
  const create = async value => done(ok(await api('POST', '/tasks', { prompt: 'Reply briefly', ...value }), 201).id);
  const follow = async (id, value = {}) => { ok(await api('POST', `/tasks/${id}/messages`, { prompt: 'Another reply', ...value }), 201); return done(id); };
  const effort = () => mock.requests.filter(request => request.input?.messages).at(-1).input.reasoning_effort;
  const defaults = async () => ok(await api('GET', '/models')).options.thinkingLevel;
  let first, second, owner, otherCookie;
  try {
    const registered = await api('POST', '/auth/register', { email: 'thinking@zelos.test', password: 'Thinking-fixture-2026', name: 'Thinking' });
    owner = ok(registered, 201); cookie = registered.cookies.map(c => `${c.name}=${c.value}`).join('; ');
    const {McpService}=await import('../dist/mcp.js');await app.get(McpService).list(owner.id);
    await db.query('UPDATE mcp_servers SET enabled=false WHERE owner_id=$1',[owner.id]);
    const other = await api('POST', '/auth/register', { email: 'other-thinking@zelos.test', password: 'Thinking-fixture-2026', name: 'Other' }, '');
    ok(other, 201); otherCookie = other.cookies.map(c => `${c.name}=${c.value}`).join('; ');
    ok(await api('POST', '/models', { provider: 'openai-completions', model: 'custom-model', apiKey: 'thinking-fixture-only', baseUrl: mock.baseUrl }), 201);
    await t.test('new conversations snapshot their default or explicit depth without changing account preferences', async () => {
      first = await create({}); assert.equal(first.thinking_level, 'max'); assert.equal(effort(), 'max');
      second = await create({ thinkingLevel: 'high' }); assert.equal(second.thinking_level, 'high'); assert.equal(effort(), 'high');
      assert.equal(await defaults(), 'max');
      const raw = await db.one("INSERT INTO tasks(id,owner_id,title,prompt,status) VALUES($1,$2,'Default depth','Default depth','cancelled') RETURNING thinking_level", [randomUUID(), owner.id]);
      assert.equal(raw.thinking_level, 'max');
      const listed = ok(await api('GET', '/tasks')); assert.equal(listed.find(task => task.id === first.id).thinking_level, 'max');
      assert.equal((await api('POST', '/tasks', { prompt: 'invalid', thinkingLevel: 'off' })).statusCode, 400);
      ok(await api('PATCH', '/models/thinking', { thinkingLevel: 'high' }));
    });
    await t.test('the idle conversation picker is owner checked, durable, and affects actual SDK requests only in that conversation', async () => {
      for (const [auth, status] of [['', 401], [otherCookie, 404]])
        assert.equal((await api('PATCH', `/tasks/${first.id}/thinking`, { thinkingLevel: 'low' }, auth)).statusCode, status);
      for (const value of [{ thinkingLevel: 'minimal' }, { thinkingLevel: 'invented' }, { thinkingLevel: 'low', model: 'ignored' }])
        assert.equal((await api('PATCH', `/tasks/${first.id}/thinking`, value)).statusCode, 400);
      assert.equal(ok(await api('PATCH', `/tasks/${first.id}/thinking`, { thinkingLevel: 'low' })).thinking_level, 'low');
      first = await follow(first.id); assert.equal(first.thinking_level, 'low'); assert.equal(effort(), 'low');
      await follow(second.id); assert.equal(effort(), 'high'); assert.equal(await defaults(), 'high');
      first = await follow(first.id, { thinkingLevel: 'xhigh' }); assert.equal(effort(), 'xhigh');
      const path = (await db.one('SELECT session_path FROM tasks WHERE id=$1', [first.id])).session_path;
      const entries = (await readFile(path, 'utf8')).trim().split('\n').map(JSON.parse);
      assert.equal(entries.filter(entry => entry.type === 'thinking_level_change').at(-1).thinkingLevel, 'xhigh');
    });
    await t.test('sending continue after an interruption reuses the native session and preserves existing history', async () => {
      const before = ok(await api('GET', '/tasks/' + first.id));
      const nativeBefore = await db.one('SELECT session_path FROM tasks WHERE id=$1', [first.id]);
      await db.query("UPDATE tasks SET status='interrupted',error='服务重启导致任务中断，可从已有会话继续' WHERE id=$1", [first.id]);
      ok(await api('POST', `/tasks/${first.id}/messages`, { prompt:'继续' }), 201);
      const continued = await done(first.id);
      assert.equal(continued.id,first.id);
      assert.equal(continued.error,null);
      assert.equal(continued.messages.filter(message=>message.role==='user').length,before.messages.filter(message=>message.role==='user').length+1);
      assert.equal(continued.messages.filter(message=>message.role==='user').at(-1).content,'继续');
      assert.ok(before.messages.every(message=>continued.messages.some(saved=>saved.id===message.id&&saved.content===message.content)));
      assert.equal((await db.one('SELECT session_path FROM tasks WHERE id=$1',[first.id])).session_path,nativeBefore.session_path);
      const request = mock.requests.filter(request=>request.input?.messages).at(-1).input;
      assert.match(JSON.stringify(request.messages),/Reply briefly/);
      assert.match(JSON.stringify(request.messages),/继续/);
      assert.equal(effort(),'xhigh');
      first=continued;
    });
    await t.test('default changes, branching and resume keep existing conversation choices', async () => {
      ok(await api('PATCH', '/models/thinking', { thinkingLevel: 'low' }));
      await follow(second.id); assert.equal(effort(), 'high');
      const fresh = await create({}); assert.equal(fresh.thinking_level, 'low'); assert.equal(effort(), 'low');
      const tree = ok(await api('GET', `/tasks/${first.id}/conversation`));
      const fork = ok(await api('POST', `/tasks/${first.id}/conversation/fork`, { entryId: tree.nodes.find(node => node.role === 'assistant').id, prompt: 'Branch reply', idempotencyKey: randomUUID() }), 201);
      assert.equal(fork.thinking_level, 'xhigh'); await done(fork.id); assert.equal(effort(), 'xhigh');
      // Model a completed interruption with its existing native transcript.
      await db.query("UPDATE tasks SET status='cancelled' WHERE id=$1", [first.id]);
      ok(await api('POST', `/tasks/${first.id}/resume`, { idempotencyKey: randomUUID() }), 201);
      await done(first.id); assert.equal(effort(), 'xhigh'); assert.equal(await defaults(), 'low');
    });
    await t.test('running, queued and compacting conversations reject depth changes without changing persisted settings', async () => {
      // Pause only the test queue poller while checking authoritative API states.
      for (const status of ['queued', 'running']) {
        const { TasksService } = await import('../dist/tasks.js');
        const tasks = app.get(TasksService), original = tasks.tick; tasks.tick = async () => {};
        try {
          await db.query('UPDATE tasks SET status=$2 WHERE id=$1', [first.id, status]);
          assert.equal((await api('PATCH', `/tasks/${first.id}/thinking`, { thinkingLevel: 'max' })).statusCode, 409);
          assert.equal((await db.one('SELECT thinking_level FROM tasks WHERE id=$1', [first.id])).thinking_level, 'xhigh');
        } finally { await db.query("UPDATE tasks SET status='completed' WHERE id=$1", [first.id]); tasks.tick = original; }
      }
      await db.query("UPDATE tasks SET agent_state=jsonb_set(agent_state,'{contextOperation}','{\"status\":\"running\"}') WHERE id=$1", [first.id]);
      assert.equal((await api('PATCH', `/tasks/${first.id}/thinking`, { thinkingLevel: 'max' })).statusCode, 409);
      await db.query("UPDATE tasks SET agent_state=agent_state-'contextOperation' WHERE id=$1", [first.id]);
    });
    await t.test('startup migrates legacy rows once and never overwrites explicit conversation choices', async () => {
      await db.query('ALTER TABLE tasks ALTER COLUMN thinking_level DROP NOT NULL');
      const legacyId = randomUUID();
      await db.query("INSERT INTO tasks(id,owner_id,title,prompt,status,thinking_level) VALUES($1,$2,'Legacy','Legacy','cancelled',NULL)", [legacyId, owner.id]);
      await app.close(); app = await createApp(true); http = app.getHttpAdapter().getInstance(); db = app.get(Database);
      assert.equal(ok(await api('GET', '/tasks/' + legacyId)).thinking_level, 'low');
      assert.equal(ok(await api('GET', '/tasks/' + first.id)).thinking_level, 'xhigh');
      assert.equal(ok(await api('GET', '/tasks/' + second.id)).thinking_level, 'high');
      await follow(first.id); assert.equal(effort(), 'xhigh');
    });
    if (process.env.CONVERSATION_THINKING_UI === '1') {
      ok(await api('PATCH', '/models/thinking', { thinkingLevel: 'high' }));
      await app.listen(0, '127.0.0.1'); const origin = await app.getUrl();
      let stop; const stopped = new Promise(done => stop = done);
      control = createServer((req, res) => {
        if (req.url === '/__fixture') { res.writeHead(302, { 'Set-Cookie': cookie + '; Path=/; HttpOnly; SameSite=Strict', location: origin + '/#/task/' + first.id }); res.end(); }
        else if (req.url === '/__stop') { res.end('ok'); stop(); }
        else { res.writeHead(404); res.end(); }
      });
      await new Promise(done => control.listen(0, '127.0.0.1', done));
      const controlUrl = `http://127.0.0.1:${control.address().port}`;
      console.log(JSON.stringify({ origin, fixtureUrl: controlUrl + '/__fixture', controlUrl, firstId: first.id, secondId: second.id }));
      await stopped;
    }
  } finally {
    if (control) { control.closeAllConnections(); await new Promise(done => control.close(done)); }
    await app.close(); await mock.close();
    const inside = relative(resolve(tmpdir()), resolve(directory)); assert.ok(inside.startsWith('zelos-conversation-thinking-') && !inside.startsWith('..') && !isAbsolute(inside));
    await rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
});
