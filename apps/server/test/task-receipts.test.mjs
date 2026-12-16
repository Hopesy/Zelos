import test from 'node:test';
import { answerTitleRequest } from './helpers/model-title-fixture.mjs';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID, createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { AgentExecution } from '../dist/agent-execution.js';
import { permissionDigest } from '../dist/tool-permissions.js';

const policy = { maxTools: 60, maxTurns: 30, maxTokens: 200000, retries: 0, autoCompact: true };
test('receipt reconciliation preserves evidence and restores tasks without replaying effects', { timeout: 90000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-receipts-'));
  Object.assign(process.env, { DATA_DIR: directory, DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true', AGENT_PROVIDER: 'openai-completions', AGENT_MODEL: 'fixture', AGENT_API_KEY: 'receipt-fixture-key', AGENT_HEADERS_JSON: '{}', AGENT_CONCURRENCY: '1', ENCRYPTION_KEY: Buffer.alloc(32, 12).toString('base64') });
  let mode = 'initial', requests = [], calls = 0;
  const args = { path: 'receipt-proof.txt', content: 'actual persistent effect' };
  const tool = (name, input, id = randomUUID()) => ({ role: 'assistant', tool_calls: [{ index: 0, id, type: 'function', function: { name, arguments: JSON.stringify(input) } }] });
  const model = createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw); if (answerTitleRequest(body, res)) return;
    requests.push(body); const n = ++calls;
    let delta = { role: 'assistant', content: '已完成核对' };
    if (mode === 'initial' && n === 1) delta = tool('write', args, 'same-write-id');
    if (mode === 'recovered') {
      if (n === 1) delta = tool('write', args, 'same-write-id');
      if (n === 2) delta = tool('read_file', { path: args.path });
      if (n === 3) delta = tool('finish_task', { outcome: 'completed', summary: '已回读核对文件', checks: [{ label: '实际内容', passed: true, evidence: 'read_file 返回 actual persistent effect' }] });
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end(`data: ${JSON.stringify({ id: randomUUID(), object: 'chat.completion.chunk', created: 1, model: 'fixture', choices: [{ index: 0, delta, finish_reason: delta.tool_calls ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 40, completion_tokens: 10, total_tokens: 50 } })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise(done => model.listen(0, '127.0.0.1', done));
  process.env.AGENT_BASE_URL = `http://127.0.0.1:${model.address().port}/v1`;
  const { createApp } = await import('../dist/app.js'), { Database } = await import('../dist/database.js'), { TasksService } = await import('../dist/tasks.js');
  let app, http, db;
  const api = async (method, path, body, cookie) => { const response = await http.inject({ method, url: '/api' + path, payload: body, headers: cookie ? { cookie } : {} }); return { status: response.statusCode, body: response.json(), cookie: response.cookies.map(c => `${c.name}=${c.value}`).join('; ') }; };
  const wait = async id => { for (let n = 0; n < 600; n++) { const task = await db.one('SELECT * FROM tasks WHERE id=$1', [id]); if (!['queued', 'running'].includes(task.status)) return task; await delay(25); } throw Error('task timed out'); };
  let owner, other;
  const seed = async (status = 'failed') => {
    const id = randomUUID();
    await db.query("INSERT INTO tasks(id,owner_id,title,prompt,status,permission_mode,agent_state) VALUES($1,$2,'Receipt fixture','Inspect existing effects',$3,'full',$4)", [id, owner.body.id, status, JSON.stringify({ goal: 'Inspect existing effects', steps: [], phase: 'halted', outcome: 'completed', verifiedFiles: [{ id: 'old' }] })]);
    return id;
  };
  const receipt = async (id, name = 'write_file', input = args, key = randomUUID()) => {
    const data = { key: `${name}:${key}`, name, runId: 'prior-run', status: 'started', digest: createHash('sha256').update(JSON.stringify(input)).digest('hex'), intentDigest: permissionDigest(input), result: 'PRIVATE_RESULT_NOT_FOR_API' };
    await db.query("INSERT INTO events(task_id,type,data) VALUES($1,'tool_start',$2)", [id, JSON.stringify({ id: key, name, runId: data.runId, executionTarget: 'desktop', input: { text: JSON.stringify(input) } })]);
    const row = await db.one("INSERT INTO events(task_id,type,data) VALUES($1,'tool_receipt',$2) RETURNING id", [id, JSON.stringify(data)]);
    return { eventId: String(row.id), ...data };
  };
  const decide = (row, outcome = 'applied', note = '已读取实际文件，确认结果。') => ({ receiptId: row.eventId, outcome, note, idempotencyKey: randomUUID() });
  const resolveReceipt = (id, value, cookie = owner.cookie) => api('POST', `/tasks/${id}/receipts/resolve`, value, cookie);
  const emitFor = id => async (type, data) => { await db.query('INSERT INTO events(task_id,type,data) VALUES($1,$2,$3)', [id, type, JSON.stringify(data)]); };
  try {
    app = await createApp(true); http = app.getHttpAdapter().getInstance(); db = app.get(Database);
    owner = await api('POST', '/auth/register', { email: 'receipt-owner@test.example', name: 'Receipt', password: randomUUID() });
    other = await api('POST', '/auth/register', { email: 'receipt-other@test.example', name: 'Other', password: randomUUID() });
    await t.test('list and decision require ownership, valid evidence, and a settled task', async () => {
      const id = await seed(), row = await receipt(id);
      assert.equal((await api('GET', `/tasks/${id}/receipts`, undefined, other.cookie)).status, 404);
      assert.equal((await resolveReceipt(id, decide(row), other.cookie)).status, 404);
      const page = await api('GET', `/tasks/${id}/receipts`, undefined, owner.cookie);
      assert.equal(page.status, 200); assert.equal(page.body.pending, 1); assert.equal(page.body.items[0].target, 'desktop'); assert.ok(!JSON.stringify(page.body).includes('PRIVATE_RESULT'));
      assert.match(page.body.items[0].input.text, /receipt-proof/);
      for (const value of [{ ...decide(row), note: '  ' }, { ...decide(row), outcome: 'unknown' }, { ...decide(row), receiptId: '9999999999999999999' }, { ...decide(row), receiptId: 'bad' }]) assert.equal((await resolveReceipt(id, value)).status, 400);
      for (const status of ['queued', 'running']) {
        // Keep synthetic queued fixtures out of the scheduler by holding its poll.
        const tasks = app.get(TasksService); const original = tasks.tick; tasks.tick = async () => {};
        await tasks.pollTask;
        try { await db.query('UPDATE tasks SET status=$2 WHERE id=$1', [id, status]); assert.equal((await resolveReceipt(id, decide(row))).status, 409); }
        finally { await db.query("UPDATE tasks SET status='failed' WHERE id=$1", [id]); tasks.tick = original; }
      }
      assert.equal((await api('GET', `/tasks/${id}/receipts?offset=-1`, undefined, owner.cookie)).status, 400);
    });
    await t.test('CLI tree receipts keep equal tool IDs separate and route a nested decision by event ID',async()=>{
      const { TaskReceipts }=await import('../dist/task-receipts.js');
      const service=app.get(TaskReceipts),root=await seed(),child=await seed(),leaf=await seed();
      await db.query('UPDATE tasks SET parent_task_id=$2 WHERE id=$1',[child,root]);
      await db.query('UPDATE tasks SET parent_task_id=$2 WHERE id=$1',[leaf,child]);
      const first=await receipt(root,'write_file',{path:'root.txt'},'same');
      const second=await receipt(leaf,'write_file',{path:'leaf.txt'},'same');
      const pending=await service.pendingTree(owner.body.id,root);
      assert.deepEqual(pending.map(r=>[r.task_id,r.eventId]),[[leaf,second.eventId],[root,first.eventId]]);
      assert.match(pending[0].input.text,/leaf.txt/);
      assert.doesNotMatch(JSON.stringify(pending),/PRIVATE_RESULT/);
      assert.deepEqual(await service.pendingTree(other.body.id,root),[]);
      await service.resolve(owner.body.id,pending[0].task_id,decide(second));
      assert.deepEqual((await service.pendingTree(owner.body.id,root)).map(r=>r.eventId),[first.eventId]);
    });
    await t.test('concurrent identical decisions append one record, preserve history, and never execute a tool', async () => {
      const id = await seed(), row = await receipt(id), value = decide(row, 'applied', '已确认 "文件" 内容，保留原始回执。'), before = requests.length;
      const results = await Promise.all([resolveReceipt(id, value), resolveReceipt(id, value)]);
      assert.ok(results.every(r => r.status === 201), JSON.stringify(results)); assert.equal(results.filter(r => r.body.duplicate).length, 1);
      assert.equal(requests.length, before);
      const saved = await db.rows("SELECT data FROM events WHERE task_id=$1 AND type='tool_receipt' ORDER BY id", [id]);
      assert.deepEqual(saved.map(r => r.data.status), ['started', 'resolved']); assert.equal(saved[1].data.result, undefined); assert.equal(saved[1].data.resolution.note, value.note);
      const task = await db.one('SELECT * FROM tasks WHERE id=$1', [id]); assert.equal(task.status, 'blocked'); assert.equal(task.agent_state.outcome, undefined); assert.equal(task.agent_state.verifiedFiles, undefined);
      assert.equal((await resolveReceipt(id, { ...value, note: 'changed' })).status, 409);
      assert.equal((await resolveReceipt(id, decide(row, 'not_applied'))).status, 409);
    });
    await t.test('conflicting decisions and updated receipt versions cannot overwrite newer evidence', async () => {
      const id = await seed(), row = await receipt(id);
      const results = await Promise.all([resolveReceipt(id, decide(row)), resolveReceipt(id, decide(row, 'not_applied'))]);
      assert.deepEqual(results.map(r => r.status).sort(), [201, 409]);
      const stale = await receipt(id); await emitFor(id)('tool_receipt', { ...stale, status: 'completed', result: { content: [] } });
      assert.equal((await resolveReceipt(id, decide(stale))).status, 409);
    });
    await t.test('waiting questions remain answerable when an older receipt is reconciled', async () => {
      const id = await seed('waiting'), row = await receipt(id), question = { id: randomUUID(), title: 'Which file?', options: ['A', 'B'] };
      await db.query('UPDATE tasks SET agent_state=$2 WHERE id=$1', [id, JSON.stringify({ outcome: 'waiting', phase: 'waiting', question, checks: [{ passed: true }] })]);
      assert.equal((await resolveReceipt(id, decide(row))).status, 201);
      const task = await db.one('SELECT * FROM tasks WHERE id=$1', [id]); assert.equal(task.status, 'waiting'); assert.equal(task.agent_state.outcome, 'waiting'); assert.deepEqual(task.agent_state.question, question); assert.equal(task.agent_state.checks, undefined);
    });
    await t.test('the page prioritizes pending operations and paginates review history', async () => {
      const id = await seed(); for (let i = 0; i < 23; i++) await receipt(id, 'write_file', { path: `file-${i}`, content: 'value' });
      const first = (await api('GET', `/tasks/${id}/receipts`, undefined, owner.cookie)).body;
      assert.equal(first.items.length, 20); assert.equal(first.pending, 23); assert.equal(first.nextOffset, 20);
      const second = (await api('GET', `/tasks/${id}/receipts?offset=20`, undefined, owner.cookie)).body;
      assert.equal(second.items.length, 3); assert.equal(second.total, 23); assert.equal(second.nextOffset, null);
    });
    await t.test('a new call ID and reordered arguments cannot replay an unresolved operation', async () => {
      const id = await seed(); await receipt(id);
      let effects = 0;
      const execution = new AgentExecution(db, { id, owner_id: owner.body.id, permission_mode: 'full' }, policy, emitFor(id), () => {});
      await assert.rejects(execution.wrap({ name: 'write_file', execute: async () => { effects++; } }).execute('different-id', { content: args.content, path: args.path }), /不能更换调用 ID/);
      assert.equal(effects, 0);
    });
    await t.test('confirming non-execution retires the old ID; a new call still obeys normal permissions', async () => {
      const id = await seed(), row = await receipt(id); assert.equal((await resolveReceipt(id, decide(row, 'not_applied', '已检查目标目录，确认没有发生写入。'))).status, 201);
      let effects = 0;
      const task = { id, owner_id: owner.body.id, permission_mode: 'full' };
      const execution = new AgentExecution(db, task, policy, emitFor(id), () => {});
      const wrapped = execution.wrap({ name: 'write_file', execute: async () => { effects++; return { content: [{ type: 'text', text: 'written' }], details: {} }; } });
      await assert.rejects(wrapped.execute(row.key.slice('write_file:'.length), args), /旧调用 ID 不能复用/); assert.equal(effects, 0);
      await wrapped.execute('fresh-id', args); assert.equal(effects, 1);
      const permissionId = await seed(), pending = await receipt(permissionId, 'mcp_call', { serverId: 'fixture', tool: 'write', arguments: {} });
      assert.equal((await resolveReceipt(permissionId, decide(pending, 'not_applied'))).status, 201);
      const guarded = new AgentExecution(db, { id: permissionId, owner_id: owner.body.id, permission_mode: 'default' }, policy, emitFor(permissionId), () => {});
      await guarded.wrap({ name: 'mcp_call', execute: async () => { effects++; } }).execute('fresh-mcp', { serverId: 'fixture', tool: 'write', arguments: {} });
      assert.equal(guarded.state.outcome, 'waiting'); assert.equal(guarded.state.question.kind, 'permission'); assert.equal(effects, 1);
    });
    await t.test('partial effects preserve evidence and prevent replay while leaving completion false', async () => {
      const id=await seed(),row=await receipt(id),note='已生成 13 个响应文件，尚无合并草稿；保留已有响应，仅继续未完成的合并。';
      assert.equal((await resolveReceipt(id,decide(row,'partially_applied',note))).status,201);
      const task=await db.one('SELECT * FROM tasks WHERE id=$1',[id]);assert.equal(task.status,'blocked');
      task.agent_state={...task.agent_state,resume:true};let effects=0;
      const execution=new AgentExecution(db,task,policy,emitFor(id),()=>{});
      const wrapped=execution.wrap({name:'write_file',execute:async()=>{effects++;return {content:[]};}});
      for(const callId of [row.key.slice('write_file:'.length),'new-id-same-operation']){
        const output=await wrapped.execute(callId,args),text=JSON.stringify(output);
        assert.match(text,/部分生效/);assert.match(text,/complete.*false/);assert.match(text,/13/);
      }
      assert.equal(effects,0);
    });
    await t.test('a state save failure before execution does not leave a false started receipt', async () => {
      const id = await seed(); let effects = 0;
      const broken = { one: db.one.bind(db), rows: db.rows.bind(db), query: async () => { throw Error('save unavailable'); } };
      const execution = new AgentExecution(broken, { id, owner_id: owner.body.id, permission_mode: 'full' }, policy, emitFor(id), () => {});
      await assert.rejects(execution.wrap({ name: 'write_file', execute: async () => { effects++; } }).execute('no-effect', args), /save unavailable/);
      assert.equal(effects, 0); assert.equal((await db.rows("SELECT id FROM events WHERE task_id=$1 AND type='tool_receipt'", [id])).length, 0);
    });
    await t.test('a plain-text response cannot bypass an unresolved receipt on resume', async () => {
      const id = await seed(); await receipt(id); mode = 'text'; calls = 0;
      assert.equal((await api('POST', `/tasks/${id}/resume`, { idempotencyKey: randomUUID() }, owner.cookie)).status, 201);
      const task = await wait(id); assert.equal(task.status, 'blocked'); assert.match(task.error, /操作结果需要核对/);
    });
    await t.test('a decision racing resume either commits before the run or is rejected until it settles', async () => {
      const id = await seed(), row = await receipt(id); mode = 'text'; calls = 0;
      const [decision, resumed] = await Promise.all([resolveReceipt(id, decide(row)), api('POST', `/tasks/${id}/resume`, { idempotencyKey: randomUUID() }, owner.cookie)]);
      assert.equal(resumed.status, 201); assert.ok([201, 409].includes(decision.status));
      const final = await wait(id);
      assert.equal(final.status, decision.status === 201 ? 'completed' : 'blocked');
      assert.equal((await db.rows("SELECT id FROM events WHERE task_id=$1 AND type='tool_receipt' AND data->>'status'='completed'", [id])).length, 0);
    });
    await t.test('actual Pi write, lost completion receipt, manual review, restart and resume apply the effect once', async () => {
      mode = 'initial'; calls = 0; requests = [];
      const tasks = app.get(TasksService), original = tasks.event; let failedOnce = false;
      tasks.event = async function (id, type, data) { if (!failedOnce && type === 'tool_receipt' && data.name === 'write' && data.status === 'completed') { failedOnce = true; throw Error('injected completed receipt loss'); } return original.call(this, id, type, data); };
      const created = await api('POST', '/tasks', { prompt: 'Write a proof file', permissionMode: 'full', idempotencyKey: randomUUID() }, owner.cookie);
      const failed = await wait(created.body.id); tasks.event = original;
      assert.equal(failed.status, 'failed'); const id = failed.id;
      const before = (await api('GET', `/tasks/${id}`, undefined, owner.cookie)).body; assert.equal(before.files.length, 1);
      const record = (await api('GET', `/tasks/${id}/receipts`, undefined, owner.cookie)).body.items[0];
      assert.equal((await resolveReceipt(id, decide(record, 'applied', 'real-file-confirmation: 文件内容确认为 actual persistent effect'))).status, 201);
      await app.close(); app = await createApp(true); http = app.getHttpAdapter().getInstance(); db = app.get(Database);
      const recovered = (await api('GET', `/tasks/${id}/receipts`, undefined, owner.cookie)).body; assert.equal(recovered.pending, 0); assert.equal(recovered.items[0].resolution.outcome, 'applied');
      mode = 'recovered'; calls = 0; requests = [];
      assert.equal((await api('POST', `/tasks/${id}/resume`, { idempotencyKey: randomUUID() }, owner.cookie)).status, 201);
      assert.equal((await wait(id)).status, 'completed');
      const done = (await api('GET', `/tasks/${id}`, undefined, owner.cookie)).body;
      assert.equal(done.files.length, 1); assert.equal(done.files[0].id, before.files[0].id);
      assert.equal(done.events.filter(e => e.type === 'file_change').length, 1); assert.ok(JSON.stringify(requests).includes('real-file-confirmation'));
      assert.ok(done.events.some(e => e.type === 'tool_end' && JSON.stringify(e.data.output).includes('用户人工核对')));
    });
  } finally {
    if (app) await app.close(); model.closeAllConnections(); await new Promise(done => model.close(done));
    const inside = relative(resolve(tmpdir()), resolve(directory)); assert.ok(inside.startsWith('zelos-receipts-') && !inside.startsWith('..') && !isAbsolute(inside));
    await rm(directory, { recursive: true, force: true });
  }
});
