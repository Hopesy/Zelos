import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { AgentInputs } from '../dist/agent-inputs.js';
import { answerTitleRequest } from './helpers/model-title-fixture.mjs';

test('an in-memory input already pulled by Pi cannot be edited before JSONL acknowledgement', async () => {
  const key = randomUUID(), data = { key, prompt: 'accepted', mode: 'steer' }; let queued = [], changes = 0;
  const session = { isStreaming: true, steer: async text => queued.push(text), getSteeringMessages: () => queued, getFollowUpMessages: () => [], clearQueue: () => { queued = []; } };
  const inputs = new AgentInputs({ rows: async () => [{ data }] }, 'fixture', session);
  await inputs.offer(); queued = [];
  await assert.rejects(inputs.edit(key, async () => { changes++; }), /已交给模型/); assert.equal(changes, 0);
});

test('input queue edits, withdrawal and recovery preserve delivery timing under actual Pi', { timeout: 75000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'zelos-input-edit-'));
  let requests = [], first, second, third, releaseFirst, releaseSecond, releaseThird;
  const atFirst = new Promise(done => first = done), atSecond = new Promise(done => second = done), atThird = new Promise(done => third = done);
  const gateFirst = new Promise(done => releaseFirst = done), gateSecond = new Promise(done => releaseSecond = done), gateThird = new Promise(done => releaseThird = done);
  const model = createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw); if (answerTitleRequest(body, res)) return;
    requests.push(body); const count = requests.length;
    if (count === 1) { first(); await gateFirst; } if (count === 2) { second(); await gateSecond; } if (count === 3) { third(); await gateThird; }
    const delta = count === 1 ? { role: 'assistant', tool_calls: [{ index: 0, id: 'list', type: 'function', function: { name: 'ls', arguments: '{}' } }] } : { role: 'assistant', content: '已处理当前输入' };
    res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.end(`data: ${JSON.stringify({ id: randomUUID(), object: 'chat.completion.chunk', created: 1, model: 'fixture', choices: [{ index: 0, delta, finish_reason: delta.tool_calls ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 60, completion_tokens: 10, total_tokens: 70 } })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise(done => model.listen(0, '127.0.0.1', done));
  Object.assign(process.env, { DATA_DIR: dir, DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true', AGENT_MODEL: 'fixture', AGENT_API_KEY: 'input-edit-fixture', AGENT_BASE_URL: `http://127.0.0.1:${model.address().port}/v1`, AGENT_HEADERS_JSON: '{}', PI_OFFLINE: '1' });
  const { createApp } = await import('../dist/app.js'), { Database } = await import('../dist/database.js'), { AgentService } = await import('../dist/agent.js');
  const app = await createApp(true), http = app.getHttpAdapter().getInstance(), db = app.get(Database), agent = app.get(AgentService);
  const api = async (method, path, body, cookie) => { const r = await http.inject({ method, url: '/api' + path, payload: body, headers: cookie ? { cookie } : {} }); return { status: r.statusCode, data: r.json(), cookie: r.cookies.map(c => `${c.name}=${c.value}`).join('; ') }; };
  try {
    const owner = await api('POST', '/auth/register', { email: 'input-edit@test.example', name: 'Queue', password: randomUUID() });
    const other = await api('POST', '/auth/register', { email: 'input-edit-other@test.example', name: 'Other', password: randomUUID() });
    const task = (await api('POST', '/tasks', { prompt: 'List workspace then answer' }, owner.cookie)).data; await atFirst;
    const keyA = randomUUID(), keyB = randomUUID(), keyC = randomUUID();
    const append = (key, prompt) => api('POST', `/tasks/${task.id}/steer`, { prompt, mode: 'followUp', idempotencyKey: key }, owner.cookie);
    assert.equal((await append(keyA, 'ORIGINAL_DRAFT_A')).status, 201); assert.equal((await append(keyB, 'WITHDRAWN_REQUIREMENT_B')).status, 201); assert.equal((await append(keyC, 'KEPT_REQUIREMENT_C')).status, 201);
    assert.equal((await api('GET', `/tasks/${task.id}/inputs`, undefined, other.cookie)).status, 404);
    assert.equal((await api('PATCH', `/tasks/${task.id}/inputs/${keyA}`, { version: 1, prompt: 'cross owner', mode: 'steer' }, other.cookie)).status, 404);
    const edited = await api('PATCH', `/tasks/${task.id}/inputs/${keyA}`, { version: 1, prompt: 'EDITED_REQUIREMENT_A', mode: 'followUp' }, owner.cookie); assert.equal(edited.status, 200, JSON.stringify(edited));
    assert.equal((await api('PATCH', `/tasks/${task.id}/inputs/${keyA}`, { version: 1, prompt: 'stale edit', mode: 'steer' }, owner.cookie)).status, 409);
    assert.equal((await api('DELETE', `/tasks/${task.id}/inputs/${keyB}`, { version: 1 }, owner.cookie)).status, 200);
    const list = (await api('GET', `/tasks/${task.id}/inputs`, undefined, owner.cookie)).data.items;
    assert.deepEqual(list.filter(i => i.status === 'pending').map(i => i.key), [keyA,keyC], 'editing must preserve accepted FIFO order, with pending entries before settled history');
    assert.equal(list.at(-1).key, keyB);
    assert.equal(list.find(i => i.key === keyB).status, 'cancelled'); assert.equal(list.find(i => i.key === keyA).version, 2);
    const editedMessage = await db.one("SELECT content FROM messages WHERE id=$1", [list.find(i => i.key === keyA).messageId]); assert.equal(editedMessage.content, 'EDITED_REQUIREMENT_A');
    // Fail an edit transaction after native queue removal; the original queue must return.
    const originalTx = db.transaction.bind(db); db.transaction = operation => originalTx(async tx => { const value = await operation(tx); throw Error('injected edit commit failure'); });
    assert.equal((await api('PATCH', `/tasks/${task.id}/inputs/${keyC}`, { version: 1, prompt: 'ROLLED_BACK_C', mode: 'steer' }, owner.cookie)).status, 500); db.transaction = originalTx;
    releaseFirst(); await atSecond;
    const secondText = JSON.stringify(requests[1].messages);
    for (const text of ['ORIGINAL_DRAFT_A','WITHDRAWN_REQUIREMENT_B','EDITED_REQUIREMENT_A','KEPT_REQUIREMENT_C','ROLLED_BACK_C']) assert.ok(!secondText.includes(text), `${text} leaked before follow-up delivery`);
    releaseSecond(); await atThird;
    const delivered = requests[2].messages.filter(message => message.role === 'user').map(message => JSON.stringify(message.content)).join('\n');
    assert.ok(delivered.includes('EDITED_REQUIREMENT_A')); assert.ok(!delivered.includes('KEPT_REQUIREMENT_C'), 'Pi default follow-up mode processes one message at a time'); assert.ok(!delivered.includes('WITHDRAWN_REQUIREMENT_B')); assert.ok(!delivered.includes('ORIGINAL_DRAFT_A')); assert.ok(!delivered.includes('ROLLED_BACK_C'));
    assert.equal((await api('DELETE', `/tasks/${task.id}/inputs/${keyA}`, { version: 2 }, owner.cookie)).status, 409);
    releaseThird();
    for (let n = 0; n < 1200; n++) { if (!agent.sessions.has(task.id)) break; await delay(20); }
    assert.ok(!agent.sessions.has(task.id), 'task must settle');
    const finalMessages = requests.at(-1).messages.filter(message => message.role === 'user').map(message => JSON.stringify(message.content)).join('\n');
    assert.ok(finalMessages.includes('KEPT_REQUIREMENT_C')); assert.ok(finalMessages.indexOf('EDITED_REQUIREMENT_A') < finalMessages.indexOf('KEPT_REQUIREMENT_C')); assert.ok(!finalMessages.includes('ROLLED_BACK_C')); assert.ok(!finalMessages.includes('WITHDRAWN_REQUIREMENT_B'));
    const history = (await api('GET', `/tasks/${task.id}/inputs`, undefined, owner.cookie)).data.items; assert.equal(history.find(i => i.key === keyA).status, 'delivered');
    const detail = (await api('GET', `/tasks/${task.id}`, undefined, owner.cookie)).data;
    const cancelledMessage = detail.messages.find(message => message.id === list.find(i => i.key === keyB).messageId);
    assert.equal((await api('POST', `/tasks/${task.id}/conversation/messages/${cancelledMessage.id}/replay`, { action:'edit', prompt:'withdrawn replay', idempotencyKey:randomUUID() }, owner.cookie)).status, 409);
    // Queued business messages can precede an answer in the DB while belonging
    // to a later native turn. Regeneration must follow the assistant's entry ID.
    const firstAnswer = detail.messages.find(message => message.role === 'assistant'), beforeReplay = requests.length;
    const replay = await api('POST', `/tasks/${task.id}/conversation/messages/${firstAnswer.id}/replay`, { action:'regenerate', idempotencyKey:randomUUID() }, owner.cookie);
    assert.equal(replay.status, 201, JSON.stringify(replay));
    for (let n=0; n<1000; n++) { const row=await db.one('SELECT status FROM tasks WHERE id=$1',[replay.data.id]); if (!['queued','running'].includes(row.status)) break; await delay(20); }
    const replayMessages = JSON.stringify(requests[beforeReplay].messages);
    assert.match(replayMessages, /List workspace then answer/);
    assert.doesNotMatch(replayMessages, /EDITED_REQUIREMENT_A|KEPT_REQUIREMENT_C|WITHDRAWN_REQUIREMENT_B/);
    await t.test('idle nextTurn and context-only extension messages retain native delivery semantics across leases',async()=>{
      const settle=async id=>{for(let n=0;n<800;n++){const value=(await api('GET',`/tasks/${id}`,undefined,owner.cookie)).data;if(!['running','queued'].includes(value.status))return value;await delay(20);}throw Error('did not settle');};
      const created=await api('POST','/tasks',{prompt:'Deferred input fixture'},owner.cookie);assert.equal(created.status,201);
      const id=created.data.id;assert.equal((await settle(id)).status,'completed');
      const session=agent.runtimes.entries.get(id).session,before=requests.length;
      await session.sendCustomMessage({customType:'deferred-fixture',content:'NEXT_TURN_ONLY',display:false},{deliverAs:'nextTurn'});
      assert.equal((await settle(id)).status,'completed');assert.equal(requests.length,before);
      assert.equal((await db.rows("SELECT id FROM events WHERE task_id=$1 AND type='input_delivered'",[id])).length,0);
      await api('POST',`/tasks/${id}/messages`,{prompt:'Now consume deferred context'},owner.cookie);
      const consumed=await settle(id);assert.equal(consumed.status,'completed',consumed.error);
      const nativeMessages=()=>JSON.stringify(requests.at(-1).messages.filter(message=>!JSON.stringify(message.content).includes('[ZELOS_TASK_CHECKPOINT]')));
      assert.equal(nativeMessages().split('NEXT_TURN_ONLY').length-1,1);
      assert.equal(consumed.events.filter(event=>event.type==='input_delivered').length,1);
      const current=agent.runtimes.entries.get(id).session,count=requests.length;
      await current.sendCustomMessage({customType:'context-fixture',content:'CONTEXT_ONLY_NOTICE',display:true},{triggerTurn:false});
      const shown=await settle(id);assert.equal(shown.status,'completed',shown.error);assert.equal(requests.length,count,'context-only message must not call a model');
      const notices=shown.events.filter(event=>event.type==='message_frame'&&event.data.role==='custom'&&event.data.final);assert.equal(notices.length,1);
      await agent.releaseSession(id);await api('POST',`/tasks/${id}/messages`,{prompt:'Read persisted context'},owner.cookie);
      const restored=await settle(id);assert.equal(restored.status,'completed',restored.error);
      assert.equal(restored.events.filter(event=>event.type==='message_frame'&&event.data.role==='custom'&&event.data.final).length,1,'resume must not duplicate an already-rendered custom message');
      assert.equal(nativeMessages().split('CONTEXT_ONLY_NOTICE').length-1,1);
    });
    await t.test('stopped tasks allow unconsumed edits without restarting, and reject persisted native consumption', async () => {
      const id = randomUUID(), key = randomUUID(), path = join(dir, 'stopped-session.jsonl');
      await db.query("INSERT INTO tasks(id,owner_id,title,prompt,status,session_path) VALUES($1,$2,'Stopped','Stopped','cancelled',$3)", [id, owner.data.id, path]);
      await db.query("INSERT INTO events(task_id,type,data) VALUES($1,'agent_input',$2)", [id, JSON.stringify({ key, prompt: 'stopped pending', mode: 'followUp', version: 1 })]);
      const before = requests.length;
      assert.equal((await api('PATCH', `/tasks/${id}/inputs/${key}`, { version: 1, prompt: 'updated while stopped', mode: 'steer' }, owner.cookie)).status, 200);
      await writeFile(path, JSON.stringify({ id: 'real-entry', type: 'message', message: { role: 'user', content: `[补充指令 ${key}]\nupdated while stopped` } }) + '\n');
      assert.equal((await api('DELETE', `/tasks/${id}/inputs/${key}`, { version: 2 }, owner.cookie)).status, 409); assert.equal(requests.length, before);
      const newKey = randomUUID(); await db.query("INSERT INTO events(task_id,type,data) VALUES($1,'agent_input',$2)", [id, JSON.stringify({ key: newKey, prompt: 'safe to withdraw', mode: 'followUp', version: 1 })]);
      assert.equal((await api('DELETE', `/tasks/${id}/inputs/${newKey}`, { version: 1 }, owner.cookie)).status, 200);
      const row = await db.one('SELECT status FROM tasks WHERE id=$1', [id]); assert.equal(row.status, 'cancelled');
    });
  } finally {
    releaseFirst(); releaseSecond(); releaseThird(); await app.close(); model.closeAllConnections(); await new Promise(done => model.close(done));
    const rel = relative(resolve(tmpdir()), resolve(dir)); if (rel.startsWith('zelos-input-edit-') && !rel.startsWith('..') && !isAbsolute(rel)) await rm(dir, { recursive: true, force: true });
  }
});
