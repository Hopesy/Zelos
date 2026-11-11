import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DeviceExecution } from '../dist/device-execution.js';

const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
async function until(check) {
  for (let n = 0; n < 200; n++) { if (check()) return; await new Promise(resolve => setImmediate(resolve)); }
  throw Error('Receipt lifecycle fixture did not reach expected state');
}
function fixture(t) {
  const owner = randomUUID(), device = randomUUID(), workspace = randomUUID();
  const records = new Map(), executions = [], writes = [];
  const db = {
    transaction: async callback=>callback(db),
    one: async (sql, args) => sql.includes('FROM execution_calls') ? records.get(args[0]) : undefined,
    query: async (sql, args) => {
      if (sql.startsWith('INSERT INTO execution_calls')) records.set(args[0], { owner_id: args[1], device_id: args[2], digest: args[5] });
      if (sql.startsWith('UPDATE execution_calls')) {
        const write = deferred(); writes.push(write); await write.promise;
        records.get(args[0]).result = JSON.parse(args[2]);
      }
      return { rows: [] };
    },
  };
  const devices = new DeviceExecution(db);
  devices.target = async () => ({ device_id: device });
  devices.embedded.set(device, {
    execute: async () => { const run = deferred(); executions.push(run); return run.promise; },
    cancel() {}, revokeGrant() {}, close: async () => {},
  });
  t.after(async () => { for (const write of writes) write.resolve(); await devices.onModuleDestroy(); });
  const input = { id: randomUUID(), taskId: randomUUID(), runId: 'receipt', workspaceId: workspace, tool: 'read', args: { path: 'result.txt' } };
  return { devices, owner, input, executions, writes, records };
}

test('old database completion cannot remove a new waiter for the same execution ID', { timeout: 10000 }, async t => {
  const { devices, owner, input, executions, writes } = fixture(t);
  const abort = new AbortController();
  const first = devices.call(owner, input, abort.signal), cancelled = assert.rejects(first, { code: 'EXECUTION_UNCERTAIN' });
  await until(() => executions.length === 1);
  executions[0].resolve({ result: 'durable result' });
  await until(() => writes.length === 1);
  abort.abort(); await cancelled;
  let settled = false;
  const next = devices.call(owner, input).then(value => { settled = true; return value; });
  await until(() => executions.length === 2);
  const current = devices.pending.get(input.id);
  writes[0].resolve(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(devices.pending.get(input.id), current); assert.equal(settled, false);
  executions[1].resolve({ result: 'durable result' });
  await until(() => writes.length === 2); writes[1].resolve();
  assert.equal(await next, 'durable result'); assert.equal(devices.pending.size, 0);
});

test('duplicate results persist once and late cancelled callbacks do not write into a replacement call', { timeout: 10000 }, async t => {
  const { devices, owner, input, executions, writes, records } = fixture(t);
  const abort = new AbortController();
  const first = devices.call(owner, input, abort.signal), cancelled = assert.rejects(first, { code: 'EXECUTION_UNCERTAIN' });
  await until(() => executions.length === 1); abort.abort(); await cancelled;
  const next = devices.call(owner, input);
  await until(() => executions.length === 2);
  executions[0].resolve({ error: { code: 'EXECUTION_UNCERTAIN', message: 'old callback' } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(writes.length, 0);
  const pending = devices.pending.get(input.id);
  executions[1].resolve({ result: 'current receipt' });
  await until(() => writes.length === 1);
  devices.acceptResult(pending, { type: 'result', id: input.id, error: { code: 'TOOL_ERROR', message: 'duplicate receipt' } });
  assert.equal(writes.length, 1);
  writes[0].resolve(); assert.equal(await next, 'current receipt');
  assert.equal(records.get(input.id).result.result, 'current receipt');
  assert.equal(await devices.call(owner, input), 'current receipt');
  assert.equal(executions.length, 2);
});

test('service shutdown rejects new execution before dispatch', async t => {
  const { devices, owner, input, executions } = fixture(t);
  await devices.onModuleDestroy();
  await assert.rejects(devices.call(owner, input), { code: 'EXECUTOR_CLOSED' });
  assert.equal(executions.length, 0);
});
