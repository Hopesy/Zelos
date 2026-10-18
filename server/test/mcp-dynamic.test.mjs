import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { answerTitleRequest } from './helpers/model-title-fixture.mjs';

test('live MCP catalogs reach actual provider requests through cloud and desktop, with renewed approvals', { timeout: 180000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-mcp-dynamic-')), root = join(directory, 'workspace');
  await mkdir(root);
  const states = new Map(), modelRequests = [], failures = [], desktopCalls = [];
  const catalog = changed => [{ name: 'echo', description: changed ? 'Echo revised value' : 'Echo original value', inputSchema: {
    type: 'object', properties: { text: { type: 'string' }, ...(changed ? { revision: { type: 'integer' } } : {}) }, required: changed ? ['text', 'revision'] : ['text'] } },
    { name: changed ? 'added' : 'mutate', description: 'Dynamic catalog test', inputSchema: { type: 'object', properties: {} } }];
  const mcp = createServer(async (req, res) => {
    if (req.method !== 'POST') { res.writeHead(405); res.end(); return; }
    const state = states.get(req.url) || { changed: false, calls: [], initialized: 0, lists: 0 }; states.set(req.url, state);
    let raw = ''; for await (const chunk of req) raw += chunk;
    const message = JSON.parse(raw), { method, id, params } = message;
    if (id === undefined) { res.writeHead(202); res.end(); return; }
    let result;
    if (method === 'initialize') { state.initialized++; result = { protocolVersion: '2025-11-25', capabilities: { tools: { listChanged: true } }, serverInfo: { name: 'dynamic', version: '1' } }; }
    else if (method === 'tools/list') { state.lists++; result = { tools: catalog(state.changed) }; }
    else if (method === 'tools/call') {
      state.calls.push(params);
      result = { content: [{ type: 'text', text: params.name === 'echo' ? params.arguments.text : 'catalog changed' }] };
      if (params.name === 'mutate') {
        state.changed = true;
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' })}\n\nevent: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id, result })}\n\n`); return;
      }
    } else result = {};
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', id, result }));
  });
  let selected, enableLate;
  const model = createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw); if(answerTitleRequest(body,res))return; modelRequests.push(body);
    const n = body.messages.flatMap(message => message.tool_calls || []).length, prefix = `mcp__z_${selected.id.replaceAll('-', '')}__`, late = !!enableLate;
    const steps = [['tool_search', { query: 'echo mutate', limit: 8 }], [prefix + 'echo', { text: 'before' }], [prefix + 'mutate', {}],
      ['tool_search', { query: 'added', limit: 8 }], [prefix + 'echo', { text: 'after', revision: 2 }],
      [prefix + 'echo', { text: 'same approval', revision: 2 }], [prefix + 'added', {}],
      ['finish_task', { outcome: 'completed', summary: '动态工具目录已核验', checks: [{ label: 'MCP 回执', passed: true, evidence: '新版 echo 与新增 added 已返回真实 MCP 回执' }] }]];
    if (late) steps.unshift(['ls', {}]);
    if (n === 0 && late) {
      assert.ok(!body.tools.some(tool => tool.function.name.startsWith('mcp__')));
      await enableLate();
    }
    if (n === 3 + Number(late)) {
      try {
        assert.ok(body.tools.some(tool => tool.function.name === prefix + 'echo' && tool.function.parameters.properties.revision));
        assert.ok(!body.tools.some(tool => tool.function.name === prefix + 'mutate'));
      } catch (error) { failures.push(error.message); }
    }
    const step = steps[n], delta = step ? { role: 'assistant', tool_calls: [{ index: 0, id: 'dynamic-' + n, type: 'function', function: { name: step[0], arguments: JSON.stringify(step[1]) } }] }
      : { role: 'assistant', content: '动态工具验证完成。' };
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end(`data: ${JSON.stringify({ id: randomUUID(), object: 'chat.completion.chunk', created: 1, model: 'fixture', choices: [{ index: 0, delta, finish_reason: step ? 'tool_calls' : 'stop' }] })}\n\ndata: [DONE]\n\n`);
  });
  await Promise.all([new Promise(done => mcp.listen(0, '127.0.0.1', done)), new Promise(done => model.listen(0, '127.0.0.1', done))]);
  Object.assign(process.env, { DATA_DIR: join(directory, 'cloud'), DATABASE_URL: '', NODE_ENV: 'test', ZELOS_TEST_ALLOW_LOOPBACK: 'true', ALLOW_REGISTRATION: 'true',
    AGENT_MODEL: 'fixture', AGENT_API_KEY: 'dynamic-model-secret', AGENT_BASE_URL: `http://127.0.0.1:${model.address().port}/v1`, PI_OFFLINE: '1' });
  const { createApp } = await import('../dist/app.js'), { Database } = await import('../dist/database.js'), { DeviceExecution } = await import('../dist/device-execution.js'), { McpService } = await import('../dist/mcp.js');
  const app = await createApp(true); await app.listen(0, '127.0.0.1');
  const server = app.getHttpAdapter().getInstance(), db = app.get(Database), devices = app.get(DeviceExecution);
  let cookie, worker;
  const api = async (method, path, payload) => {
    const response = await server.inject({ method, url: '/api' + path, payload, headers: cookie ? { cookie } : {} });
    assert.ok(response.statusCode < 300, response.body);
    cookie ||= response.headers['set-cookie']?.split(';')[0]; return response.json();
  };
  const wait = async predicate => { for (let i = 0; i < 800; i++) { const value = await predicate(); if (value) return value; await delay(25); } throw Error('Timed out'); };
  try {
    const user = await api('POST', '/auth/register', { email: 'dynamic@zelos.test', password: 'Dynamic-test-2026', name: 'Dynamic QA' });
    for (const target of ['cloud', 'desktop', 'late']) await t.test(target + ' catalog and permission lifecycle', async () => {
      let workspace;
      if (target === 'desktop') {
        const device = await devices.register(user.id, { name: 'Dynamic desktop', platform: process.platform });
        workspace = await devices.bind(user.id, device.id, { id: randomUUID(), name: 'Dynamic workspace' });
        worker = spawn(process.execPath, [fileURLToPath(new URL('../dist/executor/worker.js', import.meta.url))], { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
        worker.on('message', value => { if (value.type === 'approval') failures.push('unexpected desktop approval popup'); });
        worker.send({ type: 'start', settings: { origin: await app.getUrl(), token: device.token, stateDir: join(directory, 'desktop'), grants: [{ id: workspace.id, name: 'Dynamic', root }] } });
        await wait(() => devices.online(device.id));
        const call = devices.call.bind(devices);
        devices.call = (...args) => { desktopCalls.push(args[1]); return call(...args); };
      }
      selected = await api('POST', '/mcp', { name: 'Dynamic ' + target, target: target === 'desktop' ? 'desktop' : 'cloud', workspaceId: workspace?.id,
        connection: { transport: 'http', url: `http://127.0.0.1:${mcp.address().port}/${target}`, headers: { Authorization: 'Bearer dynamic-mcp-secret' } } });
      selected = await api('POST', `/mcp/${selected.id}/probe`, { version: selected.version });
      const enable = async () => { selected = await api('PATCH', `/mcp/${selected.id}/enabled`, { version: selected.version, enabled: true }); };
      enableLate = target === 'late' ? enable : undefined;
      if (!enableLate) await enable();
      const initial = states.get('/' + target), count = initial.initialized;
      const task = await api('POST', '/tasks', { prompt: '请验证动态工具目录', workspaceId: workspace?.id, permissionMode: 'default' });
      const questions = [];
      const done = await wait(async () => {
        const row = await api('GET', `/tasks/${task.id}`), question = row.agent_state?.question;
        if (question?.kind === 'permission' && !questions.some(q => q.id === question.id)) {
          questions.push(question); await api('POST', `/tasks/${task.id}/answer`, { questionId: question.id, answer: '总是允许' });
        }
        return !['queued', 'running'].includes(row.status) && row;
      });
      assert.equal(done.status, 'completed', done.error);
      assert.deepEqual(failures, []);
      assert.equal(questions.length, 4, 'changed echo definition needs a fresh approval; unchanged subsequent echo shares it');
      assert.notEqual(questions[0].scope, questions[2].scope);
      assert.deepEqual(initial.calls.map(call => call.name), ['echo', 'mutate', 'echo', 'echo', 'added']);
      assert.equal(initial.initialized, count + 1, 'metadata refresh does not restart the actual connection');
      assert.equal(initial.lists, 3, 'one probe, one initial discovery, one list_changed refresh');
      const tools = app.get(McpService).tools({ id: task.id, owner_id: user.id, workspace_id: workspace?.id }, 'inspect');
      const described = await tools.find(tool => tool.name === 'mcp_describe').execute('inspect', { serverId: selected.id, tool: 'echo' });
      assert.equal(JSON.parse(described.content[0].text).inputSchema.properties.revision.type, 'integer');
      const listed = await tools.find(tool => tool.name === 'mcp_list').execute('inspect', {});
      assert.ok(JSON.parse(listed.content[0].text).tools.some(tool => tool.serverId === selected.id && tool.name === 'added'));
      const unrelated = (await app.get(McpService).available(user.id, workspace?.id, randomUUID())).find(server => server.id === selected.id);
      assert.ok(!unrelated.catalog.some(tool => tool.name === 'added'), 'one conversation cannot overwrite another conversation catalog');
      const errors = await db.rows("SELECT type,data FROM events WHERE task_id=$1 AND (type='extension_error' OR (type='tool_end' AND data->>'error'='true'))", [task.id]);
      assert.deepEqual(errors, []);
      const events = await db.rows('SELECT data FROM events WHERE task_id=$1', [task.id]);
      assert.ok(!JSON.stringify(events).includes('dynamic-mcp-secret'));
      await api('POST', `/tasks/${task.id}/messages`, { prompt: '继续确认' });
      await wait(async () => { const row = await api('GET', `/tasks/${task.id}`); return row.status === 'completed' && row; });
      assert.equal(initial.initialized, count + 1, 'next lease retains the same MCP process');
      if (target === 'desktop') {
        const refreshes = desktopCalls.filter(call => call.tool === 'mcp_catalog'); assert.ok(refreshes.length);
        assert.deepEqual(await db.rows('SELECT id FROM execution_calls WHERE id=ANY($1::text[])', [refreshes.map(call => call.id)]), []);
        const receipts = await readdir(join(directory, 'desktop', 'receipts'));
        assert.ok(refreshes.every(call => !receipts.includes(call.id + '.json')), 'metadata refresh is ephemeral at both ends');
      }
      await api('PATCH', `/mcp/${selected.id}/enabled`, { version: selected.version, enabled: false });
    });
  } finally {
    if (worker?.connected) { const exited = new Promise(done => worker.once('exit', done)); worker.send({ type: 'shutdown' }); await exited; }
    await app.close();
    await Promise.all([new Promise(done => mcp.close(done)), new Promise(done => model.close(done))]);
    const inside = relative(resolve(tmpdir()), resolve(directory)); assert.ok(inside.startsWith('zelos-mcp-dynamic-') && !inside.startsWith('..') && !isAbsolute(inside));
    await rm(directory, { recursive: true, force: true });
  }
});

