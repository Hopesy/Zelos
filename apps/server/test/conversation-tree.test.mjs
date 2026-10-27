import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { SessionManager } from '@earendil-works/pi-coding-agent';

test('native conversation tree, bookmark persistence and unchanged model context', { timeout: process.env.CONVERSATION_TREE_UI ? 300000 : 120000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-tree-')), requests = [], secret = 'tree-fixture-secret';
  const remote = createServer(async (req, res) => {
    let raw = ''; for await (const bytes of req) raw += bytes;
    requests.push(JSON.parse(raw));
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end(`data: ${JSON.stringify({ id: randomUUID(), object: 'chat.completion.chunk', created: 1, model: 'fixture', choices: [{ index: 0, delta: { role: 'assistant', content: '树节点测试已完成。' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise(done => remote.listen(0, '127.0.0.1', done));
  Object.assign(process.env, { DATA_DIR: directory, DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true', AGENT_PROVIDER: 'openai-completions',
    AGENT_MODEL: 'fixture', AGENT_API_KEY: secret, AGENT_HEADERS_JSON: '{}', AGENT_BASE_URL: `http://127.0.0.1:${remote.address().port}/v1`, PI_OFFLINE: '1', WEB_DIST: resolve('../web/dist') });
  const { createApp } = await import('../dist/app.js'), { Database } = await import('../dist/database.js'), { TasksService } = await import('../dist/tasks.js');
  let app, http, db, control, cookie = '', otherCookie, task, path, ids;
  const boot = async () => { app = await createApp(true); http = app.getHttpAdapter().getInstance(); db = app.get(Database); };
  const api = (method, url, payload, auth = cookie) => http.inject({ method, url: '/api' + url, payload, headers: auth ? { cookie: auth } : {} });
  const ok = (result, status = 200) => { assert.equal(result.statusCode, status, result.body.slice(0, 1000)); return result.json(); };
  const wait = async id => { for (let n = 0; n < 700; n++) { const value = ok(await api('GET', '/tasks/' + id)); if (!['queued', 'running'].includes(value.status)) { assert.equal(value.status, 'completed', value.error); return value; } await delay(20); } throw Error('Task did not finish'); };
  const tree = async suffix => ok(await api('GET', `/tasks/${task.id}/conversation/tree${suffix || ''}`));
  const allNodes = async () => { let page = await tree(), nodes = [...page.nodes]; while (page.nextOffset !== null) { page = await tree(`?offset=${page.nextOffset}&version=${page.version}`); nodes.push(...page.nodes); } return nodes; };
  const bookmark = async (entryId, label, extra = {}) => ({ entryId, label, version: (await tree()).version, idempotencyKey: randomUUID(), ...extra });
  const save = (value, auth = cookie) => api('POST', `/tasks/${task.id}/conversation/label`, value, auth);
  const manager = () => SessionManager.open(path, dirname(path));
  const assistant = text => ({ role: 'assistant', content: [{ type: 'text', text }], api: 'openai-completions', provider: 'zelos', model: 'fixture', timestamp: Date.now(),
    usage: { input: 5, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 10, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: 'stop' });
  try {
    await boot();
    const registered = await api('POST', '/auth/register', { email: 'tree@test.example', name: '会话树验收', password: 'Tree-fixture-2026' }); ok(registered, 201); cookie = registered.cookies.map(item => `${item.name}=${item.value}`).join('; ');
    const other = await api('POST', '/auth/register', { email: 'other-tree@test.example', name: 'Other', password: 'Tree-fixture-2026' }, ''); ok(other, 201); otherCookie = other.cookies.map(item => `${item.name}=${item.value}`).join('; ');
    task = await wait(ok(await api('POST', '/tasks', { prompt: '检查会话树 TREE_ORIGINAL' }), 201).id);
    path = (await db.one('SELECT session_path FROM tasks WHERE id=$1', [task.id])).session_path;
    const native = manager(), root = native.getLeafId();
    ids = { root, originalUser: native.getEntries().find(entry => entry.type === 'message' && entry.message.role === 'user').id };
    ids.user = native.appendMessage({ role: 'user', content: '请核对 ACTIVE_BRANCH 的文件', timestamp: Date.now() });
    const call = assistant('检查当前目录。'); call.content.unshift({ type: 'thinking', thinking: '公开思考内容', thinkingSignature: 'PRIVATE_SIGNATURE' }, { type: 'thinking', thinking: 'PRIVATE_REDACTED', redacted: true });
    call.content.push({ type: 'toolCall', id: 'tree_call', name: 'read', arguments: { path: 'example.txt', secret } }); call.stopReason = 'toolUse';
    ids.call = native.appendMessage(call);
    const privateImage=Buffer.from('PRIVATE_IMAGE_BASE64').toString('base64');
    ids.tool = native.appendMessage({ role: 'toolResult', toolCallId: 'tree_call', toolName: 'read', content: [{ type: 'text', text: '完整工具正文。'.repeat(130) + 'DEEP_SEARCH_TARGET ' + secret }, { type: 'image', mimeType: 'image/png', data: privateImage }], isError: false, timestamp: Date.now() });
    ids.assistant = native.appendMessage(assistant('ACTIVE_BRANCH 已完成检查。'));
    ids.compaction = native.appendCompaction('压缩摘要：保留目录核对记录。', ids.user, 1000);
    const mainLeaf = native.getLeafId();
    native.branch(root); ids.off = native.appendMessage({ role: 'user', content: 'OTHER_BRANCH 不应进入后续请求', timestamp: Date.now() });
    ids.failed = native.appendMessage({ ...assistant('未完成的另一分支'), stopReason: 'error', errorMessage: 'fixture' });
    native.branchWithSummary(mainLeaf, '已结束另一条探索分支。');
    ids.hidden = native.appendCustomMessageEntry('private-ui', 'PRIVATE_CUSTOM_MESSAGE', false);
    native.appendSessionInfo('会话树验收'); native.appendUsage('fixture', 'zelos', 'fixture', assistant('').usage);
    const edited = native.appendCustomMessageEntry('visible-note', '公开插件通知', true); native.appendContextEdit(edited, null);
    for (let n = 0; n < 135; n++) native.appendCustomEntry('fixture-record', { n, secret: 'PRIVATE_CUSTOM_DATA' });
    native.appendLabelChange(ids.assistant, '检查完成');
    ids.leaf = native.getLeafId();

    await t.test('reads all native entry types, branches and long content without changing the source', async () => {
      const before = await readFile(path), calls = requests.length, first = await tree();
      assert.equal(first.nodes.length, 120); assert.ok(first.nextOffset); assert.ok(first.total > 140);
      const nodes = await allNodes(); assert.equal(new Set(nodes.map(node => node.id)).size, first.total);
      for (const type of ['message', 'compaction', 'branch_summary', 'model_change', 'thinking_level_change', 'custom_message', 'custom', 'label', 'usage', 'context_edit', 'session_info']) assert.ok(nodes.some(node => node.type === type), type);
      assert.equal(nodes.find(node => node.id === ids.off).active, false); assert.equal(nodes.find(node => node.id === ids.leaf).current, true);
      assert.equal(nodes.find(node => node.id === root).children, 2); assert.equal(nodes.find(node => node.id === ids.user).depth, 1);
      assert.equal(nodes.find(node => node.id === ids.failed).error, true); assert.equal(nodes.find(node => node.id === ids.assistant).label, '检查完成');
      assert.match(nodes.find(node => node.id === ids.tool).title, /read/); assert.equal(nodes.find(node => node.id === ids.tool).canFork, false);
      const found = await tree('?q=DEEP_SEARCH_TARGET'); assert.equal(found.nodes.length, 1); assert.equal(found.nodes[0].id, ids.tool);
      const current = await tree('?scope=current'); assert.ok(current.nodes.every(node => node.active));
      assert.equal((await tree('?scope=labels')).nodes[0].id, ids.assistant);
      for (const id of [ids.call, ids.tool, ids.hidden]) {
        const response = await api('GET', `/tasks/${task.id}/conversation/entries/${id}`); ok(response);
        for (const hidden of [secret, privateImage, 'PRIVATE_CUSTOM_MESSAGE', 'PRIVATE_SIGNATURE', 'PRIVATE_REDACTED']) assert.ok(!response.body.includes(hidden), hidden);
      }
      assert.ok(!(await tree('?q=PRIVATE_REDACTED')).nodes.length);
      assert.deepEqual(await readFile(path), before); assert.equal(requests.length, calls, 'browsing never invokes a model or tool');
      assert.equal((await api('GET', `/tasks/${task.id}/conversation/tree`, undefined, otherCookie)).statusCode, 404);
      assert.equal((await api('GET', `/tasks/${task.id}/conversation/entries/${ids.tool}`, undefined, otherCookie)).statusCode, 404);
      assert.equal((await tree()).version, first.version);
    });
    await t.test('bookmarks are atomic, idempotent, removable and do not alter projected context', async () => {
      const before = manager().buildSessionContext(), original = await readFile(path), calls = requests.length;
      const value = await bookmark(ids.tool, '关键结果 ' + secret);
      assert.equal((await save(value, otherCookie)).statusCode, 404);
      const [a, b] = await Promise.all([save(value), save(value)]); ok(a, 201); assert.equal(ok(b, 201).duplicate, true);
      const entries = manager().getEntries(); assert.equal(entries.filter(entry => entry.type === 'label' && entry.targetId === ids.tool).length, 1);
      assert.equal(manager().getLabel(ids.tool), '关键结果 [REDACTED]');
      assert.deepEqual(manager().buildSessionContext(), before); assert.deepEqual((await readFile(path)).subarray(0, original.length), original);
      assert.equal((await save({ ...value, label: 'changed' })).statusCode, 409);
      assert.equal((await tree('?scope=labels')).nodes.length, 2);
      assert.equal((await api('GET', `/tasks/${task.id}/conversation/tree?offset=120&version=${value.version}`)).statusCode, 409);
      ok(await save(await bookmark(ids.tool, '')), 201); assert.equal(manager().getLabel(ids.tool), undefined); assert.equal(requests.length, calls);
    });
    await t.test('native receipt survives audit transaction failure and restart without appending again', async () => {
      const value = await bookmark(ids.off, '恢复成功'), transaction = db.transaction.bind(db); let injected = false;
      db.transaction = callback => transaction(tx => callback({ query: async (sql, params) => {
        if (sql.startsWith('INSERT INTO events') && sql.includes('conversation_label') && !injected) { injected = true; throw Error('FIXTURE_AUDIT_FAILURE'); }
        return tx.query(sql, params);
      } }));
      try { assert.equal((await save(value)).statusCode, 500); } finally { db.transaction = transaction; }
      assert.equal(manager().getLabel(ids.off), '恢复成功'); const installed = await readFile(path);
      await app.close(); await boot();
      const retry = ok(await save(value), 201); assert.equal(retry.duplicate, true); assert.deepEqual(await readFile(path), installed);
      assert.equal((await db.rows("SELECT id FROM events WHERE task_id=$1 AND type='conversation_label' AND data->>'key'=$2", [task.id, value.idempotencyKey])).length, 1);
      assert.equal((await tree('?scope=labels')).nodes.find(node => node.id === ids.off).label, '恢复成功');
    });
    await t.test('writes reject running sessions, maintenance, stale revisions and invalid nodes', async () => {
      const tasks = app.get(TasksService), tick = tasks.tick; tasks.tick = async () => {};
      const value = await bookmark(ids.user, '不应保存'), before = await readFile(path);
      try {
        for (const status of ['queued', 'running', 'waiting']) {
          await db.query('UPDATE tasks SET status=$2 WHERE id=$1', [task.id, status]); assert.equal((await save(value)).statusCode, 409);
          assert.equal((await api('GET', `/tasks/${task.id}/conversation/tree`)).statusCode, 200);
        }
        await db.query("UPDATE tasks SET status='completed',agent_state=jsonb_set(agent_state,'{contextOperation}','{\"status\":\"running\"}') WHERE id=$1", [task.id]); assert.equal((await save(value)).statusCode, 409);
        await db.query("UPDATE tasks SET agent_state=agent_state-'contextOperation',resource_refresh='{\"status\":\"running\"}' WHERE id=$1", [task.id]); assert.equal((await save(value)).statusCode, 409);
        await db.query("UPDATE tasks SET resource_refresh='{}' WHERE id=$1", [task.id]);
        assert.equal((await save({ ...value, version: '0'.repeat(64) })).statusCode, 409);
        assert.equal((await save({ ...value, entryId: 'not-a-node' })).statusCode, 404);
        assert.equal((await save({ ...value, label: 'x'.repeat(81) })).statusCode, 400);
        assert.equal((await save({ ...value, label: 'bad\0label' })).statusCode, 400);
        assert.equal((await save({ ...value, label: '\ud800' })).statusCode, 400);
        await db.query('UPDATE workspace_catalog SET archived_at=now() WHERE id=$1', [task.workspace_id]);
        try { assert.equal((await save(value)).statusCode, 409); }
        finally { await db.query('UPDATE workspace_catalog SET archived_at=NULL WHERE id=$1', [task.workspace_id]); }
        assert.deepEqual(await readFile(path), before);
        // An uninstalled stage left by a terminated process must not block retry.
        await writeFile(join(dirname(path), `label-${value.idempotencyKey}.jsonl.tmp`), 'unfinished'); ok(await save(value), 201);
      } finally { tasks.tick = tick; await db.query("UPDATE tasks SET status='completed',agent_state=agent_state-'contextOperation',resource_refresh='{}' WHERE id=$1", [task.id]); }
    });
    await t.test('continued Pi requests keep the original active branch after labeling', async () => {
      const calls = requests.length; ok(await api('POST', `/tasks/${task.id}/messages`, { prompt: 'TREE_CONTINUE' }), 201); await wait(task.id);
      const sent = JSON.stringify(requests[calls]); assert.ok(sent.includes('ACTIVE_BRANCH')); assert.ok(!sent.includes('OTHER_BRANCH')); assert.ok(!sent.includes('恢复成功')); assert.ok(sent.includes('TREE_CONTINUE'));
      assert.equal(manager().getLabel(ids.off), '恢复成功');
      // This process now has an idle SDK instance. Labeling changes the file
      // hash, so its next lease must reopen rather than append stale state.
      ok(await save(await bookmark(ids.assistant, '缓存会话中的标签')), 201);
      ok(await api('POST', `/tasks/${task.id}/messages`, { prompt: 'TREE_CONTINUE_CACHED' }), 201); await wait(task.id);
      assert.equal(manager().getLabel(ids.assistant), '缓存会话中的标签');
      const cached = JSON.stringify(requests.at(-1)); assert.ok(cached.includes('TREE_CONTINUE_CACHED')); assert.ok(!cached.includes('OTHER_BRANCH'));
    });
    await t.test('corrupt off-branch ancestry is reported without migrating or rewriting the file', async () => {
      const before = await readFile(path), raw = before.toString('utf8').split('\n').filter(line=>line.trim()).map(JSON.parse);
      raw.find(entry => entry.id === ids.off).parentId = 'missing-parent';
      const invalid = Buffer.from(raw.map(entry => JSON.stringify(entry)).join('\n') + '\n'); await writeFile(path, invalid);
      try { assert.equal((await api('GET', `/tasks/${task.id}/conversation/tree`)).statusCode, 500); assert.deepEqual(await readFile(path), invalid); }
      finally { await writeFile(path, before); }
    });
    if (process.env.CONVERSATION_TREE_UI) {
      await app.listen(0, '127.0.0.1'); const origin = await app.getUrl();
      let stop; const stopped = new Promise(done => stop = done);
      control = createServer(async (req, res) => {
        if (req.url === '/__fixture') { res.writeHead(302, { 'Set-Cookie': cookie + '; Path=/; HttpOnly; SameSite=Strict', location: origin + '/#/task/' + task.id }); res.end(); }
        else if (req.url === '/__change') { manager().appendCustomEntry('fixture-update', {}); res.end('ok'); }
        else if (req.url === '/__stop') { res.end('ok'); stop(); }
        else { res.writeHead(404); res.end(); }
      });
      await new Promise(done => control.listen(0, '127.0.0.1', done)); const controlUrl = `http://127.0.0.1:${control.address().port}`;
      console.log(JSON.stringify({ origin, fixtureUrl: controlUrl + '/__fixture', controlUrl, taskId: task.id, ids })); await stopped;
    }
  } finally {
    if (control) { control.closeAllConnections(); await new Promise(done => control.close(done)); }
    if (app) await app.close(); remote.closeAllConnections(); await new Promise(done => remote.close(done));
    const path = relative(resolve(tmpdir()), resolve(directory)); assert.ok(path.startsWith('zelos-tree-') && !isAbsolute(path) && !path.startsWith('..'));
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
