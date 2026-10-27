import test from 'node:test';
import { answerTitleRequest } from './helpers/model-title-fixture.mjs';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, relative, resolve, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { dialogueMessages } from './model-context.mjs';

test('native in-place navigation preserves branches, projects history, cancels and recovers', { timeout: process.env.CONVERSATION_NAVIGATION_UI ? 300000 : 120000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-navigation-')), requests = [];
  let holdSummary = false, releaseSummary, summaryEntered = false, retrySummary = 0;
  const remote = createServer(async (req, res) => {
    let raw = ''; for await (const bytes of req) raw += bytes; const input = JSON.parse(raw);if(answerTitleRequest(input,res))return;requests.push(input);
    const messages = dialogueMessages(input.messages), userIndex = messages.findLastIndex(message => message.role === 'user');
    const prompt = typeof messages[userIndex]?.content === 'string' ? messages[userIndex].content : (messages[userIndex]?.content || []).filter(part => part.type === 'text').map(part => part.text).join('\n');
    const marker = /^NAV_[A-Z_]+$/m.exec(prompt || '')?.[0];
    const call = marker && !messages.slice(userIndex + 1).some(message => message.role === 'tool');
    if (!marker && holdSummary) { summaryEntered = true; await new Promise(done => { releaseSummary = done; res.once('close', done); }); }
    if (res.destroyed) return;
    if (!marker && retrySummary > 0) { retrySummary--; res.writeHead(503, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: { message: 'Navigation summary temporarily unavailable' } })); return; }
    const delta = call ? { role: 'assistant', tool_calls: [{ index: 0, id: 'navigation_tool', type: 'function', function: { name: 'ls', arguments: JSON.stringify({ path: '.' }) } }] }
      : { role: 'assistant', content: marker ? `ANSWER_${marker}` : 'SUMMARY_ABANDONED_BRANCH' };
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end(`data: ${JSON.stringify({ id: randomUUID(), object: 'chat.completion.chunk', created: 1, model: 'fixture', choices: [{ index: 0, delta, finish_reason: call ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 31, completion_tokens: 7, total_tokens: 38 } })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise(done => remote.listen(0, '127.0.0.1', done));
  Object.assign(process.env, { DATA_DIR: directory, DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true', AGENT_PROVIDER: 'openai-completions', AGENT_MODEL: 'fixture', AGENT_API_KEY: 'navigation-fixture', AGENT_HEADERS_JSON: '{}', AGENT_BASE_URL: `http://127.0.0.1:${remote.address().port}/v1`, PI_OFFLINE: '1' });
  const { createApp } = await import('../dist/app.js'), { Database } = await import('../dist/database.js');
  let app, http, db, control, cookie = '', otherCookie, task, path, a, b, attachment;
  const boot = async () => { app = await createApp(true); http = app.getHttpAdapter().getInstance(); db = app.get(Database); };
  const api = (method, url, payload, auth = cookie) => http.inject({ method, url: '/api' + url, payload, headers: auth ? { cookie: auth } : {} });
  const ok = (response, status = 200) => { assert.equal(response.statusCode, status, response.body.slice(0, 1500)); return response.json(); };
  const wait = async predicate => { for (let n = 0; n < 1500; n++) { const value = await predicate(); if (value) return value; await delay(20); } throw Error('Timed out'); };
  const detail = async () => ok(await api('GET', '/tasks/' + task.id));
  const settled = () => wait(async () => { const value = await detail(); if (['queued', 'running'].includes(value.status)) return; assert.equal(value.status, 'completed', value.error); return value; });
  const follow = async (prompt, fileIds = []) => { ok(await api('POST', `/tasks/${task.id}/messages`, { prompt, fileIds }), 201); return settled(); };
  const native = () => SessionManager.open(path, dirname(path));
  const entry = text => native().getEntries().find(value => value.type === 'message' && JSON.stringify(value.message.content).includes(text));
  const request = async (targetId, summarize = false) => ({ targetId, summarize, version: ok(await api('GET', `/tasks/${task.id}/conversation/tree`)).version, idempotencyKey: randomUUID() });
  const start = value => api('POST', `/tasks/${task.id}/context/navigate`, value);
  const operation = () => okOrThrowContext();
  const okOrThrowContext = async () => ok(await api('GET', `/tasks/${task.id}/context`));
  const waitNavigation = () => wait(async () => { const value = (await operation()).operation; return value && !['running', 'prepared', 'cancelling'].includes(value.status) && value; });
  const navigate = async (targetId, summarize = false) => { const value = await request(targetId, summarize); ok(await start(value), 201); const result = await waitNavigation(); assert.equal(result.status, 'completed', result.error); return { value, result }; };
  const visible = value => JSON.stringify([value.messages, value.events.filter(event => event.type === 'message_frame')]);
  try {
    await boot();
    const registered = await api('POST', '/auth/register', { email: 'navigation@test.example', name: 'Navigation', password: 'Navigation-test-2026' }); ok(registered, 201); cookie = registered.cookies.map(value => `${value.name}=${value.value}`).join('; ');
    const other = await api('POST', '/auth/register', { email: 'other-navigation@test.example', name: 'Other', password: 'Navigation-test-2026' }, ''); ok(other, 201); otherCookie = other.cookies.map(value => `${value.name}=${value.value}`).join('; ');
    task = ok(await api('POST', '/tasks', { prompt: 'NAV_A' }), 201); await settled();
    const { FilesService } = await import('../dist/files.js');
    attachment = await app.get(FilesService).put(task.owner_id, 'branch-notes.txt', Buffer.from('Branch attachment kept with the selected user message.'));
    await follow('NAV_B', [attachment.id]);
    path = (await db.one('SELECT session_path FROM tasks WHERE id=$1', [task.id])).session_path; a = entry('ANSWER_NAV_A'); b = entry('ANSWER_NAV_B'); assert.ok(a && b, JSON.stringify(requests.map(request => dialogueMessages(request.messages))));
    await t.test('switching without a summary invokes no model, retains tool results, and changes only the active presentation', async () => {
      const count = requests.length, old = await detail(), value = await request(a.id);
      assert.equal((await api('POST', `/tasks/${task.id}/context/navigate`, value, otherCookie)).statusCode, 404);
      ok(await start(value), 201); const finished = await waitNavigation(); assert.equal(finished.status, 'completed', finished.error);
      assert.equal(requests.length, count); const current = await detail(); assert.equal(current.id, old.id); assert.ok(current.conversation_view_id);
      assert.match(visible(current), /ANSWER_NAV_A/); assert.ok(!visible(current).includes('NAV_B')); assert.equal(current.messages.filter(message => message.role === 'user').length, 1);
      assert.ok((await db.rows('SELECT content FROM messages WHERE task_id=$1', [task.id])).some(message => message.content === 'NAV_B'));
      assert.ok(native().getEntry(b.id)); assert.ok(!native().getBranch().some(value => value.id === b.id));
      const tools = current.events.filter(event => event.type === 'tool_end'); assert.equal(tools.length, 1); assert.ok(tools[0].data.result);
      ok(await api('GET', tools[0].data.result.url));
      assert.equal(ok(await start(value), 201).duplicate, true); assert.equal((await start({ ...value, summarize: true })).statusCode, 409);
    });
    await t.test('new replies follow the selected branch; selecting an old leaf restores its original history and tool runs', async () => {
      const count = requests.length; await follow('NAV_C');
      const sent = JSON.stringify(requests[count]); assert.match(sent, /NAV_A/); assert.match(sent, /NAV_C/); assert.ok(!sent.includes('NAV_B'));
      assert.match(visible(await detail()), /ANSWER_NAV_C/); await navigate(b.id);
      const restored = await detail(); assert.match(visible(restored), /ANSWER_NAV_B/); assert.ok(!visible(restored).includes('NAV_C'));
      assert.equal(restored.events.filter(event => event.type === 'tool_end').length, 2, 'identical call IDs in different runs remain separate');
      const expected = visible(restored); await app.close(); await boot(); assert.equal(visible(await detail()), expected);
    });
    await t.test('a user node returns its text to the editor and excludes that user and later turns from context', async () => {
      const user = entry('NAV_B'); assert.equal(user.message.role, 'user'); await navigate(user.id);
      const value = await detail(); assert.equal(value.branchDraft.text, 'NAV_B'); assert.deepEqual(value.branchDraft.files.map(file => file.id), [attachment.id]); assert.ok(!visible(value).includes('NAV_B'));
      assert.ok(!native().getBranch().some(item => item.id === user.id));
      const count = requests.length; await follow('NAV_EDITED'); assert.ok(!JSON.stringify(requests[count]).includes('NAV_B')); assert.match(visible(await detail()), /ANSWER_NAV_EDITED/);
    });
    await t.test('partial tool nodes do not inherit results, final answer or run completion from later entries', async () => {
      const call = native().getBranch().find(item => item.type === 'message' && item.message.role === 'assistant' && item.message.content.some(part => part.type === 'toolCall'));
      await navigate(call.id); const value = await detail();
      assert.equal(value.events.filter(event => event.type === 'tool_end').length, 0);
      assert.ok(value.events.some(event => event.type === 'tool_prepare' && event.data.branchBoundary));
      assert.ok(!value.events.some(event => event.type === 'execution' && event.data.outcome === 'completed'));
      assert.ok(!visible(value).includes('ANSWER_NAV_A'));
      await navigate(entry('ANSWER_NAV_EDITED').id);
    });
    await t.test('no-summary navigation requires no credentials; stale, missing and waiting targets cannot mutate the session', async () => {
      const before = await readFile(path), valid = await request(b.id);
      const invalidCancel = await api('POST', `/tasks/${task.id}/context/cancel`, { id: 'invalid' }); assert.equal(invalidCancel.statusCode, 400); assert.ok(!invalidCancel.json().message.includes('压缩'));
      assert.equal((await start({ ...valid, targetId: 'missing' })).statusCode, 400);
      assert.equal((await start({ ...valid, version: '0'.repeat(64) })).statusCode, 409);
      await db.query("UPDATE tasks SET status='waiting' WHERE id=$1", [task.id]);
      assert.equal((await start(valid)).statusCode, 409);
      await db.query("UPDATE tasks SET status='completed' WHERE id=$1", [task.id]);
      assert.deepEqual(await readFile(path), before);
      const count = requests.length, key = process.env.AGENT_API_KEY; process.env.AGENT_API_KEY = '';
      try { await navigate(b.id); } finally { process.env.AGENT_API_KEY = key; }
      assert.equal(requests.length, count); await navigate(entry('ANSWER_NAV_EDITED').id);
    });
    await t.test('native branch summarization is persisted once, counted in usage and included in subsequent requests', async () => {
      const before = await db.one('SELECT count(*)::int AS count FROM usage_entries WHERE resource_id=$1', [task.id]);
      retrySummary = 1;
      const { result, value } = await navigate(a.id, true); assert.match(result.navigationSummary.summary, /SUMMARY_ABANDONED_BRANCH/);
      assert.equal(result.recovery.kind, 'branch'); assert.equal(result.recovery.status, 'completed'); assert.equal(result.recovery.attempt, 1); assert.equal(result.recovery.error, undefined);
      const progress = await db.rows("SELECT data FROM events WHERE task_id=$1 AND type='context_navigation' AND data->>'id'=$2 ORDER BY id", [task.id, value.idempotencyKey]);
      assert.ok(progress.some(event => event.data.recovery?.status === 'waiting'));
      assert.ok(native().getBranch().some(item => item.type === 'branch_summary' && item.summary.includes('SUMMARY_ABANDONED_BRANCH')));
      assert.match(visible(await detail()), /SUMMARY_ABANDONED_BRANCH/);
      assert.equal((await db.one('SELECT count(*)::int AS count FROM usage_entries WHERE resource_id=$1', [task.id])).count, before.count + 1);
      ok(await start(value), 201); assert.equal((await db.one('SELECT count(*)::int AS count FROM usage_entries WHERE resource_id=$1', [task.id])).count, before.count + 1);
      const count = requests.length; await follow('NAV_AFTER_SUMMARY'); assert.match(JSON.stringify(requests[count]), /SUMMARY_ABANDONED_BRANCH/); assert.ok(!JSON.stringify(requests[count]).includes('NAV_EDITED'));
    });
    await t.test('cancelled summaries leave the file and visible branch unchanged and block concurrent session writers', async () => {
      const before = await readFile(path), previous = await detail(); holdSummary = true; summaryEntered = false;
      const value = await request(b.id, true); ok(await start(value), 201); await wait(() => summaryEntered);
      assert.equal((await api('POST', `/tasks/${task.id}/messages`, { prompt: 'must wait' })).statusCode, 409);
      assert.equal((await api('POST', `/tasks/${task.id}/conversation/label`, { entryId: a.id, label: 'must wait', version: value.version, idempotencyKey: randomUUID() })).statusCode, 409);
      ok(await api('POST', `/tasks/${task.id}/context/cancel`, { id: value.idempotencyKey }), 201);
      const cancelled = await waitNavigation(); assert.equal(cancelled.status, 'cancelled'); assert.match(cancelled.error, /节点切换/); assert.ok(!cancelled.error.includes('压缩')); holdSummary = false; releaseSummary?.();
      assert.deepEqual(await readFile(path), before); assert.equal((await detail()).conversation_view_id, previous.conversation_view_id); assert.equal(visible(await detail()), visible(previous));
    });
    await t.test('an installed native branch recovers the same prepared view after failed DB acknowledgement and restart', async () => {
      const transaction = db.transaction.bind(db); let injected = false;
      db.transaction = callback => transaction(tx => callback({ query: async (sql, params) => {
        if (sql.startsWith('UPDATE tasks SET conversation_view_id') && !injected) { injected = true; throw Error('FIXTURE_NAVIGATION_ACK_FAILURE'); } return tx.query(sql, params);
      } }));
      const value = await request(b.id); ok(await start(value), 201);
      await wait(async () => (await db.one('SELECT agent_state FROM tasks WHERE id=$1', [task.id])).agent_state.contextOperation.status === 'prepared');
      await wait(() => injected); db.transaction = transaction; const installed = await readFile(path);
      await app.close(); await boot(); assert.equal((await operation()).operation.status, 'completed');
      assert.deepEqual(await readFile(path), installed); assert.match(visible(await detail()), /ANSWER_NAV_B/); assert.ok(!visible(await detail()).includes('NAV_AFTER_SUMMARY'));
      assert.equal(ok(await start(value), 201).duplicate, true);
    });
    await t.test('offline backup restores the selected branch, full tools and user attachment draft under a new data root', async () => {
      await navigate(entry('NAV_B').id); const expected = await detail();
      await app.close(); app = undefined;
      const { createBackup, restoreBackup } = await import('../dist/backup.js');
      const archive = await createBackup(directory, '', 'Navigation-backup-test-passphrase');
      const restored = await mkdtemp(join(tmpdir(), 'zelos-navigation-restore-'));
      const originalCookie = cookie;
      try {
        process.env.DATA_DIR = restored; await restoreBackup(archive, 'Navigation-backup-test-passphrase', restored, ''); await boot();
        const login = await api('POST', '/auth/login', { email: 'navigation@test.example', password: 'Navigation-test-2026' }, ''); ok(login, 201); cookie = login.cookies.map(value => `${value.name}=${value.value}`).join('; ');
        const value = await detail(); assert.equal(visible(value), visible(expected)); assert.deepEqual(value.branchDraft, expected.branchDraft);
        ok(await api('GET', value.events.find(event => event.type === 'tool_end').data.result.url));
        await app.close(); app = undefined;
      } finally {
        if (app) { await app.close(); app = undefined; }
        const target = relative(resolve(tmpdir()), resolve(restored)); assert.ok(target.startsWith('zelos-navigation-restore-') && !isAbsolute(target) && !target.startsWith('..'));
        await rm(restored, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); process.env.DATA_DIR = directory; cookie = originalCookie;
      }
      await boot(); await navigate(b.id);
    });
    if (process.env.CONVERSATION_NAVIGATION_UI) {
      await app.listen(0, '127.0.0.1'); const origin = await app.getUrl();
      let stop; const stopped = new Promise(done => stop = done);
      control = createServer(async (req, res) => {
        if (req.url === '/__fixture') { res.writeHead(302, { 'Set-Cookie': cookie + '; Path=/; HttpOnly; SameSite=Strict', Location: origin + '/#/task/' + task.id }); res.end(); }
        else if (req.url === '/__hold') { holdSummary = true; summaryEntered = false; res.end('ok'); }
        else if (req.url === '/__release') { holdSummary = false; releaseSummary?.(); res.end('ok'); }
        else if (req.url === '/__stop') { holdSummary = false; releaseSummary?.(); res.end('ok'); stop(); }
        else { res.writeHead(404); res.end(); }
      });
      await new Promise(done => control.listen(0, '127.0.0.1', done)); const controlUrl = `http://127.0.0.1:${control.address().port}`;
      console.log(JSON.stringify({ origin, fixtureUrl: controlUrl + '/__fixture', controlUrl, taskId: task.id, ids: { a: a.id, b: b.id, userB: entry('NAV_B').id }, attachmentId: attachment.id })); await stopped;
    }
  } finally {
    if (control) { control.closeAllConnections(); await new Promise(done => control.close(done)); }
    releaseSummary?.(); if (app) await app.close(); remote.closeAllConnections(); await new Promise(done => remote.close(done));
    const target = relative(resolve(tmpdir()), resolve(directory)); assert.ok(target.startsWith('zelos-navigation-') && !isAbsolute(target) && !target.startsWith('..'));
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
