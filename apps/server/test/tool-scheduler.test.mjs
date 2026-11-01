import test from 'node:test';
import assert from 'node:assert/strict';
import { AgentExecution } from '../dist/agent-execution.js';
import { ToolScheduler, isReadOnlyTool } from '../dist/tool-scheduler.js';
import { Type } from 'typebox';

test('bounded scheduler removes cancelled waiters and keeps capacity until active cleanup settles', async () => {
  const scheduler = new ToolScheduler({ concurrency: 2, maxQueued: 2 });
  const active = new AbortController(), cancelled = new AbortController();
  let release, started = [];
  const held = new Promise(resolve => { release = resolve; });
  const first = scheduler.run(true, async () => { started.push('first'); await held; }, active.signal);
  const second = scheduler.run(true, async () => { started.push('second'); await held; });
  const waiting = scheduler.run(false, async () => started.push('cancelled'), cancelled.signal);
  const rejected = assert.rejects(waiting, { name: 'AbortError' });
  const last = scheduler.run(true, async () => started.push('last'));
  try {
    await assert.rejects(scheduler.run(true, async () => started.push('overflow')), { code: 'EXECUTOR_BUSY' });
    assert.equal(scheduler.running, 2); assert.equal(scheduler.waiting, 2);
    cancelled.abort(); await rejected;
    assert.equal(scheduler.waiting, 1);
    active.abort(); await new Promise(resolve => setImmediate(resolve));
    assert.equal(scheduler.running, 2, 'running work owns capacity until it returns after cleanup');
    assert.deepEqual(started, ['first', 'second']);
  } finally { release(); await Promise.all([first, second, last]); }
  assert.deepEqual(started, ['first', 'second', 'last']);
  assert.equal(scheduler.running, 0); assert.equal(scheduler.waiting, 0);
});

test('cancelling a queued writer releases following reads without waiting for earlier reads', async () => {
  const scheduler = new ToolScheduler(), controller = new AbortController();
  let release;
  const first = scheduler.run(true, () => new Promise(resolve => { release = resolve; }));
  const writer = scheduler.run(false, async () => assert.fail('cancelled writer executed'), controller.signal);
  const rejected = assert.rejects(writer, { name: 'AbortError' });
  const next = scheduler.run(true, async () => 'responsive');
  try { controller.abort(); await rejected; assert.equal(await next, 'responsive'); }
  finally { release(); await first; }
});

test('zero queue capacity allows immediate admission and validates capacity settings', async () => {
  for (const options of [{ concurrency: 0 }, { concurrency: NaN }, { concurrency: 1.5 }, { maxQueued: -1 }]) assert.throws(() => new ToolScheduler(options));
  const scheduler = new ToolScheduler({ concurrency: 1, maxQueued: 0 });
  const first = scheduler.run(true, async () => 'first');
  await assert.rejects(scheduler.run(true, async () => 'overflow'), { code: 'EXECUTOR_BUSY' });
  assert.equal(await first, 'first');
  assert.equal(await scheduler.run(false, async () => 'next'), 'next');
});

test('host reads overlap while a queued mutation excludes later reads', { timeout: 3000 }, async () => {
  const calls = []; let releaseReads, releaseWrite;
  const reads = new Promise(done => releaseReads = done), write = new Promise(done => releaseWrite = done);
  const run = new AgentExecution({ query: async () => {}, one: async () => undefined }, { id: 'fixture', owner_id: 'owner', permission_mode: 'full' }, { autoCompact: true, retries: 0 }, async () => {}, () => {});
  const definition = (name, execute) => run.wrap({ name, label: name, description: name, parameters: Type.Object({}), execute: async () => { calls.push(name); await execute(); return { content: [{ type: 'text', text: name }], details: {} }; } });
  const readA = definition('read_file', () => reads), readB = definition('list_files', () => reads);
  assert.equal(run.wrap({ name: 'read_file', execute: async () => {} }, false).executionMode, 'sequential', 'cloud snapshot reads require exclusive container access');
  const mutation = definition('write_file', () => write), after = definition('search_file', async () => {});
  assert.equal(readA.executionMode, 'parallel'); assert.equal(mutation.executionMode, 'sequential');
  const a = readA.execute('a', {}), b = readB.execute('b', {}), m = mutation.execute('write', {}), last = after.execute('last', {});
  try {
    // Both reads must reach their implementation before either is released.
    for (let n = 0; n < 30; n++) await new Promise(done => setImmediate(done));
    assert.deepEqual(calls, ['read_file', 'list_files']);
    releaseReads(); await Promise.all([a, b]);
    for (let n = 0; n < 30; n++) await new Promise(done => setImmediate(done));
    assert.deepEqual(calls, ['read_file', 'list_files', 'write_file']);
    releaseWrite(); await Promise.all([m, last]);
    assert.deepEqual(calls, ['read_file', 'list_files', 'write_file', 'search_file']);
  } finally { releaseReads(); releaseWrite(); await Promise.allSettled([a, b, m, last]); }
});

