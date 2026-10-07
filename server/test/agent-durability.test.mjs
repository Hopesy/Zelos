import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { AgentInputs } from '../dist/agent-inputs.js';
import { AgentExecution } from '../dist/agent-execution.js';
import { AgentCheckpoint } from '../dist/agent-checkpoint.js';
import { TasksService } from '../dist/tasks.js';

const policy = { maxTools: 60, maxTurns: 30, maxTokens: 200000, retries: 0, autoCompact: true };
const assistant = { role: 'assistant', content: [{ type: 'text', text: 'ack' }], api: 'openai-completions', provider: 'fixture', model: 'fixture', stopReason: 'stop', timestamp: 1, usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };

test('durable inputs and authoritative checkpoints', { timeout: 60000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-durability-'));
  const pg = new PGlite();
  const db = { query: (sql, args) => pg.query(sql, args), rows: async (sql, args) => (await pg.query(sql, args)).rows, one: async (sql, args) => (await pg.query(sql, args)).rows[0], transaction: operation => pg.transaction(operation) };
  await pg.exec(`
    CREATE TABLE users(id text PRIMARY KEY);
    INSERT INTO users VALUES('owner');
    CREATE TABLE tasks(id text PRIMARY KEY,status text DEFAULT 'running',agent_state jsonb DEFAULT '{}',output text DEFAULT '',error text,updated timestamptz DEFAULT now());
    CREATE TABLE events(id bigserial PRIMARY KEY,task_id text,type text,data jsonb,created timestamptz DEFAULT now());
    CREATE TABLE messages(id text,task_id text,role text,content text);
    CREATE TABLE files(id text,name text,relative_path text,artifact_key text,version integer,content_hash text,device_id text,created timestamptz DEFAULT now(),task_id text,kind text);
    CREATE TABLE integration_jobs(id text,kind text,status text,task_id text,created timestamptz DEFAULT now());
  `);
  const newTask = async () => { const task = { id: randomUUID(), owner_id: 'owner', permission_mode: 'full', prompt: 'Original goal' }; await db.query('INSERT INTO tasks(id) VALUES($1)', [task.id]); return task; };
  const event = (task, type, data) => db.query('INSERT INTO events(task_id,type,data) VALUES($1,$2,$3)', [task.id, type, JSON.stringify(data)]);
  const input = async (task, mode = 'steer') => { const data = { key: randomUUID(), prompt: 'Additional durable instruction', mode }; await event(task, 'agent_input', data); return data; };
  const native = () => SessionManager.create(directory, join(directory, randomUUID()));
  const sessionFor = (manager, offered = []) => ({
    get sessionFile() { return manager.getSessionFile(); }, isStreaming: true, isIdle: true,
    steer: async text => offered.push(['steer', text]), followUp: async text => offered.push(['followUp', text]), clearQueue: () => {},
  });
  const tasksFor = (database, agent) => new TasksService(database, { timeout: 5000 }, agent, {}, {}, {}, { reserve: async () => {}, record: async () => {} }, { notify: async () => {} }, {}, {}, { catalog: () => ({ commands: [] }) });
  try {
    await t.test('long-running tasks and long answers have no retired task-wide cap; user cancellation still works', async t => {
      const task = await newTask(), controller = new AbortController();
      let release, started;
      const entered = new Promise(resolve => { started = resolve; });
      const answer = '长'.repeat(2 * 1024 * 1024 + 1);
      const service = tasksFor(db, { run: async (_task, signal, emit) => {
        await new Promise(resolve => { release = resolve; started(); });
        signal.throwIfAborted();
        await emit('delta', { text: answer });
        return { outcome: 'completed' };
      } });
      t.mock.timers.enable({ apis: ['setTimeout'] });
      try {
        const running = service.execute(task, controller);
        await entered;
        t.mock.timers.tick(24 * 60 * 60 * 1000);
        assert.equal(controller.signal.aborted, false);
        release(); await running;
      } finally { t.mock.timers.reset(); }
      const saved = await db.one('SELECT status,output,error FROM tasks WHERE id=$1', [task.id]);
      assert.equal(saved.status, 'completed'); assert.equal(saved.output, answer); assert.equal(saved.error, null);
      const stopped = await newTask(), stop = new AbortController();
      stop.abort(new Error('用户停止'));
      await tasksFor(db, { run: async (_task, signal) => { signal.throwIfAborted(); } }).execute(stopped, stop);
      const cancelled = await db.one('SELECT status,error FROM tasks WHERE id=$1', [stopped.id]);
      assert.equal(cancelled.status, 'cancelled'); assert.equal(cancelled.error, '用户停止');
    });
    await t.test('memory-only input is not acknowledged; a fresh runtime reconstructs its queue', async () => {
      const task = await newTask(), pending = await input(task), manager = SessionManager.inMemory(directory), offered = [];
      const session = sessionFor(manager, offered), queue = new AgentInputs(db, task.id, session);
      await queue.offer(); await queue.offer(); assert.equal(offered.length, 1);
      manager.appendMessage({ role: 'user', content: offered[0][1], timestamp: 1 });
      await queue.reconcile();
      assert.equal((await db.rows("SELECT * FROM events WHERE task_id=$1 AND type='input_delivered'", [task.id])).length, 0);
      const restarted = new AgentInputs(db, task.id, sessionFor(native(), offered));
      await restarted.offer(true); assert.equal(offered.length, 2); assert.match(offered[1][1], new RegExp(pending.key));
    });
    await t.test('Pi persists the first user input before a reply; recovery acknowledges it without replay', async () => {
      const task = await newTask(); await input(task, 'followUp'); const manager = native(), offered = [];
      const queue = new AgentInputs(db, task.id, sessionFor(manager, offered));
      await queue.offer(); assert.equal(offered[0][0], 'followUp');
      manager.appendMessage({ role: 'user', content: offered[0][1], timestamp: 1 });
      assert.match(await readFile(manager.getSessionFile(), 'utf8'), /补充指令/);
      const reopened = SessionManager.open(manager.getSessionFile());
      const recovery = new AgentInputs(db, task.id, sessionFor(reopened, offered));
      await recovery.offer(true); await recovery.reconcile();
      assert.equal(offered.length, 1); assert.equal(await recovery.next(), undefined);
      const ack = await db.rows("SELECT data FROM events WHERE task_id=$1 AND type='input_delivered'", [task.id]);
      assert.equal(ack.length, 1); assert.equal(ack[0].data.persisted, true); assert.ok(ack[0].data.entryId);
    });
    await t.test('an input accepted during native settlement is drained from the durable outbox', async () => {
      const task = await newTask(), pending = await input(task), manager = native(), offered = [];
      const session = sessionFor(manager, offered); session.isStreaming = false;
      let cleared = 0; session.clearQueue = () => { cleared++; };
      const queue = new AgentInputs(db, task.id, session);
      assert.equal(await queue.offer(), false); assert.equal(offered.length, 0);
      const { text: prompt } = await queue.next(); assert.match(prompt, new RegExp(pending.key)); assert.equal(cleared, 1);
      manager.appendMessage({ role: 'user', content: prompt, timestamp: 1 }); manager.appendMessage(assistant);
      assert.equal(await queue.next(), undefined);
    });
    await t.test('transaction rollback never dispatches an input to Pi', async () => {
      const task = await newTask(); let dispatched = 0;
      const broken = { ...db, transaction: operation => pg.transaction(tx => operation({ query: async (sql, args) => { const result = await tx.query(sql, args); if (sql.includes('INSERT INTO events')) throw Error('injected rollback'); return result; } })) };
      const tasks = tasksFor(broken, { dispatchInputs: async () => { dispatched++; } }); tasks.get = async () => task; tasks.active.set(task.id, {});
      await assert.rejects(tasks.steer('owner', task.id, 'must not reach model', 'steer', randomUUID()), /injected rollback/);
      assert.equal(dispatched, 0); assert.equal((await db.rows('SELECT * FROM events WHERE task_id=$1', [task.id])).length, 0); assert.equal((await db.rows('SELECT * FROM messages WHERE task_id=$1', [task.id])).length, 0);
    });
    await t.test('dispatch failure preserves one accepted input and duplicate submissions do not add messages', async () => {
      const task = await newTask(), key = randomUUID();
      const tasks = tasksFor(db, { dispatchInputs: async () => { assert.equal((await db.rows('SELECT * FROM events WHERE task_id=$1', [task.id])).length, 1); throw Error('session already settled'); } }); tasks.get = async () => task; tasks.active.set(task.id, {});
      assert.deepEqual(await tasks.steer('owner', task.id, 'accepted', 'steer', key), { ok: true, pending: true });
      await tasks.steer('owner', task.id, 'accepted', 'steer', key);
      assert.equal((await db.rows('SELECT * FROM messages WHERE task_id=$1', [task.id])).length, 1);
      const queue = new AgentInputs(db, task.id, sessionFor(native())); assert.match((await queue.next()).text, new RegExp(key));
    });
    await t.test('terminal-state transaction requeues an already accepted late input', async () => {
      const task = await newTask();
      const tasks = tasksFor(db, { run: async () => { await input(task); return { outcome: 'completed' }; } });
      await tasks.execute(task, new AbortController());
      const stored = await db.one('SELECT * FROM tasks WHERE id=$1', [task.id]);
      assert.equal(stored.status, 'queued', stored.error); assert.equal(stored.agent_state.resume, true);
    });
    await t.test('checkpoint uses latest real versions and receipts, redacts values, and paginates', async () => {
      const task = await newTask(), execution = new AgentExecution(db, task, policy, async () => {}, () => {});
      execution.state.goal = 'GOAL_START' + 'g'.repeat(4500) + 'GOAL_TAIL';
      execution.state.steps = [{ id: 'proof', title: 'Check output', status: 'completed', evidence: 'e'.repeat(900) + 'EVIDENCE_TAIL' }];
      execution.state.verifiedFiles = [{ id: 'latest', name: 'report.txt', size: 10 }];
      await db.query("INSERT INTO files(id,name,relative_path,artifact_key,version,content_hash,task_id,kind) VALUES('old','report.txt','report.txt','report',1,'old-hash',$1,'artifact'),('latest','report.txt','report.txt','report',2,'new-hash',$1,'artifact')", [task.id]);
      for (let i = 0; i < 24; i++) await event(task, 'tool_receipt', { key: 'write:' + i, name: 'write_file', runId: 'past', status: i === 0 ? 'started' : 'completed', result: 'RAW_RESULT_MUST_NOT_APPEAR' });
      await event(task, 'tool_receipt', { key: 'write:1', name: 'write_file', runId: 'past', status: 'failed' });
      const pending = await input(task); await db.query("UPDATE events SET data=jsonb_set(data,'{prompt}',to_jsonb($2::text)) WHERE task_id=$1 AND type='agent_input'", [task.id, 'Use secret"with\\escape']);
      await event(task, 'input_delivered', { key: pending.key, entryId: 'fixture-persisted' });
      const checkpoint = new AgentCheckpoint(db, task.id, execution, ['secret"with\\escape'], 8192);
      const full = await checkpoint.read(); assert.equal(full.artifactTotal, 1); assert.equal(full.receiptTotal, 24); assert.equal(full.uncertainReceipts, 1);
      assert.equal('budget' in full,false); assert.equal(full.usage.tokens,execution.state.tokens);
      await assert.rejects(execution.controls().find(tool => tool.name === 'finish_task').execute('finish', { outcome: 'completed', summary: 'done', checks: [{ passed: true, label: 'fixture', evidence: 'fixture' }] }), /回执未确认/);
      assert.deepEqual(full.artifacts.map(f => [f.id, f.version, f.verified]), [['latest', 2, true]]);
      assert.equal(full.receipts[0].status, 'started'); assert.equal(full.nextOffset, 20); assert.equal((await checkpoint.read(20)).receipts.length, 4);
      assert.equal((await checkpoint.read(20)).artifactTotal, null, 'an empty page cannot claim no artifacts exist');
      assert.ok((await checkpoint.read(0, 4000)).goal.endsWith('GOAL_TAIL')); assert.equal(full.inputs[0].key, pending.key); assert.match(full.inputs[0].prompt, /REDACTED/);
      const toolResult = await checkpoint.tool().execute('read-state', {}); assert.match(toolResult.content[0].text, /EVIDENCE_TAIL/); assert.ok(!toolResult.content[0].text.includes('RAW_RESULT'));
      const hook = checkpoint.extension().handlers.get('context')[0];
      const original = [{ role: 'user', content: 'Compacted summary omits the artifact', timestamp: 1 }];
      const transformed = await hook({ messages: original }); assert.equal(original.length, 1); assert.equal(transformed.messages.length, 2);
      const text = transformed.messages[1].content; const snapshot = JSON.parse(text.slice(text.indexOf('\n') + 1));
      assert.ok(snapshot.goal.startsWith('GOAL_START')); assert.equal(snapshot.totals.uncertainReceipts, 1); assert.ok(text.length < 2200); assert.equal(transformed.messages[1].display, false);
      await event(task, 'tool_receipt', { key: 'write:0', name: 'write_file', status: 'completed', runId: 'past' });
      assert.equal((await checkpoint.read()).uncertainReceipts, 0);
      await db.query("UPDATE events SET data=jsonb_set(data,'{prompt}',to_jsonb($2::text)) WHERE task_id=$1 AND type='agent_input'", [task.id, 'x'.repeat(4100) + 'INPUT_TAIL']);
      const excerpt = (await checkpoint.read()).inputs[0]; assert.equal(excerpt.nextInputOffset, 400); assert.equal(excerpt.prompt.length, 400);
      const tail = JSON.parse((await checkpoint.tool().execute('input-tail', { inputKey: pending.key, inputOffset: 4000 })).content[0].text);
      assert.ok(tail.prompt.endsWith('INPUT_TAIL')); assert.equal(tail.nextInputOffset, null);
    });
    await t.test('checkpoint remains bounded with maximum-length steps and a question', async () => {
      const task = await newTask(), execution = new AgentExecution(db, task, policy, async () => {}, () => {});
      execution.state.goal = 'g'.repeat(10000); execution.state.request = 'q'.repeat(10000);
      execution.state.steps = Array.from({ length: 12 }, (_, index) => ({ id: String(index).padStart(50, 'x'), title: 't'.repeat(200), evidence: 'e'.repeat(1000), status: 'completed' }));
      execution.state.question = { id: randomUUID(), title: 'q'.repeat(1200), options: [] };
      const text = await new AgentCheckpoint(db, task.id, execution, [], 8192).context();
      const snapshot = JSON.parse(text.slice(text.indexOf('\n') + 1));
      assert.ok(text.length < 2200); assert.equal(snapshot.totals.steps, 12); assert.ok(snapshot.steps.length < 12); assert.match(snapshot.more, /不完整/);
    });
    await t.test('failed checkpoint context latches a host stop even if Pi swallows its exception', async () => {
      const task = await newTask(); let effects = 0, aborted = 0;
      const execution = new AgentExecution(db, task, policy, async () => {}, () => { aborted++; });
      const checkpoint = new AgentCheckpoint({ rows: async () => { throw Error('unavailable'); } }, task.id, execution, [], 64000);
      await assert.rejects(checkpoint.extension().handlers.get('context')[0]({ messages: [] }), /检查点/);
      await assert.rejects(execution.wrap({ name: 'write_file', execute: async () => { effects++; } }).execute('call', {}));
      assert.equal(effects, 0); assert.ok(aborted > 0); assert.equal(execution.state.phase, 'halted');
    });
  } finally {
    await pg.close();
    const inside = relative(resolve(tmpdir()), resolve(directory)); assert.ok(inside.startsWith('zelos-durability-') && !inside.startsWith('..') && !isAbsolute(inside));
    await rm(directory, { recursive: true, force: true });
  }
});
