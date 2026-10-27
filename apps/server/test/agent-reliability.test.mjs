import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { AgentExecution } from '../dist/agent-execution.js';
import { agentPolicy } from '../dist/agent-policy.js';

const policy = { maxTools: 60, maxTurns: 30, maxTokens: 200000, retries: 0, autoCompact: true };
const task = { id: 'task', owner_id: 'owner', permission_mode: 'full' };

test('retired token budgets are ignored without resetting other saved execution settings', () => {
  const parsed = agentPolicy({autoCompact:false,retries:0,maxTurns:8,maxTools:12,maxTokens:1});
  assert.deepEqual(parsed,{autoCompact:false,retries:0,projectRecoveries:2,steeringMode:'one-at-a-time',followUpMode:'one-at-a-time'});
  assert.equal('maxTokens' in agentPolicy({}),false);
});

test('resumed runs retain progress and count usage beyond the former token limit without aborting', async () => {
  let aborted = 0, saved;
  const steps = [{id:'verify',title:'核对成果',status:'running'}];
  const run = new AgentExecution({query:async(_sql,values)=>{saved=JSON.parse(values[1]);}},
    {...task,agent_state:{resume:true,steps,tokens:200000,phase:'halted',policy}},
    agentPolicy({...policy,maxTokens:1000}),async()=>{},()=>{aborted++;});
  run.turn(); run.usage(2100000); run.usage(3200000); run.usage(-40);
  await run.save();
  assert.equal(aborted,0); assert.equal(run.failure,''); assert.equal(saved.phase,'running');
  assert.equal(saved.tokens,5300000); assert.deepEqual(saved.steps,steps);
  assert.equal('maxTokens' in saved.policy,false);
});
test('a completed effect with a failed receipt cannot run again, including after host recovery', async () => {
  const receipts = []; let effects = 0, fail = true;
  const db = { query: async () => ({}), one: async () => receipts.length ? { data: receipts.at(-1) } : null };
  const emit = async (type, data) => {
    if (type !== 'tool_receipt') return;
    if (data.status === 'completed' && fail) { fail = false; throw Error('receipt write failed'); }
    receipts.push(data);
  };
  const tool = { name: 'write_file', execute: async () => { effects++; return { content: [{ type: 'text', text: 'written' }], details: {} }; } };
  const run = new AgentExecution(db, task, policy, emit, () => {});
  await assert.rejects(run.wrap(tool).execute('call', { path: 'file' }), error => error.code === 'EXECUTION_UNCERTAIN');
  assert.equal(receipts.at(-1).status, 'started');
  await assert.rejects(run.wrap(tool).execute('call', { path: 'file' }));
  const resumed = new AgentExecution(db, task, policy, emit, () => {});
  await assert.rejects(resumed.wrap(tool).execute('call', { path: 'file' }));
  assert.equal(effects, 1);
  assert.ok(!receipts.some(receipt => receipt.status === 'failed'));
});

test('one failed state save permits terminal persistence while latching a stop on further effects', async () => {
  let attempts = 0, saved, effects = 0;
  const run = new AgentExecution({ query: async (_sql, values) => { if (++attempts === 1) throw Error('transient'); saved = JSON.parse(values[1]); } }, task, policy, async () => {}, () => {});
  await assert.rejects(run.save(), /transient/);
  await run.save();
  assert.equal(attempts, 2); assert.equal(saved.phase, 'halted'); assert.ok(run.failure);
  await assert.rejects(run.wrap({ name: 'read', execute: async () => { effects++; } }).execute('call', {}));
  assert.equal(effects, 0);
});

test('failure to register a call prevents every later side effect in the run', async () => {
  let effects = 0;
  const run = new AgentExecution({ query: async () => ({}), one: async () => null }, task, policy, async type => { if (type === 'tool_receipt') throw Error('database unavailable'); }, () => {});
  const wrapped = run.wrap({ name: 'write_file', execute: async () => { effects++; } });
  await assert.rejects(wrapped.execute('first', {}), /尚未执行/);
  await assert.rejects(wrapped.execute('second', {})); assert.equal(effects, 0); assert.ok(run.failure);
});

test('a failed verification attempt cannot leave a previously successful verdict active', async () => {
  const run = new AgentExecution({ query: async () => ({rows:[]}), rows: async () => [], one:async()=>null }, task, policy, async () => {}, () => {});
  const finish = run.controls().find(tool => tool.name === 'finish_task');
  await finish.execute('verified', { outcome: 'completed', summary: 'checked', checks: [{ label: 'check', passed: true, evidence: 'proof' }] });
  assert.equal(run.state.outcome, 'completed');
  await assert.rejects(finish.execute('bad-verdict', { outcome: 'completed', summary: 'not checked', checks: [{ label: 'check', passed: false, evidence: 'failure' }] }), /未通过/);
  assert.equal(run.state.outcome, undefined); assert.equal(run.state.verifiedFiles, undefined);
  assert.equal((await run.finish(true)).outcome, 'blocked');
});

test('verified effects do not force another verification for a later read-only response', async () => {
  const run = new AgentExecution({ query: async () => ({rows:[]}), rows: async () => [], one: async () => null }, task, policy, async () => {}, () => {});
  run.state.steps = [{ id: 'done', title: '检查', status: 'completed', evidence: '检查完成' }];
  run.state.verificationNeeded = true;
  const finish = run.controls().find(tool => tool.name === 'finish_task');
  await finish.execute('verified', { outcome: 'completed', summary: 'checked', checks: [{ label: 'check', passed: true, evidence: 'proof' }] });
  run.invalidateVerification();
  assert.equal(run.needsVerification, false);
  assert.equal((await run.finish(true)).outcome, 'completed');
  await run.wrap({ name: 'write_file', execute: async () => ({ content: [{ type: 'text', text: 'written' }], details: {} }) }).execute('new-write', { path: 'next.txt' });
  assert.equal(run.needsVerification, true);
  assert.equal((await run.finish(true)).outcome, 'blocked');
});

