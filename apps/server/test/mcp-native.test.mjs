import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpRuntime } from '../dist/mcp-runtime.js';
import { setTimeout as delay } from 'node:timers/promises';
import { mcpToolDigest } from '../dist/mcp-catalog.js';

test('official MCP transports preserve discovery, results, isolation and uncertain effects', { timeout: 30000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-mcp-native-'));
  const log = join(directory, 'protocol.jsonl'), runtime = new McpRuntime();
  const original = process.env.AGENT_API_KEY;
  process.env.AGENT_API_KEY = 'must-not-reach-mcp';
  const input = { connection: { transport: 'stdio', command: process.execPath, args: [fileURLToPath(new URL('./mcp-native-fixture.mjs', import.meta.url))], env: { MCP_TEST_LOG: log, MCP_CONFIGURED: 'explicit-config-value' } }, cwd: directory, stateDir: directory, cloud: false, timeoutMs: 5000, sessionKey: 'native' };
  const request = (operation, signal, update) => runtime.request({ ...input, operation }, signal, update);
  const call = (tool, args = {}, signal, update) => request({ action: 'call', tool, args }, signal, update);
  const recorded = async () => (await readFile(log, 'utf8')).trim().split('\n').map(JSON.parse);
  let pid;
  try {
    await t.test('pagination and server notifications refresh the actual catalog on a reused connection', async () => {
      assert.deepEqual(await request({ action: 'catalog' }), { connected: false });
      assert.deepEqual(await readdir(directory), [], 'catalog refresh never starts an unused stdio process');
      const originalCatalog = (await request({ action: 'scan' })).tools;
      assert.deepEqual(originalCatalog.map(t => t.name), ['inspect', 'content', 'extend', 'slow', 'drop']);
      const first = JSON.parse((await call('inspect')).content[0].text);
      const second = JSON.parse((await call('inspect')).content[0].text);
      pid = first.pid;
      assert.equal(second.pid, pid); assert.equal(second.count, first.count + 1);
      assert.equal(first.inheritedProvider, false); assert.equal(first.configured, true); assert.equal(first.cwd, directory);
      await call('extend', { deferred: true });
      for (let i = 0; i < 200 && !(await recorded()).some(r => r.fixtureNotification); i++) await delay(10);
      assert.ok((await recorded()).some(r => r.fixtureNotification), 'server changed the catalog while the runner was idle');
      await assert.rejects(request({ action: 'call', tool: 'content', args: {}, toolDigest: mcpToolDigest(originalCatalog.find(t => t.name === 'content')) }), error => error.code === 'MCP_CATALOG_CHANGED');
      const refreshed = await request({ action: 'catalog' });
      assert.ok(refreshed.tools.some(tool => tool.name === 'added'));
      assert.equal(refreshed.tools.find(tool => tool.name === 'content').description, 'updated definition');
      assert.ok(!(await recorded()).some(r => r.method === 'tools/call' && r.params.name === 'content'), 'stale schema never reaches the service');
      assert.equal((await call('added')).content[0].text, 'added');
      assert.equal((await recorded()).filter(r => r.method === 'initialize').length, 1);
    });
    await t.test('structured-only, images, embedded resources, tool errors and truncation remain usable', async () => {
      const structured = await call('content', { kind: 'structured' });
      assert.deepEqual(JSON.parse(structured.content[0].text), { value: 42 });
      assert.deepEqual(structured.structuredContent, { value: 42 });
      assert.equal(structured.content.length, 1, 'structured-only text is not duplicated');
      const geometry = await call('content', { kind: 'image-geometry' });
      assert.equal(geometry.content[0].type, 'image');
      assert.deepEqual(JSON.parse(geometry.content[1].text), geometry.structuredContent, 'model receives image geometry and render warnings');
      const image = await call('content', { kind: 'image' });
      assert.deepEqual(image.content[0], { type: 'image', data: 'aGVsbG8=', mimeType: 'image/png' });
      assert.equal(image.content[1].text, 'embedded text'); assert.match(image.content[2].text, /https:\/\/example.com\/report/);
      const error = await call('content', { kind: 'error' }); assert.equal(error.isError, true); assert.equal(error.details.error, 'tool_error');
      const long = await call('content', { kind: 'long' }); assert.equal(long.content[0].text.length, 100000); assert.equal(long.details.truncated, true); assert.match(long.content[1].text, /100,000/);
    });
    await t.test('rejected arguments and unavailable methods return final errors and keep the session usable', async () => {
      for (const code of [-32602, -32601]) {
        const result = await call('content', { kind: 'protocol-error', code });
        assert.equal(result.isError, true);
        assert.deepEqual(result.structuredContent, { error: 'request_rejected', code });
        assert.match(result.content[0].text, /Request rejected/);
      }
      assert.equal(JSON.parse((await call('inspect')).content[0].text).pid, pid);
    });
    await t.test('progress reaches the host and cancellation notifies the server and closes its process', async () => {
      const controller = new AbortController(), updates = [];
      await assert.rejects(call('slow', {}, controller.signal, value => { updates.push(value); controller.abort(); }), error => error.code === 'EXECUTION_UNCERTAIN');
      assert.equal(updates[0].details.progress, 1); assert.equal(updates[0].details.total, 3); assert.equal(updates[0].content[0].text, 'started');
      assert.ok((await recorded()).some(r => r.method === 'notifications/cancelled'));
      assert.throws(() => process.kill(pid, 0), /ESRCH/);
      assert.deepEqual(await readdir(join(directory, 'mcp')), []);
    });
    await t.test('a lost response never retries the tool call', async () => {
      await assert.rejects(call('drop'), error => error.code === 'EXECUTION_UNCERTAIN');
      assert.equal((await recorded()).filter(r => r.method === 'tools/call' && r.params.name === 'drop').length, 1);
      assert.deepEqual(await readdir(join(directory, 'mcp')), []);
    });
    await t.test('internal server errors and malformed replies retain uncertain execution semantics', async () => {
      await assert.rejects(call('content', { kind: 'protocol-error', code: -32603 }), error => error.code === 'EXECUTION_UNCERTAIN');
      await assert.rejects(call('content', { kind: 'malformed' }), error => error.code === 'EXECUTION_UNCERTAIN');
    });
    await t.test('cancelling during initialize waits for stdio process cleanup', async () => {
      const controller = new AbortController(), count = (await recorded()).length;
      const pending = runtime.request({ ...input, connection: { ...input.connection, args: [...input.connection.args, '--hang-init'] }, operation: { action: 'scan' } }, controller.signal);
      const rejected = assert.rejects(pending, error => error.code === 'MCP_ERROR');
      let started;
      // Wait for the protocol event: Windows admission now creates and records
      // its Job before the server can receive initialize.
      const initializeDeadline=Date.now()+10000;
      while(Date.now()<initializeDeadline) {
        started = (await recorded()).slice(count).find(r => r.method === 'initialize');
        if (started) break;
        await delay(20);
      }
      controller.abort(); await rejected;
      assert.ok(started, 'fixture reached initialize');
      assert.throws(() => process.kill(started.fixturePid, 0), /ESRCH/);
      assert.deepEqual(await readdir(join(directory, 'mcp')), []);
    });
  } finally {
    await runtime.close();
    if (original === undefined) delete process.env.AGENT_API_KEY; else process.env.AGENT_API_KEY = original;
    const inside = relative(resolve(tmpdir()), resolve(directory));
    assert.ok(inside.startsWith('zelos-mcp-native-') && !inside.startsWith('..') && !isAbsolute(inside));
    await rm(directory, { recursive: true, force: true });
  }
});