test('desktop stdio rejects a changed definition without an uncertain effect or losing its process', { timeout: 15000 }, async () => {
  const { LocalExecutor } = await import('../dist/executor/local.js');
  const { mcpToolDigest } = await import('../dist/mcp-catalog.js');
  const directory = await mkdtemp(join(tmpdir(), 'zelos-mcp-dynamic-local-')), root = join(directory, 'root'); await mkdir(root);
  const grant = { id: randomUUID(), name: 'Fixture', root }, executor = new LocalExecutor(join(directory, 'state'), [grant], async () => true);
  const taskId = randomUUID(), serverId = randomUUID(), log = join(directory, 'protocol.jsonl');
  const request = operation => executor.execute({ version: 1, id: randomUUID(), taskId, runId: 'dynamic', workspaceId: grant.id,
    tool: operation.action === 'catalog' ? 'mcp_catalog' : 'mcp_request', authorized: true, deadline: Date.now() + 10000,
    args: { name: 'Fixture', serverId, version: 1, timeoutMs: 5000, operation,
      connection: { transport: 'stdio', command: process.execPath, args: [fileURLToPath(new URL('./mcp-native-fixture.mjs', import.meta.url))], env: { MCP_TEST_LOG: log } } } });
  try {
    assert.deepEqual((await request({ action: 'catalog' })).result, { connected: false });
    const first = JSON.parse((await request({ action: 'call', tool: 'inspect' })).result.content[0].text);
    const catalog = (await request({ action: 'catalog' })).result.tools;
    const digest = mcpToolDigest(catalog.find(tool => tool.name === 'content'));
    assert.equal((await request({ action: 'call', tool: 'extend' })).status, 'completed');
    const rejected = await request({ action: 'call', tool: 'content', toolDigest: digest });
    assert.equal(rejected.error.code, 'MCP_CATALOG_CHANGED');
    const updated = (await request({ action: 'catalog' })).result;
    const accepted = await request({ action: 'call', tool: 'content', toolDigest: mcpToolDigest(updated.tools.find(tool => tool.name === 'content')) });
    assert.equal(accepted.status, 'completed');
    const next = JSON.parse((await request({ action: 'call', tool: 'inspect' })).result.content[0].text);
    assert.equal(first.pid, next.pid);
    executor.revokeGrant(grant.id);
    const revoked = await request({ action: 'catalog' }); assert.equal(revoked.status, 'failed');
  } finally {
    await executor.close();
    const inside = relative(resolve(tmpdir()), resolve(directory)); assert.ok(inside.startsWith('zelos-mcp-dynamic-local-') && !inside.startsWith('..') && !isAbsolute(inside));
    await rm(directory, { recursive: true, force: true });
  }
});
