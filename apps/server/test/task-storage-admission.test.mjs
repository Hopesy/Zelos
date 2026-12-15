import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { SqliteDatabase } from '../dist/sqlite-database.mjs';
import { AgentLimits } from '../dist/agent-limits.js';
import { TasksService } from '../dist/tasks.js';
import { taskStorageAdmission, deferTaskForStorage, storageQueueRecheckMs } from '../dist/task-storage-admission.js';

async function fixture(t) {
  assert.ok(process.env.ZELOS_TEST_TEMP);
  const root = await mkdtemp(join(process.env.ZELOS_TEST_TEMP, 'queue-'));
  await mkdir(join(root, 'state'));
  await writeFile(join(root, 'state/layout.json'), JSON.stringify({ version: 3, scope: 'accounts' }));
  const sqlite = new SqliteDatabase(join(root, 'test.sqlite'));
  await sqlite.exec('SET LOCAL search_path TO public');
  const db = { transaction: callback => sqlite.transaction(callback), query: (...args) => sqlite.query(...args), rows: async (...args) => (await sqlite.query(...args)).rows, one: async (...args) => (await sqlite.query(...args)).rows[0] };
  await db.query("INSERT INTO users(id,email,name,password_hash) VALUES('a','a@fixture.test','A','hash'),('b','b@fixture.test','B','hash')");
  for (const [id, owner, state] of [['queued-a', 'a', 'queued'], ['queued-b', 'b', 'queued'], ['failed', 'a', 'failed'], ['cancelled', 'a', 'cancelled']]) {
    await db.query('INSERT INTO tasks(id,owner_id,title,prompt,status) VALUES($1,$2,$1,\'fixture\',$3)', [id, owner, state]);
  }
  const normal = { storage: { budget: { volume: { reserveMiB: 1, warningMiB: 2, resumeMiB: 3 } } } };
  const set = value => writeFile(join(root, 'settings.json'), JSON.stringify(value));
  await set(normal);
  const disk = await statfs(root, { bigint: true }), freeMiB = Number(disk.bavail * disk.bsize / 1048576n);
  const pressure = { storage: { budget: { volume: { reserveMiB: freeMiB + 1024, warningMiB: freeMiB + 2048, resumeMiB: freeMiB + 3072 } } } };
  t.after(async () => { await sqlite.close(); await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  return { root, db, set, normal, pressure };
}

test('queued admission persists bounded reasons, rechecks actual storage and leaves terminal tasks untouched', async t => {
  const f = await fixture(t); await f.set(f.pressure);
  const refusal = await taskStorageAdmission(f.root, 'a');
  assert.equal(refusal.code, 'STORAGE_BUDGET_EXCEEDED');
  assert.equal(refusal.pressure.recovery.conditions[0].action, 'release-space');
  for (let n = 0; n < 3; n++) await f.db.transaction(tx => deferTaskForStorage(tx, { id: 'queued-a', owner_id: 'a' }, refusal, 1000 + n));
  const held = await f.db.one('SELECT status,agent_state FROM tasks WHERE id=\'queued-a\'');
  assert.equal(held.status, 'queued'); assert.equal(held.agent_state.storageWait.since, 1000);
  assert.equal(held.agent_state.storageWait.retryAt, 1002 + storageQueueRecheckMs);
  assert.equal(Number((await f.db.one("SELECT COUNT(*) AS n FROM events WHERE task_id='queued-a'")).n), 1);
  for (const id of ['failed', 'cancelled']) assert.equal(await f.db.transaction(tx => deferTaskForStorage(tx, { id, owner_id: 'a' }, refusal)), false);
  assert.equal(await f.db.transaction(tx => deferTaskForStorage(tx, { id: 'queued-b', owner_id: 'a' }, refusal)), false);
  await f.set(f.normal); assert.equal(await taskStorageAdmission(f.root, 'a'), null);
  assert.ok(!JSON.stringify(held).includes(f.root));
});

function scheduler(f, executed = []) {
  const service = Object.create(TasksService.prototype);
  const agentLimits = new AgentLimits(f.root, 4);
  Object.assign(service, { db: f.db, config: { dataDir: f.root, agentLimits, get concurrency() { return agentLimits.global; }, subtaskConcurrency: 4 }, active: new Map(), closing: false, recoveryAt: Date.now() + 60000,
    attempts: { claim: async () => undefined }, execute: async task => { executed.push(task.id); await f.db.query("UPDATE tasks SET status='completed' WHERE id=$1", [task.id]); } });
  return service;
}

test('production poll bounds a full-volume backlog and cancellation wins a late refusal', async t => {
  const f = await fixture(t); await f.set(f.pressure);
  for(let n=0;n<40;n++)await f.db.query("INSERT INTO tasks(id,owner_id,title,prompt,status) VALUES($1,'a','backlog','fixture','queued')",['backlog-'+n]);
  const service=scheduler(f);await service.tick();
  assert.equal(Number((await f.db.one("SELECT COUNT(*) AS n FROM tasks WHERE agent_state->'storageWait'->>'status'='waiting'")).n),32);
  await service.tick();
  assert.equal(Number((await f.db.one("SELECT COUNT(*) AS n FROM tasks WHERE agent_state->'storageWait'->>'status'='waiting'")).n),42);
  const refusal=await taskStorageAdmission(f.root,'a');
  await f.db.query("UPDATE tasks SET stop_requested_at=now() WHERE id='queued-a'");
  const before=await f.db.one("SELECT agent_state FROM tasks WHERE id='queued-a'");
  assert.equal(await f.db.transaction(tx=>deferTaskForStorage(tx,{id:'queued-a',owner_id:'a'},refusal)),false);
  assert.deepEqual(await f.db.one("SELECT agent_state FROM tasks WHERE id='queued-a'"),before);
});

test('production poll keeps capacity-blocked work queued, survives a new scheduler and starts only after recovery', async t => {
  const f = await fixture(t); await f.set(f.pressure);
  const executed = [];
  let service = scheduler(f, executed); await service.tick();
  assert.deepEqual(executed, []);
  assert.deepEqual((await f.db.rows("SELECT status FROM tasks WHERE id IN ('queued-a','queued-b')")).map(t => t.status), ['queued', 'queued']);
  assert.equal(Number((await f.db.one('SELECT COUNT(*) AS n FROM task_attempts')).n), 0);
  await f.db.query("UPDATE tasks SET status='cancelled',stop_requested_at=now() WHERE id='queued-b'");
  service = scheduler(f, executed); await service.tick(); assert.deepEqual(executed, []);
  await f.set(f.normal);
  await f.db.query("UPDATE tasks SET agent_state=jsonb_set(agent_state,'{storageWait,retryAt}','0') WHERE id='queued-a'");
  await service.tick(); await Promise.all([...service.active.values()].map(value => value.done));
  assert.deepEqual(executed, ['queued-a']);
  const recovered = await f.db.one("SELECT status,error,agent_state FROM tasks WHERE id='queued-a'");
  assert.equal(recovered.status, 'completed'); assert.equal(recovered.error, null); assert.equal(recovered.agent_state.storageWait, undefined);
  assert.equal((await f.db.one("SELECT status FROM tasks WHERE id='failed'")).status, 'failed');
  assert.equal((await f.db.one("SELECT status FROM tasks WHERE id='queued-b'")).status, 'cancelled');
});