test('cloud task barriers and truncated answers use actual Pi scheduling', { timeout: 60000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-reliability-'));
  Object.assign(process.env, { DATA_DIR: directory, DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true', AGENT_PROVIDER: 'openai-completions', AGENT_MODEL: 'fixture', AGENT_API_KEY: 'fixture', AGENT_HEADERS_JSON: '{}', AGENT_CONCURRENCY: '1', ENCRYPTION_KEY: Buffer.alloc(32, 9).toString('base64') });
  let mode, count;
  const tool = (name, args) => ({ id: randomUUID(), type: 'function', function: { name, arguments: JSON.stringify(args) } });
  const write = () => tool('write', { path: `${mode}-proof.txt`, content: 'verified content' });
  const finish = () => tool('finish_task', { outcome: 'completed', summary: 'Verified', checks: [{ label: 'fixture', passed: true, evidence: 'successful write' }] });
  const remote = createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    const request = JSON.parse(raw);
    // Conversation title generation also calls this provider without tools.
    // Only agent requests advance the execution scenario.
    const agentRequest = !!request.tools?.length;
    if (agentRequest) count++;
    let calls, reason = 'stop';
    if (agentRequest && count === 1) {
      if (mode === 'ask-write') calls = [tool('ask_user', { title: 'Choose the destination', options: ['A', 'B'] }), write()];
      if (mode === 'finish-write') calls = [finish(), write()];
      if (mode === 'write-finish') calls = [write(), finish()];
      if (mode === 'length') reason = 'length';
    }
    const delta = calls ? { role: 'assistant', tool_calls: calls.map((call, index) => ({ ...call, index })) } : { role: 'assistant', content: mode === 'length' ? 'Incomplete answer because' : 'Final answer' };
    if (calls) reason = 'tool_calls';
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end(`data: ${JSON.stringify({ id: randomUUID(), object: 'chat.completion.chunk', created: 1, model: 'fixture', choices: [{ index: 0, delta, finish_reason: reason }], usage: { prompt_tokens: 40, completion_tokens: 10, total_tokens: 50 } })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise(done => remote.listen(0, '127.0.0.1', done));
  process.env.AGENT_BASE_URL = `http://127.0.0.1:${remote.address().port}/v1`;
  const { createApp } = await import('../dist/app.js');
  let app;
  try {
    app = await createApp(true); const http = app.getHttpAdapter().getInstance(); let cookie = '';
    const api = async (method, path, payload) => {
      const response = await http.inject({ method, url: '/api' + path, payload, headers: cookie ? { cookie } : {} });
      assert.ok(response.statusCode < 300, response.body);
      if (response.cookies.length) cookie = response.cookies.map(c => c.name + '=' + c.value).join('; ');
      return response.json();
    };
    await api('POST', '/auth/register', { email: 'reliability@test.example', password: randomUUID(), name: 'Reliability' });
    const run = async name => {
      mode = name; count = 0;
      const created = await api('POST', '/tasks', { prompt: name, idempotencyKey: randomUUID() });
      for (let i = 0; i < 500; i++) { const result = await api('GET', '/tasks/' + created.id); if (!['queued', 'running'].includes(result.status)) return result; await delay(30); }
      throw Error('task timed out');
    };
    await t.test('ask_user is a side-effect barrier for later siblings', async () => {
      const result = await run('ask-write'); assert.equal(result.status, 'waiting', JSON.stringify({error:result.error, events:result.events.filter(e=>['tool_end','question'].includes(e.type))}));
      assert.equal(result.files.length, 0); assert.ok(result.agent_state.question);
      assert.ok(!result.events.some(e => e.type === 'file_change'));
    });
    await t.test('writing after finish invalidates the former verification', async () => {
      const result = await run('finish-write'); assert.equal(result.status, 'blocked', result.error);
      assert.equal(result.files.length, 1); assert.equal(result.agent_state.verifiedFiles, undefined);
    });
    await t.test('a write followed by verification in one batch verifies the new artifact', async () => {
      const result = await run('write-finish'); assert.equal(result.status, 'completed', result.error);
      assert.equal(result.agent_state.verifiedFiles.length, 1);
      assert.equal(result.agent_state.verifiedFiles[0].id, result.files[0].id);
    });
    await t.test('output length stop remains incomplete and can be resumed', async () => {
      const result = await run('length'); assert.equal(result.status, 'blocked', result.error);
      assert.equal(result.agent_state.responseStopReason, 'length'); assert.equal(result.agent_state.responseIncomplete, true);
      assert.match(result.error, /输出.*容量上限/); assert.ok(result.messages.some(m => m.content.includes('Incomplete answer')));
      mode = 'resumed'; count = 0;
      await api('POST', `/tasks/${result.id}/resume`, { idempotencyKey: randomUUID() });
      let resumed;
      for (let i = 0; i < 500; i++) { resumed = await api('GET', `/tasks/${result.id}`); if (!['queued', 'running'].includes(resumed.status)) break; await delay(30); }
      assert.equal(resumed.status, 'completed', resumed.error); assert.equal(resumed.agent_state.responseIncomplete, false);
    });
  } finally {
    if (app) await app.close(); remote.closeAllConnections(); await new Promise(done => remote.close(done));
    const inside = relative(resolve(tmpdir()), resolve(directory)); assert.ok(inside.startsWith('zelos-reliability-') && !inside.startsWith('..') && !isAbsolute(inside));
    await rm(directory, { recursive: true, force: true });
  }
});
