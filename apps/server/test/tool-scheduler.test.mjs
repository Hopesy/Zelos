import test from 'node:test';
import assert from 'node:assert/strict';
import { AgentExecution } from '../dist/agent-execution.js';
import { ToolScheduler, isReadOnlyTool } from '../dist/tool-scheduler.js';
import { Type } from 'typebox';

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
