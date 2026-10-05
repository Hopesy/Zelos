import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

test('Pi session lifecycle: retry, compaction, steering, resume and host verification', { timeout: 90000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'zelos-agent-'));
  Object.assign(process.env, { DATA_DIR: dir, DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true', AGENT_MODEL: 'fixture', AGENT_API_KEY: 'fixture-agent-key' });
  let mode = '', count = 0, held, seen = [], summarized = 0;
  const callTool = (name, args, id = randomUUID()) => ({ role: 'assistant', tool_calls: [{ index: 0, id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
  const finish = () => callTool('finish_task', { outcome: 'completed', summary: '实际回执与成果核对完成', checks: [{ label: '内容核验', passed: true, evidence: 'read_file 返回 expected-content' }] });
  const plan = status => callTool('update_plan', { steps: [{ id: 'deliver', title: '生成并核验文件', status, ...(status === 'completed' ? { evidence: 'read_file 返回 expected-content' } : {}) }] });
  const send = (res, delta, usage = 40) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end(`data: ${JSON.stringify({ id: randomUUID(), object: 'chat.completion.chunk', created: 1, model: 'fixture', choices: [{ index: 0, delta, finish_reason: delta.tool_calls ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: usage, completion_tokens: 10, total_tokens: usage + 10 } })}\n\ndata: [DONE]\n\n`);
  };
  const remote = createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    const input = JSON.parse(raw); seen.push(input); const n = ++count;
    if (mode === 'retry' && n === 1) { res.writeHead(503); res.end(JSON.stringify({ error: { message: 'temporarily overloaded fixture-agent-key' } })); return; }
    if (mode === 'steer' && n === 1 || mode === 'resume' && n === 3) { held = () => send(res, { role: 'assistant', content: '当前步骤完成' }); res.on('close', () => { held = undefined; }); return; }
    if (mode === 'budget') { send(res, n <= 65 ? callTool('list_files', {}) : n === 66 ? finish() : { role: 'assistant', content: 'Finished without host caps' }); return; }
    if (mode === 'tokens') {
      const delta = n === 1 ? callTool('list_files', {}) : n === 2
        ? callTool('finish_task', { outcome:'completed', summary:'目录清单已核对', checks:[{label:'目录检查',passed:true,evidence:'list_files 已返回目录清单'}] })
        : { role:'assistant', content:'累计用量已记录，任务继续完成。' };
      send(res, delta, 2000001); return;
    }
    if (mode === 'bad-verify') { send(res, n === 1 ? plan('running') : n === 2 ? finish() : n === 3 ? callTool('finish_task', { outcome:'blocked', summary:'仍有未完成步骤', checks:[{label:'计划未完成', passed:false,evidence:'计划步骤还在运行，宿主拒绝完成声明'}] }) : {role:'assistant',content:'尚未完成'}); return; }
    if (mode === 'unverified') { send(res, n === 1 ? callTool('write_file', { path: 'unverified.txt', content: 'expected-content' }) : { role: 'assistant', content: '没有调用核验工具' }); return; }
    if (mode === 'compaction') {
      if (!input.tools?.length) { summarized++; send(res, { role: 'assistant', content: '## Goal\nContinue the user task.\n## Progress\nRead files.\n## Next Steps\nFinish the answer.' }); return; }
      send(res, n === 1 ? { role: 'assistant', content: '此前处理的详细信息 '.repeat(2000) } : { role: 'assistant', content: '完成答复' }, n === 1 ? 6900 : 40);
      if (n > 4) mode = '';
      return;
    }
    if (mode === 'verify' || mode === 'resume') {
      const called = input.messages.flatMap(m => m.tool_calls || []).map(c => c.function.name);
      const last = input.messages.at(-1);
      let next;
      if (!called.includes('update_plan')) next = plan('running');
      else if (!called.includes('write_file')) next = callTool('write_file', { path: 'proof.txt', content: 'expected-content' }, 'persistent-write-id');
      else if (!called.includes('read_file')) next = callTool('read_file', { path: 'proof.txt' });
      else if (called.filter(n => n === 'update_plan').length < 2) next = plan('completed');
      else if (!called.includes('finish_task')) next = finish();
      else next = { role: 'assistant', content: '已完成实际文件核验。' };
      send(res, next); return;
    }
    send(res, { role: 'assistant', content: '已收到要求并完成回答。' });
  });
  await new Promise(done => remote.listen(0, '127.0.0.1', done));
  process.env.AGENT_BASE_URL = `http://127.0.0.1:${remote.address().port}/v1`;
  const { createApp } = await import('../dist/app.js');
  const { Database } = await import('../dist/database.js');
  let app = await createApp(true), server = app.getHttpAdapter().getInstance();
  const api = async (method, path, payload, auth = cookie) => {
    const response = await server.inject({ method, url: '/api' + path, payload, headers: auth ? { cookie: auth } : {} });
    return { status: response.statusCode, data: response.json(), cookie: response.cookies.map(c => c.name + '=' + c.value).join('; ') };
  };
  let cookie = '';
  const owner = await api('POST', '/auth/register', { email: 'agent@test.example', password: 'Agent-test-2026', name: 'Agent QA' }); cookie = owner.cookie;
  const other = await api('POST', '/auth/register', { email: 'other@test.example', password: 'Agent-test-2026', name: 'Other' }, '');
  const wait = async (id, predicate = v => !['queued','running'].includes(v.status)) => {
    for (let n = 0; n < 500; n++) { const r = await api('GET', '/tasks/' + id); if (predicate(r.data)) return r.data; await delay(30); }
    throw Error('agent wait timeout');
  };
  const start = async name => { mode = name; count = 0; seen = []; held = undefined; const r = await api('POST', '/tasks', { prompt: name + ' acceptance', idempotencyKey: randomUUID() }); assert.equal(r.status, 201); return r.data.id; };
  try {
    await t.test('native transient retry succeeds without retaining prior error or key', async () => {
      const done = await wait(await start('retry')); assert.equal(done.status, 'completed', done.error);
      assert.equal(done.agent_state.retryCount, 1); assert.ok(done.events.some(e => e.type === 'agent_retry'));
      assert.ok(!JSON.stringify(done).includes('fixture-agent-key')); assert.equal(count, 2);
    });
    await t.test('plans, file receipts, readback, timing and host verification are durable', async () => {
      const done = await wait(await start('verify')); assert.equal(done.status, 'completed', done.error);
      assert.equal(done.agent_state.steps[0].status, 'completed'); assert.equal(done.agent_state.verifiedFiles.length, 1);
      assert.equal(done.events.filter(e => e.type === 'tool_receipt' && e.data.status === 'completed').length, 1);
      assert.ok(done.events.filter(e => e.type === 'tool_end').every(e => e.data.durationMs >= 0));
      const read = done.events.find(e => e.type === 'tool_end' && e.data.name === 'read_file');
      assert.match(read.data.output.text, /expected-content/);
      assert.ok(done.events.some(e => e.type === 'file_change' && e.data.change.kind === 'created' && e.data.change.lines.some(l => l.text === 'expected-content')));
      assert.ok(done.events.filter(e => e.type === 'tool_receipt').every(e => !e.data.result));
      assert.equal((await api('GET', `/files/${done.files[0].id}/content`)).data.content, 'expected-content');
    });
    await t.test('steering is queued once, processed by Pi, and isolated to task owner', async () => {
      const id = await start('steer'); await wait(id, () => !!held);
      const body = { prompt: '追加一个检查点', mode: 'steer', idempotencyKey: randomUUID() };
      assert.equal((await api('POST', `/tasks/${id}/steer`, body, other.cookie)).status, 404);
      assert.equal((await api('POST', `/tasks/${id}/steer`, body)).status, 201);
      assert.equal((await api('POST', `/tasks/${id}/steer`, body)).status, 201);
      held(); const done = await wait(id); assert.equal(done.status, 'completed', done.error);
      assert.equal(done.messages.filter(m => m.content === body.prompt).length, 1);
      assert.equal(done.events.filter(e => e.type === 'input_delivered').length, 1);
      assert.equal(done.events.find(e => e.type === 'input_delivered').data.persisted, true);
      assert.ok(JSON.stringify(seen.at(-1)).includes(body.prompt));
    });
    await t.test('cancel then process restart resumes native transcript without repeating successful writes', async () => {
      const id = await start('resume'); await wait(id, () => !!held);
      assert.equal((await api('POST', `/tasks/${id}/cancel`)).status, 201); await wait(id);
      await app.close(); app = await createApp(true); server = app.getHttpAdapter().getInstance();
      const body = { idempotencyKey: randomUUID() };
      assert.equal((await api('POST', `/tasks/${id}/resume`, body, other.cookie)).status, 404);
      assert.equal((await api('POST', `/tasks/${id}/resume`, body)).status, 201);
      assert.equal((await api('POST', `/tasks/${id}/resume`, body)).status, 201);
      const done = await wait(id); assert.equal(done.status, 'completed', done.error); assert.equal(done.files.length, 1);
      assert.equal(done.events.filter(e => e.type === 'tool_start' && e.data.name === 'write_file').length, 1);
      const row = await app.get(Database).one('SELECT session_path FROM tasks WHERE id=$1', [id]);
      assert.match(await readFile(row.session_path, 'utf8'), /persistent-write-id/);
    });
    await t.test('missing completion checks cannot silently mark a tool task complete', async () => {
      const done = await wait(await start('unverified')); assert.equal(done.status, 'blocked'); assert.match(done.error, /核验/);
    });
    await t.test('legacy model/tool budgets do not interrupt a multi-round task', async () => {
      await api('PATCH', '/settings', { agent: { maxTurns: 2, maxTools: 2, autoCompact: false } });
      const done = await wait(await start('budget')); assert.equal(done.status, 'completed', done.error);
      assert.equal(count, 67); assert.equal(done.agent_state.turns, 67); assert.equal(done.agent_state.tools, 66);
      assert.equal('maxTurns' in done.agent_state.policy, false); assert.equal('maxTools' in done.agent_state.policy, false);
      await api('PATCH', '/settings', { agent: { autoCompact: true } });
    });
    await t.test('Pi compacts high usage context and persists a summary before continuing', async () => {
      await api('POST', '/models', { provider: 'openai-completions', model: 'fixture', baseUrl: process.env.AGENT_BASE_URL, apiKey: '', options: { contextWindow: 8192, maxOutputTokens: 1024 } });
      const id = await start('compaction'), done = await wait(id); assert.equal(done.status, 'completed', done.error);
      assert.ok(summarized >= 1); assert.ok(done.agent_state.compactions >= 1);
      const row = await app.get(Database).one('SELECT session_path FROM tasks WHERE id=$1', [id]);
      assert.match(await readFile(row.session_path, 'utf8'), /"type":"compaction"/);
      assert.equal((await api('POST', `/tasks/${id}/messages`, { prompt: 'Continue after compaction', idempotencyKey: randomUUID() })).status, 201);
      assert.equal((await wait(id)).status, 'completed');
      const compactedRequest = seen.find(request => request.tools?.length && JSON.stringify(request.messages).includes('## Progress'));
      assert.ok(compactedRequest, 'model continued with the compacted summary');
      assert.match(JSON.stringify(compactedRequest.messages), /ZELOS_TASK_CHECKPOINT/);
      assert.match(JSON.stringify(compactedRequest.messages), /Continue after compaction/);
      assert.ok(!(await readFile(row.session_path, 'utf8')).includes('ZELOS_TASK_CHECKPOINT'), 'fresh checkpoint must not bloat the native transcript');
    });
    await t.test('unfinished plans reject premature completion and preserve a blocked outcome', async () => {
      const done = await wait(await start('bad-verify')); assert.equal(done.status,'blocked');
      assert.equal(done.agent_state.steps[0].status,'running');
      assert.ok(done.events.some(e => e.type === 'tool_end' && e.data.name === 'finish_task' && e.data.error));
    });
    await t.test('usage above former token budgets preserves tool execution, final answers and accounting', async () => {
      const settings = await api('PATCH','/settings',{agent:{maxTokens:1000,autoCompact:false}});
      assert.equal(settings.status,200); assert.equal('maxTokens' in settings.data.settings.agent,false);
      // Existing accounts may still have a pre-removal budget stored in the database.
      await app.get(Database).query("UPDATE users SET settings=jsonb_set(settings,'{agent,maxTokens}','1000'::jsonb) WHERE id=$1",[owner.data.id]);
      const done=await wait(await start('tokens')); assert.equal(done.status,'completed',done.error);
      assert.equal(done.agent_state.phase,'completed'); assert.equal(done.agent_state.tokens,6000033);
      assert.equal('maxTokens' in done.agent_state.policy,false); assert.equal(count,3);
      assert.equal(done.events.filter(event=>event.type==='usage').length,3);
      assert.ok(done.events.some(event=>event.type==='tool_end' && event.data.name==='list_files' && !event.data.error));
      assert.ok(done.messages.some(message=>message.content==='累计用量已记录，任务继续完成。'));
      const recorded=await app.get(Database).one("SELECT sum(input_tokens+output_tokens+cache_tokens)::int AS total FROM usage_entries WHERE resource_id=$1 AND kind='tokens'",[done.id]);
      assert.equal(recorded.total,6000033);
      assert.ok(!JSON.stringify(seen.map(request=>request.messages)).includes('累计 1000 token'));
    });
  } finally { await app.close(); remote.closeAllConnections(); await new Promise(done => remote.close(done)); await rm(dir, { recursive: true, force: true }); }
});
