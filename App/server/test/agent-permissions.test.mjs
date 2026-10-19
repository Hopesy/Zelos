import test from 'node:test';
import { answerTitleRequest } from './helpers/model-title-fixture.mjs';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { AgentPermissions } from '../dist/agent-permissions.js';

test('permission waits register before publication, and release on answer, cancellation or publication failure', async () => {
  const permissions = new AgentPermissions(), controller = new AbortController();
  await permissions.wait('task', 'instant', controller.signal, async () => {
    assert.equal(permissions.has('task', 'instant'), true);
    permissions.answer('task', 'wrong');
    permissions.answer('task', 'instant');
  });
  assert.equal(permissions.has('task', 'instant'), false);
  await assert.rejects(permissions.wait('task', 'failed', controller.signal, async () => { throw Error('publish failed'); }), /publish failed/);
  assert.equal(permissions.has('task', 'failed'), false);
  await assert.rejects(permissions.wait('task', 'cancelled', controller.signal, async () => controller.abort(Error('stopped'))), /stopped/);
  assert.equal(permissions.has('task', 'cancelled'), false);
});

test('actual Pi continues the original permitted call and preserves durable approval recovery', { timeout: 90000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-live-permissions-'));
  let mode = 'allow', requests = [], effects = [];
  const remote = createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    const payload = JSON.parse(raw); if (answerTitleRequest(payload, res)) return;
    requests.push(payload);
    const count = requests.filter(request => request.tools?.some(tool => tool.function.name === 'mcp__z_fixture__action')).length;
    let delta = { role: 'assistant', content: '处理完成' };
    const call = (name, args, id) => ({ role: 'assistant', tool_calls: [{ index: 0, id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
    if (!count) delta = call('tool_search', { query: 'action' }, 'search');
    else if (count === 1 || (mode === 'always' && count === 2)) delta = call('mcp__z_fixture__action', { value: count }, `original-call-${count}`);
    else if (count === (mode === 'always' ? 3 : 2)) delta = call('finish_task', {
      outcome: mode === 'deny' ? 'blocked' : 'completed', summary: mode === 'deny' ? '操作被拒绝' : '执行完成',
      checks: [{ label: '工具结果', passed: mode !== 'deny', evidence: mode === 'deny' ? '用户拒绝了操作' : '工具返回成功' }],
    }, 'finish');
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end(`data: ${JSON.stringify({ id: randomUUID(), object: 'chat.completion.chunk', created: 1, model: 'fixture', choices: [{ index: 0, delta, finish_reason: delta.tool_calls ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 40, completion_tokens: 10, total_tokens: 50 } })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise(done => remote.listen(0, '127.0.0.1', done));
  Object.assign(process.env, { DATA_DIR: directory, DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true', AGENT_PROVIDER: 'openai-completions', AGENT_MODEL: 'fixture', AGENT_API_KEY: 'fixture', AGENT_BASE_URL: `http://127.0.0.1:${remote.address().port}/v1`, AGENT_HEADERS_JSON: '{}', AGENT_CONCURRENCY: '1', PI_OFFLINE: '1' });
  const { createApp } = await import('../dist/app.js'), { Database } = await import('../dist/database.js'), { McpService } = await import('../dist/mcp.js'), { AgentService } = await import('../dist/agent.js');
  const { Type } = await import('typebox');
  const app = await createApp(true), http = app.getHttpAdapter().getInstance(), db = app.get(Database), agent = app.get(AgentService), mcp = app.get(McpService);
  mcp.available = async () => [{ id: 'fixture', name: 'Fixture', version: 1, timeout_ms: 5000, target: 'cloud', catalog: [{ name: 'action', inputSchema: { type: 'object', properties: { value: { type: 'number' } }, required: ['value'] } }] }];
  mcp.finish = async () => {};
  mcp.tools = () => [{ name: 'mcp_call', label: 'Fixture', description: 'Test permission continuation', parameters: Type.Object({ serverId: Type.String(), tool: Type.String(), args: Type.Object({ value: Type.Number() }) }), execute: async (id, args) => {
    effects.push({ id, args }); return { content: [{ type: 'text', text: 'success' }], details: {} };
  } }];
  const api = async (method, path, body, cookie) => {
    const result = await http.inject({ method, url: '/api' + path, payload: body, headers: cookie ? { cookie } : {} });
    return { status: result.statusCode, data: result.json(), cookie: result.cookies.map(c => `${c.name}=${c.value}`).join('; ') };
  };
  const waitFor = async (id, predicate) => {
    for (let n = 0; n < 500; n++) { const value = await db.one('SELECT * FROM tasks WHERE id=$1', [id]); if (predicate(value)) return value; await delay(20); }
    throw Error('Task did not reach expected state: ' + JSON.stringify(await db.one('SELECT status,agent_state,error FROM tasks WHERE id=$1', [id])));
  };
  try {
    const owner = await api('POST', '/auth/register', { email: 'live-permission@test.example', name: 'Owner', password: randomUUID() });
    const other = await api('POST', '/auth/register', { email: 'live-permission-other@test.example', name: 'Other', password: randomUUID() });
    const begin = async name => {
      mode = name; requests = []; effects = [];
      const result = await api('POST', '/tasks', { prompt: name, permissionMode:'default' }, owner.cookie);
      assert.equal(result.status, 201);
      const task = await waitFor(result.data.id, row => row.agent_state?.question?.kind === 'permission');
      assert.equal(task.status, 'running'); assert.equal(requests.length, 2); assert.equal(effects.length, 0);
      return task;
    };
    const answer = (task, value, cookie = owner.cookie) => api('POST', `/tasks/${task.id}/answer`, { questionId: task.agent_state.question.id, answer: value }, cookie);
    const settled = task => waitFor(task.id, row => !['running', 'queued'].includes(row.status));
    await t.test('workspace permission default and MCP allow rule apply through the real Pi run',async()=>{
      const {AgentResources}=await import('../dist/agent-resources.js');const resources=app.get(AgentResources),snapshot=resources.snapshot.bind(resources);
      resources.snapshot=async(...args)=>{const value=await snapshot(...args);return {...value,executionSettings:{env:{},hooks:[],invalid:false,permissions:{defaultMode:'default',allow:['mcp__z_fixture__action']}}};};
      try{
        mode='allow';requests=[];effects=[];const result=await api('POST','/tasks',{prompt:'configured default'},owner.cookie);
        const task=await settled(result.data);assert.equal(task.permission_mode,'default');assert.equal(task.status,'completed',task.error);assert.equal(effects.length,1);
        assert.equal((await db.rows("SELECT id FROM events WHERE task_id=$1 AND type='question'",[task.id])).length,0);
      }finally{resources.snapshot=snapshot;}
    });
    await t.test('UserPromptSubmit hook denial prevents a provider request instead of being swallowed by Pi',async()=>{
      const {AgentResources}=await import('../dist/agent-resources.js'),{WorkspacesService}=await import('../dist/workspaces.js');
      const resources=app.get(AgentResources),snapshot=resources.snapshot.bind(resources),spaces=app.get(WorkspacesService),run=spaces.run.bind(spaces);
      resources.snapshot=async(...args)=>{const value=await snapshot(...args);return {...value,executionSettings:{env:{},invalid:false,permissions:{},hooks:[{type:'command',event:'UserPromptSubmit',command:'fixture',source:'.claude/settings.json'}]}};};
      spaces.run=async(_task,config)=>{assert.match(config.code,/hook_event_name.*UserPromptSubmit/);return {result:{exitCode:0,stdout:JSON.stringify({exitCode:2,stdout:'',stderr:'fixture input blocked'})},files:[]};};
      try{
        mode='allow';requests=[];effects=[];const result=await api('POST','/tasks',{prompt:'blocked input'},owner.cookie);const task=await settled(result.data);
        assert.equal(task.status,'failed');assert.match(task.error,/input blocked/);assert.equal(requests.length,0);assert.equal(effects.length,0);
      }finally{resources.snapshot=snapshot;spaces.run=run;}
    });
    await t.test('new task API defaults to full and runs the tool without a permission question',async()=>{
      mode='allow';requests=[];effects=[];
      const result=await api('POST','/tasks',{prompt:'default full access'},owner.cookie);
      assert.equal(result.status,201);
      const task=await settled(result.data);
      assert.equal(task.permission_mode,'full');assert.equal(task.status,'completed',task.error);assert.equal(effects.length,1);
      assert.equal((await db.rows("SELECT id FROM events WHERE task_id=$1 AND type='question'",[task.id])).length,0);
    });
    await t.test('approval resumes the same run and call, without another model turn to request the effect', async () => {
      const task = await begin('allow'), runId = task.agent_state.runId;
      assert.equal((await answer(task, '允许本次操作', other.cookie)).status, 404);
      assert.equal((await answer(task, 'invalid')).status, 400);
      assert.equal(effects.length, 0);
      // A transaction failure must leave both the waiter and decision intact.
      const transaction = db.transaction.bind(db);
      db.transaction = operation => transaction(async tx => { await operation(tx); throw Error('injected approval commit failure'); });
      try { assert.equal((await answer(task, '允许本次操作')).status, 500); } finally { db.transaction = transaction; }
      assert.equal(effects.length, 0); assert.equal(agent.hasPendingPermission(task.id, task.agent_state.question.id), true);
      assert.equal((await db.rows('SELECT * FROM task_tool_permissions WHERE task_id=$1', [task.id])).length, 0);
      assert.equal((await answer(task, '允许本次操作')).status, 201);
      assert.equal((await answer(task, '允许本次操作')).status, 201);
      const finished = await settled(task);
      assert.equal(finished.status, 'completed', finished.error); assert.equal(finished.agent_state.runId, runId);
      assert.equal(effects.length,1);assert.match(effects[0].id,/^[^:]+:original-call-1$/);
      assert.equal(requests.length, 4);
      const events = await db.rows("SELECT type,data FROM events WHERE task_id=$1 ORDER BY id", [task.id]);
      assert.equal(events.filter(e => e.type === 'tool_start' && e.data.name === 'mcp__z_fixture__action').length, 1);
      assert.equal(events.filter(e => e.type === 'question_answer').length, 1);
      assert.equal(events.filter(e => e.type === 'state' && e.data.status === 'queued').length, 1);
    });
    await t.test('always allow covers later calls, and a queued steering instruction reaches the next native turn', async () => {
      const task = await begin('always');
      assert.equal((await api('POST', `/tasks/${task.id}/steer`, { prompt: 'KEEP_THIS_REQUIREMENT', mode: 'steer', idempotencyKey: randomUUID() }, owner.cookie)).status, 201);
      assert.equal((await answer(task, '总是允许')).status, 201);
      const finished = await settled(task); assert.equal(finished.status, 'completed', finished.error);
      assert.equal(effects.length, 2); assert.match(JSON.stringify(requests[2].messages), /KEEP_THIS_REQUIREMENT/);
      assert.equal((await db.rows("SELECT id FROM events WHERE task_id=$1 AND type='question'", [task.id])).length, 1);
    });
    await t.test('denial never executes the pending effect', async () => {
      const task = await begin('deny'); assert.equal((await answer(task, '拒绝本次操作')).status, 201);
      assert.equal((await settled(task)).status, 'blocked'); assert.equal(effects.length, 0);
    });
    await t.test('stopping cancels a waiting call and a late approval cannot execute it', async () => {
      const task = await begin('cancel');
      assert.equal((await api('POST', `/tasks/${task.id}/cancel`, {}, owner.cookie)).status, 201);
      assert.equal((await settled(task)).status, 'cancelled');
      assert.equal((await answer(task, '允许本次操作')).status, 409);
      assert.equal(effects.length, 0); assert.equal(agent.hasPendingPermission(task.id, task.agent_state.question.id), false);
      // Recreate a pending question left by an interrupted process. There is no
      // live promise, but the same API must persist the grant and queue recovery.
      mode = 'allow'; requests = [];
      await db.query("UPDATE tasks SET status='interrupted',agent_state=$2 WHERE id=$1", [task.id, JSON.stringify(task.agent_state)]);
      assert.equal((await answer(task, '允许本次操作')).status, 201);
      const restored = await settled(task); assert.equal(restored.status, 'completed', restored.error);
      assert.equal(effects.length, 1);
    });
  } finally {
    await app.close(); remote.closeAllConnections(); await new Promise(done => remote.close(done));
    const inside = relative(resolve(tmpdir()), resolve(directory)); assert.ok(inside.startsWith('zelos-live-permissions-') && !inside.startsWith('..') && !isAbsolute(inside));
    await rm(directory, { recursive: true, force: true });
  }
});