test('scheduler releases failed operations without authorizing unknown or MCP tools as read-only', async () => {
  const scheduler = new ToolScheduler(), calls = [];
  const failed = scheduler.run(false, async () => { throw Error('write failed'); });
  const next = scheduler.run(true, async () => calls.push('next'));
  await assert.rejects(failed, /write failed/); await next;
  assert.deepEqual(calls, ['next']);
  assert.equal(isReadOnlyTool('mcp_call'), false); assert.equal(isReadOnlyTool('new_plugin_tool'), false);
});

test('Agent host cancellation reaches its queue before a blocked tool is dispatched', { timeout: 3000 }, async () => {
  const run = new AgentExecution({ query: async () => {}, one: async () => undefined }, { id: 'fixture', owner_id: 'owner', permission_mode: 'full' }, { autoCompact: true, retries: 0 }, async () => {}, () => {});
  let release, started;
  const ready = new Promise(resolve => { started = resolve; });
  const reader = run.wrap({ name: 'read', parameters: Type.Object({}), execute: async () => {
    started(); await new Promise(resolve => { release = resolve; }); return { content: [], details: {} };
  } });
  const writer = run.wrap({ name: 'write', parameters: Type.Object({}), execute: async () => assert.fail('cancelled host tool dispatched') });
  const first = reader.execute('reading', {}), controller = new AbortController();
  try {
    await ready;
    const cancelled = writer.execute('cancelled', {}, controller.signal);
    const rejected = assert.rejects(cancelled, { name: 'AbortError' });
    controller.abort(); await rejected;
  } finally { release(); await first; }
});

test('orchestration does not hold the child scheduler and nested reads still overlap before a write', { timeout: 3000 }, async () => {
  const calls = []; let release;
  const held = new Promise(done => release = done);
  const run = new AgentExecution({ query: async () => {}, one: async () => undefined }, { id: 'fixture', owner_id: 'owner', permission_mode: 'full' }, { autoCompact: true, retries: 0 }, async () => {}, () => {});
  const tool = name => run.wrap({ name, label: name, description: name, parameters: Type.Object({}), execute: async () => {
    calls.push(name); if (name !== 'write_file') await held;
    return { content: [{ type: 'text', text: name }], details: {} };
  } });
  const definitions = new Map(['read_file', 'list_files', 'write_file'].map(name => [name, tool(name)]));
  const context = { executeTool: (name, args, opts) => definitions.get(name).execute(name, args, opts.signal) };
  const parent = run.orchestrate({ name: 'codemode', parameters: Type.Object({}), execute: async (_id, _args, _signal, _update, ctx) => {
    await Promise.all([ctx.executeTool('read_file', {}), ctx.executeTool('list_files', {}), ctx.executeTool('write_file', {})]);
    return { content: [], details: {} };
  } }).execute('script', {}, undefined, undefined, context);
  try {
    for (let n = 0; n < 30; n++) await new Promise(done => setImmediate(done));
    assert.deepEqual(calls, ['read_file', 'list_files']);
    release(); await parent;
    assert.deepEqual(calls, ['read_file', 'list_files', 'write_file']);
  } finally { release(); await parent; }
});
