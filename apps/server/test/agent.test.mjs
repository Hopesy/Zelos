import test from 'node:test';
import { answerTitleRequest } from './helpers/model-title-fixture.mjs';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

test('Pi session lifecycle: retry, compaction, steering, resume and host verification', { timeout: 300000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'zelos-agent-'));
  Object.assign(process.env, { DATA_DIR: dir, DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true', AGENT_MODEL: 'fixture', AGENT_API_KEY: 'fixture-agent-key' });
  let mode = '', count = 0, held, seen = [], summarized = 0;
  const callTool = (name, args, id = randomUUID()) => ({ role: 'assistant', tool_calls: [{ index: 0, id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
  const finish = () => callTool('finish_task', { outcome: 'completed', summary: '实际回执与成果核对完成', checks: [{ label: '内容核验', passed: true, evidence: 'read_file 返回 expected-content' }] });
  const plan = status => callTool('update_plan', { steps: [{ id: 'deliver', title: '生成并核验文件', status, ...(status === 'completed' ? { evidence: 'read_file 返回 expected-content' } : {}) }] });
  const send = (res, delta, usage = 40) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end(`data: ${JSON.stringify({ id: randomUUID(), object: 'chat.completion.chunk', created: 1, model: 'fixture', choices: [{ index: 0, delta, finish_reason: delta.tool_calls ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: usage, completion_tokens: 10, total_tokens: usage + 10 } })}\n\ndata: [DONE]\n\n`);
  };
  const remote = createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    const input = JSON.parse(raw);if(answerTitleRequest(input,res))return;seen.push(input); const n = ++count;
    if (mode.startsWith('context-')) {
      const summary = !input.tools?.length;
      const outputCap = input.max_completion_tokens ?? input.max_tokens;
      if (summary && (mode === 'context-summary-fail' || outputCap < 8192)) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end(`data: ${JSON.stringify({id:'incomplete-summary',object:'chat.completion.chunk',created:1,model:'fixture',choices:[{index:0,delta:{role:'assistant',reasoning_content:'unfinished summary reasoning'},finish_reason:'length'}],usage:{prompt_tokens:12000,completion_tokens:outputCap,total_tokens:12000+outputCap}})}\n\ndata: [DONE]\n\n`);return;
      }
      if (summary) { send(res,{role:'assistant',content:'## Goal\nRecover the context test.\n## Progress\nls already completed; do not repeat it.\n## Next Steps\nAnswer CONTEXT_RECOVERED.'});return; }
      if (n === 1) { send(res,{...callTool('ls',{},'context-list-once'),content:'Persisted context evidence. '.repeat(7000)},mode==='context-threshold'?990000:40);return; }
      if (n === 2 && mode !== 'context-threshold') {
        if (mode === 'context-length') {
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          res.end(`data: ${JSON.stringify({id:'context-length',object:'chat.completion.chunk',created:1,model:'fixture',choices:[{index:0,delta:{role:'assistant',reasoning_content:'context capacity reached'},finish_reason:'length'}],usage:{prompt_tokens:1042531,completion_tokens:6045,total_tokens:1048576}})}\n\ndata: [DONE]\n\n`);return;
        }
        res.writeHead(400, {'Content-Type':'application/json'});res.end(JSON.stringify({error:{message:"This model's maximum context length is 1048576 tokens. However, you requested 1049875 tokens. Please reduce the length of the messages or completion."}}));return;
      }
      send(res,{role:'assistant',content:'CONTEXT_RECOVERED'});return;
    }
    if (['retry', 'retry-cancel', 'retry-fail'].includes(mode) && (n === 1 || mode === 'retry-fail')) { res.writeHead(503); res.end(JSON.stringify({ error: { message: 'temporarily overloaded fixture-agent-key' } })); return; }
    if (mode === 'partial-retry' && n === 1) {
      res.writeHead(200, {'Content-Type':'text/event-stream'});
      res.write(`data: ${JSON.stringify({id:'partial',object:'chat.completion.chunk',created:1,model:'fixture',choices:[{index:0,delta:{role:'assistant',content:'PARTIAL_RETRY_TEXT'},finish_reason:null}]})}\n\n`);
      await delay(150); res.end(`data: ${JSON.stringify({error:{message:'temporarily overloaded fixture-agent-key',type:'server_error'}})}\n\n`); return;
    }
    if (mode === 'steer' && n === 1 || mode === 'resume' && n === 3) { held = () => send(res, { role: 'assistant', content: '当前步骤完成' }); res.on('close', () => { held = undefined; }); return; }
    if (mode === 'budget') { send(res, n <= 65 ? callTool('ls', {}) : n === 66 ? finish() : { role: 'assistant', content: 'Finished without host caps' }); return; }
    if (mode === 'tokens') {
      const delta = n === 1 ? callTool('ls', {}) : n === 2
        ? callTool('finish_task', { outcome:'completed', summary:'目录清单已核对', checks:[{label:'目录检查',passed:true,evidence:'ls 已返回目录清单'}] })
        : { role:'assistant', content:'累计用量已记录，任务继续完成。' };
      send(res, delta, 2000001); return;
    }
    if (mode === 'bad-verify') { send(res, n === 1 ? plan('running') : n === 2 ? finish() : n === 3 ? callTool('finish_task', { outcome:'blocked', summary:'仍有未完成步骤', checks:[{label:'计划未完成', passed:false,evidence:'计划步骤还在运行，宿主拒绝完成声明'}] }) : {role:'assistant',content:'尚未完成'}); return; }
    if (mode === 'unverified') { send(res, n === 1 ? callTool('write', { path: 'unverified.txt', content: 'expected-content' }) : { role: 'assistant', content: '没有调用核验工具' }); return; }
    if (mode === 'read-only') { send(res, n === 1 ? callTool('ls', {}) : { role: 'assistant', content: '目录读取完成' }); return; }
    if (mode === 'plan-mode') { send(res,n===1?callTool('write',{path:'must-not-exist.txt',content:'denied'}):n===2?callTool('ls',{}):n===3?plan('pending'):{role:'assistant',content:'已完成分析，以下步骤尚未执行。'});return; }
    if (mode === 'compaction') {
      if (!input.tools?.length) { summarized++; send(res, { role: 'assistant', content: '## Goal\nContinue the user task.\n## Progress\nRead files.\n## Next Steps\nFinish the answer.' }); return; }
      send(res, n === 1 ? { role: 'assistant', content: '此前处理的详细信息 '.repeat(2000) } : { role: 'assistant', content: '完成答复' }, n === 1 ? 6900 : 40);
      if (n > 4) mode = '';
      return;
    }
    if (mode === 'compaction-queue' || mode === 'compaction-cancel' || mode === 'compaction-fail-queue') {
      if(!input.tools?.length&&mode==='compaction-fail-queue'&&n>2){res.writeHead(400,{'Content-Type':'application/json'});res.end(JSON.stringify({error:{message:'fixture summary unavailable'}}));return;}
      if (!input.tools?.length) { held = () => {
        if(mode==='compaction-fail-queue'){res.writeHead(400,{'Content-Type':'application/json'});res.end(JSON.stringify({error:{message:'fixture summary unavailable'}}));}
        else send(res, {role:'assistant',content:'## Goal\nContinue after compaction.\n## Next Steps\nProcess queued inputs.'});
      }; res.on('close', () => { held = undefined; }); return; }
      send(res, {role:'assistant',content:n === 1 ? '详细上下文。'.repeat(2500) : '已处理压缩期间的补充'}, n === 1 ? 6900 : 40); return;
    }
    if (mode === 'verify' || mode === 'resume') {
      const called = input.messages.flatMap(m => m.tool_calls || []).map(c => c.function.name);
      const last = input.messages.at(-1);
      let next;
      if (!called.includes('update_plan')) next = plan('running');
      else if (!called.includes('write')) next = callTool('write', { path: `${mode}-proof.txt`, content: 'expected-content' }, 'persistent-write-id');
      else if (!called.includes('read_file')) next = callTool('read_file', { path: `${mode}-proof.txt` });
      else if (called.filter(n => n === 'update_plan').length < 2) next = plan('completed');
      else if (!called.includes('finish_task')) next = finish();
      else next = { role: 'assistant', content: '已完成实际文件核验。' };
      send(res, next); return;
    }
    send(res, { role: 'assistant', content: '已收到要求并完成回答。' });
  });
  await new Promise(done => remote.listen(0, '127.0.0.1', done));
  process.env.AGENT_BASE_URL = `http://127.0.0.1:${remote.address().port}/v1`;
  const { createApp } = await import('../dist/app.js');
  const { Database } = await import('../dist/database.js');
  const { AgentService } = await import('../dist/agent.js');
  let app = await createApp(true), server = app.getHttpAdapter().getInstance();
  const api = async (method, path, payload, auth = cookie) => {
    const response = await server.inject({ method, url: '/api' + path, payload, headers: auth ? { cookie: auth } : {} });
    return { status: response.statusCode, data: response.json(), cookie: response.cookies.map(c => c.name + '=' + c.value).join('; ') };
  };
  let cookie = '';
  const owner = await api('POST', '/auth/register', { email: 'agent@test.example', password: 'Agent-test-2026', name: 'Agent QA' }); cookie = owner.cookie;
  const other = await api('POST', '/auth/register', { email: 'other@test.example', password: 'Agent-test-2026', name: 'Other' }, '');
  const wait = async (id, predicate = v => !['queued','running'].includes(v.status)) => {
    for (let n = 0; n < 500; n++) { const r = await api('GET', '/tasks/' + id); if (predicate(r.data)) return r.data; await delay(30); }
    throw Error('agent wait timeout');
  };
  let currentTask;
  const start = async (name,options={}) => {
    // A failed assertion in a held-stream case must release its queue slot
    // before the next scenario changes the provider fixture's shared mode.
    if(currentTask){const previous=await api('GET','/tasks/'+currentTask);if(['queued','running','waiting'].includes(previous.data.status)){await api('POST',`/tasks/${currentTask}/cancel`);await wait(currentTask);}}
    mode = name; count = 0; seen = []; held = undefined;
    const r = await api('POST', '/tasks', { prompt: name + ' acceptance', idempotencyKey: randomUUID(),...options }); assert.equal(r.status, 201);currentTask=r.data.id;return currentTask;
  };
  try {
    await t.test('read-only answers settle directly without a synthetic verification turn', async () => {
      const done = await wait(await start('read-only'));
      assert.equal(done.status, 'completed', done.error); assert.equal(count, 2);
      assert.equal(done.agent_state.verificationNeeded, false);
      assert.ok(!done.events.some(event => event.type === 'execution' && event.data.phase === 'verifying'));
      assert.ok(seen[0].tools.some(tool=>tool.function.name==='ls'));
      assert.ok(!seen[0].tools.some(tool=>['write_file','list_files','workspace_exec'].includes(tool.function.name)),'legacy aliases are absent from new model requests');
    });
    await t.test('read-only planning hides mutation tools and completes a proposal without claiming its pending steps ran',async()=>{
      const done=await wait(await start('plan-mode',{permissionMode:'plan'}));
      assert.equal(done.status,'completed',done.error);assert.equal(done.permission_mode,'plan');
      assert.match(done.agent_state.summary,/方案尚未执行/);assert.equal(done.agent_state.steps[0].status,'pending');
      assert.ok(!done.files.some(file=>file.name==='must-not-exist.txt'));
      assert.ok(!seen[0].tools.some(tool=>['write','edit','bash','create_document','finish_task'].includes(tool.function.name)));
      assert.ok(seen[0].tools.some(tool=>tool.function.name==='ls'));
      assert.ok(!done.events.some(event=>event.type==='question'&&event.data.kind==='permission'));
    });
    await t.test('queue delivery policy reaches Pi and can batch two committed steering inputs',async()=>{
      assert.equal((await api('PATCH','/settings',{agent:{steeringMode:'all',followUpMode:'all'}})).status,200);
      const id=await start('steer');await wait(id,()=>!!held);
      const session=app.get(AgentService).runtimes.entries.get(id).session;
      assert.equal(session.steeringMode,'all');assert.equal(session.followUpMode,'all');
      for(const prompt of ['BATCH_FIRST','BATCH_SECOND'])assert.equal((await api('POST',`/tasks/${id}/steer`,{prompt,mode:'steer',idempotencyKey:randomUUID()})).status,201);
      held();const done=await wait(id);assert.equal(done.status,'completed',done.error);
      assert.match(JSON.stringify(seen[1].messages),/BATCH_FIRST/);assert.match(JSON.stringify(seen[1].messages),/BATCH_SECOND/);
      assert.equal(done.events.filter(event=>event.type==='input_delivered').length,2);
      await api('PATCH','/settings',{agent:{steeringMode:'one-at-a-time',followUpMode:'one-at-a-time'}});
    });
    await t.test('followups retain the actual SDK runtime with fresh per-run state', async () => {
      const id = await start('read-only'); await wait(id);
      const service = app.get(AgentService), session = service.runtimes.entries.get(id)?.session;
      assert.ok(session);
      mode = '';
      assert.equal((await api('POST', `/tasks/${id}/messages`, { prompt: '再简要解释一次', idempotencyKey: randomUUID() })).status, 201);
      const done = await wait(id);
      assert.equal(done.status, 'completed', done.error);
      assert.equal(service.runtimes.entries.get(id)?.session, session);
      assert.ok(JSON.stringify(seen.at(-1).messages).includes('再简要解释一次'));
      assert.equal(done.agent_state.tools, 0, 'the new run must not retain the former execution counters');
    });
    await t.test('native transient retry succeeds without retaining prior error or key', async () => {
      const id = await start('retry');
      const waiting = await wait(id, task => task.agent_state?.recovery?.status === 'waiting');
      assert.ok(waiting.agent_state.recovery.retryAt > waiting.agent_state.recovery.startedAt);
      const key = randomUUID();
      assert.equal((await api('POST', `/tasks/${id}/steer`, { prompt: 'DURING_RETRY_STEER', mode: 'steer', idempotencyKey: key })).status, 201);
      const done = await wait(id); assert.equal(done.status, 'completed', done.error);
      assert.equal(done.agent_state.retryCount, 1); assert.ok(done.events.some(e => e.type === 'agent_retry'));
      assert.ok(!JSON.stringify(done).includes('fixture-agent-key')); assert.equal(count, 2);
      assert.match(JSON.stringify(seen[1].messages), /DURING_RETRY_STEER/);
      assert.equal(done.agent_state.recovery.status, 'completed');
      const states = done.events.filter(event => event.type === 'agent_recovery').map(event => event.data.status);
      assert.deepEqual(states, ['waiting', 'running', 'completed']);
      assert.equal(done.agent_state.recovery.messageIds.length, 1);
    });
    await t.test('stopping retry backoff clears recovery and never makes a late request', async () => {
      const id = await start('retry-cancel'); await wait(id, task => task.agent_state?.recovery?.status === 'waiting');
      await api('POST', `/tasks/${id}/cancel`);
      const done = await wait(id); assert.equal(done.status, 'cancelled'); assert.equal(done.agent_state.recovery.status, 'cancelled');
      await delay(1200); assert.equal(count, 1);
    });
    await t.test('partial failed attempts retain explicit recovery identity without entering the next model context', async () => {
      const done = await wait(await start('partial-retry')); assert.equal(done.status, 'completed', done.error); assert.equal(count, 2);
      const failed = done.events.find(event => event.type === 'message_frame' && event.data.final && event.data.stopReason === 'error');
      assert.ok(failed); assert.match(JSON.stringify(failed.data.blocks), /PARTIAL_RETRY_TEXT/);
      assert.ok(done.agent_state.recovery.messageIds.includes(failed.data.id)); assert.equal(done.agent_state.recovery.status, 'completed');
      assert.doesNotMatch(JSON.stringify(seen[1].messages), /PARTIAL_RETRY_TEXT/);
    });
    await t.test('exhausted retries retain the final error and a settled recovery state', async () => {
      const done = await wait(await start('retry-fail')); assert.equal(done.status, 'failed');
      assert.equal(done.agent_state.recovery.status, 'failed'); assert.equal(count, 3);
      assert.equal(done.agent_state.recovery.attempt, 2); assert.doesNotMatch(JSON.stringify(done), /fixture-agent-key/);
    });
    await t.test('plans, file receipts, readback, timing and host verification are durable', async () => {
      const done = await wait(await start('verify')); assert.equal(done.status, 'completed', done.error);
      assert.equal(done.agent_state.steps[0].status, 'completed'); assert.equal(done.agent_state.verifiedFiles.length, 1);
      assert.equal(done.events.filter(e => e.type === 'tool_receipt' && e.data.status === 'completed').length, 1);
      assert.ok(done.events.filter(e => e.type === 'tool_end').every(e => e.data.durationMs >= 0));
      const read = done.events.find(e => e.type === 'tool_end' && e.data.name === 'read_file');
      assert.match(read.data.output.text, /expected-content/);
      assert.ok(done.events.some(e => e.type === 'file_change' && e.data.change.kind === 'created' && e.data.change.lines.some(l => l.text === 'expected-content')));
      assert.ok(done.events.filter(e => e.type === 'tool_receipt').every(e => !e.data.result));
      assert.equal((await api('GET', `/files/${done.files[0].id}/content`)).data.content, 'expected-content');
    });
    await t.test('steering is queued once, processed by Pi, and isolated to task owner', async () => {
      const id = await start('steer'); await wait(id, () => !!held);
      const body = { prompt: '追加一个检查点', mode: 'steer', idempotencyKey: randomUUID() };
      assert.equal((await api('POST', `/tasks/${id}/steer`, body, other.cookie)).status, 404);
      assert.equal((await api('POST', `/tasks/${id}/steer`, body)).status, 201);
      assert.equal((await api('POST', `/tasks/${id}/steer`, body)).status, 201);
      held(); const done = await wait(id); assert.equal(done.status, 'completed', done.error);
      assert.equal(done.messages.filter(m => m.content === body.prompt).length, 1);
      assert.equal(done.events.filter(e => e.type === 'input_delivered').length, 1);
      assert.equal(done.events.find(e => e.type === 'input_delivered').data.persisted, true);
      assert.ok(JSON.stringify(seen.at(-1)).includes(body.prompt));
    });
    await t.test('cancel then process restart resumes native transcript without repeating successful writes', async () => {
      const id = await start('resume'); await wait(id, () => !!held);
      assert.equal((await api('POST', `/tasks/${id}/cancel`)).status, 201); await wait(id);
      await app.close(); app = await createApp(true); server = app.getHttpAdapter().getInstance();
      // A permission selected after stopping must govern continuation as well
      // as a new message. Previously the composer displayed full access while
      // resume silently kept the task's old default permission.
      await app.get(Database).query("UPDATE tasks SET permission_mode='default' WHERE id=$1", [id]);
      const body = { idempotencyKey: randomUUID(), permissionMode: 'full' };
      assert.equal((await api('POST', `/tasks/${id}/resume`, { ...body, permissionMode: 'invalid' })).status, 400);
      assert.equal((await api('POST', `/tasks/${id}/resume`, body, other.cookie)).status, 404);
      assert.equal((await api('POST', `/tasks/${id}/resume`, body)).status, 201);
      assert.equal((await api('POST', `/tasks/${id}/resume`, { ...body, permissionMode: 'default' })).status, 201);
      assert.equal((await app.get(Database).one('SELECT permission_mode FROM tasks WHERE id=$1', [id])).permission_mode, 'full', 'idempotent resume does not change the already accepted permission');
      const done = await wait(id); assert.equal(done.status, 'completed', done.error); assert.equal(done.files.length, 1);
      assert.equal(done.events.filter(e => e.type === 'tool_start' && e.data.name === 'write').length, 1);
      const row = await app.get(Database).one('SELECT session_path FROM tasks WHERE id=$1', [id]);
      assert.match(await readFile(row.session_path, 'utf8'), /persistent-write-id/);
      const latestUser=seen.at(-1).messages.find(message=>message.role==='user'&&JSON.stringify(message.content).includes('继续完成尚未完成的工作。'));
      assert.ok(latestUser);
      assert.doesNotMatch(JSON.stringify(latestUser),/原要求：|已保存步骤：|工具回执（/,'resume reuses native history and fresh checkpoints');
      assert.ok(JSON.stringify(latestUser).length<300,'continuation is a short instruction');
    });
    await t.test('missing completion checks cannot silently mark a tool task complete', async () => {
      const done = await wait(await start('unverified')); assert.equal(done.status, 'blocked'); assert.match(done.error, /核验/);
      const row = await app.get(Database).one('SELECT session_path FROM tasks WHERE id=$1', [done.id]);
      const entries = (await readFile(row.session_path, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
      assert.ok(entries.some(entry => entry.type === 'custom_message' && entry.customType === 'zelos-verification' && entry.display === false));
      assert.ok(!entries.some(entry => entry.type === 'message' && entry.message.role === 'user' && JSON.stringify(entry.message).includes('ZELOS_VERIFY')));
    });
    await t.test('legacy model/tool budgets do not interrupt a multi-round task', async () => {
      await api('PATCH', '/settings', { agent: { maxTurns: 2, maxTools: 2, autoCompact: false } });
      const done = await wait(await start('budget')); assert.equal(done.status, 'completed', done.error);
      assert.equal(count, 67); assert.equal(done.agent_state.turns, 67); assert.equal(done.agent_state.tools, 66);
      assert.equal('maxTurns' in done.agent_state.policy, false); assert.equal('maxTools' in done.agent_state.policy, false);
      await api('PATCH', '/settings', { agent: { autoCompact: true } });
    });
    for (const scenario of ['context-threshold','context-overflow','context-length','context-summary-native-limit','context-summary-fail']) {
      await t.test(`${scenario}: native compaction preserves completed tools and settles honestly`, async () => {
        const done=await wait(await start(scenario));
        const summaries=seen.filter(request=>!request.tools?.length);
        assert.ok(summaries.length>0,'Pi generated a summary');
        assert.ok(summaries.every(request=>(request.max_completion_tokens??request.max_tokens)>=8192),'summary is not capped by the stale 4K custom input');
        assert.ok(seen.filter(request=>request.tools?.length).every(request=>(request.max_completion_tokens??request.max_tokens)>0),'preserve native per-request context protection');
        assert.equal(done.events.filter(event=>event.type==='tool_end'&&event.data.name==='ls').length,1,'completed tool is not replayed');
        const row=await app.get(Database).one('SELECT session_path FROM tasks WHERE id=$1',[done.id]);
        const native=await readFile(row.session_path,'utf8');
        const compacted = done.events.filter(event => event.type === 'agent_compaction');
        assert.ok(compacted.length, 'compaction result is retained in task history');
        for (const {data} of compacted) {
          const progress = done.events.filter(event => event.type === 'agent_recovery' && event.data.id === data.id);
          assert.ok(progress.length >= 2, 'start and end share a durable compaction identity');
          assert.equal(progress[0].data.kind, 'compaction'); assert.equal(progress[0].data.status, 'running');
          assert.equal(data.startedAt, progress[0].data.startedAt); assert.ok(data.finishedAt >= data.startedAt);
          if (data.success) { assert.ok(data.entryId); assert.ok(data.tokensBefore > 0); assert.ok(data.estimatedTokensAfter > 0); assert.ok(data.summary); }
        }
        const billable=await app.get(Database).one("SELECT count(*)::int AS count FROM usage_entries WHERE resource_id=$1 AND purpose <> 'session_title'",[done.id]);
        assert.equal(billable.count,seen.length,'responses and every summary attempt bill exactly once');
        assert.match(native,/Persisted context evidence/,'original history is retained');
        if(scenario==='context-summary-fail') {
          assert.equal(done.status,'failed');assert.equal(done.agent_state.recovery.status,'failed');
          assert.match(done.agent_state.recovery.error,/summary is incomplete/);
          assert.doesNotMatch(native,/"type":"compaction"/,'never install an incomplete summary');
        } else {
          assert.equal(done.status,'completed',done.error);assert.ok(done.agent_state.compactions>=1);
          assert.equal(done.agent_state.responseIncomplete,false);
          assert.ok(done.messages.some(message=>message.content==='CONTEXT_RECOVERED'));
          assert.match(native,/"type":"compaction"/);
          assert.match(JSON.stringify(seen.at(-1).messages),/ls already completed/);
          if(scenario==='context-threshold')assert.equal(seen[1].tools,undefined,'compaction happens before the next tool-loop request');
          else assert.ok(done.events.some(event=>event.type==='agent_compaction'&&event.data.reason==='overflow'&&event.data.success));
          if(scenario==='context-summary-native-limit'){
            // Pi 1.4 requests the selected model's full summary output limit.
            // Lower-budget growth remains exercised by model-summary.test.mjs.
            const model=app.get(AgentService).runtimes.entries.get(done.id)?.session.model;assert.ok(model);
            assert.equal(summaries.length,1);assert.equal(summaries[0].max_completion_tokens??summaries[0].max_tokens,model.maxTokens);
            assert.ok(!done.events.some(event=>event.type==='agent_summary_retry'&&event.data.reason==='length'));
          }
        }
      });
    }
    await t.test('Pi compacts high usage context and persists a summary before continuing', async () => {
      await api('POST', '/models', { provider: 'openai-completions', model: 'fixture', baseUrl: process.env.AGENT_BASE_URL, apiKey: '', options: { contextWindow: 8192, maxOutputTokens: 1024 } });
      const id = await start('compaction'), done = await wait(id); assert.equal(done.status, 'completed', done.error);
      assert.ok(summarized >= 1); assert.ok(done.agent_state.compactions >= 1);
      assert.equal(done.agent_state.recovery.kind, 'compaction'); assert.equal(done.agent_state.recovery.status, 'completed');
      const row = await app.get(Database).one('SELECT session_path FROM tasks WHERE id=$1', [id]);
      assert.match(await readFile(row.session_path, 'utf8'), /"type":"compaction"/);
      assert.equal((await api('POST', `/tasks/${id}/messages`, { prompt: 'Continue after compaction', idempotencyKey: randomUUID() })).status, 201);
      assert.equal((await wait(id)).status, 'completed');
      const compactedRequest = seen.find(request => request.tools?.length && JSON.stringify(request.messages).includes('## Progress'));
      assert.ok(compactedRequest, 'model continued with the compacted summary');
      assert.match(JSON.stringify(compactedRequest.messages), /ZELOS_TASK_CHECKPOINT/);
      assert.match(JSON.stringify(compactedRequest.messages), /Continue after compaction/);
      assert.ok(!(await readFile(row.session_path, 'utf8')).includes('ZELOS_TASK_CHECKPOINT'), 'fresh checkpoint must not bloat the native transcript');
    });
    await t.test('unfinished plans reject premature completion and preserve a blocked outcome', async () => {
      const done = await wait(await start('bad-verify')); assert.equal(done.status,'blocked');
      assert.equal(done.agent_state.steps[0].status,'running');
      assert.ok(done.events.some(e => e.type === 'tool_end' && e.data.name === 'finish_task' && e.data.error));
    });
    await t.test('automatic compaction accepts durable inputs without leaking them into the in-flight summary', async () => {
      const id = await start('compaction-queue');
      await wait(id, task => !!held && task.events.some(event => event.type === 'agent_recovery' && event.data.kind === 'compaction' && event.data.status === 'running'));
      const key = randomUUID(); assert.equal((await api('POST', `/tasks/${id}/steer`, {prompt:'QUEUED_DURING_SUMMARY',mode:'steer',idempotencyKey:key})).status, 201);
      const summary = seen.find(request => !request.tools?.length); assert.ok(summary);
      assert.doesNotMatch(JSON.stringify(summary.messages), /QUEUED_DURING_SUMMARY/);
      held(); const done = await wait(id); assert.equal(done.status, 'completed', done.error);
      assert.match(JSON.stringify(seen.at(-1).messages), /QUEUED_DURING_SUMMARY/);
      assert.equal(done.events.filter(event => event.type === 'input_delivered' && event.data.key === key).length, 1);
      assert.equal(done.agent_state.recovery.status, 'completed');
    });
    await t.test('stopping automatic compaction leaves a settled notice and the original transcript', async () => {
      const id = await start('compaction-cancel'); await wait(id, () => !!held);
      const row = await app.get(Database).one('SELECT session_path FROM tasks WHERE id=$1', [id]);
      await api('POST', `/tasks/${id}/cancel`);
      const done = await wait(id); assert.equal(done.status, 'cancelled'); assert.equal(done.agent_state.recovery.status, 'cancelled');
      assert.equal(done.agent_state.compactions, 0); assert.doesNotMatch(await readFile(row.session_path, 'utf8'), /"type":"compaction"/);
    });
    await t.test('failed threshold maintenance keeps a successful answer valid and delivers queued input',async()=>{
      const id=await start('compaction-fail-queue');await wait(id,()=>!!held);
      const key=randomUUID();await api('POST',`/tasks/${id}/steer`,{prompt:'PENDING_AFTER_FAILED_SUMMARY',mode:'followUp',idempotencyKey:key});
      held();const done=await wait(id);assert.equal(done.status,'completed',done.error);assert.equal(done.agent_state.contextRecoveryFailed,false);
      const calls=count;await delay(400);assert.equal(count,calls,'settled input is not requeued');
      assert.equal(done.events.filter(event=>event.type==='input_delivered'&&event.data.key===key).length,1);
      assert.match(JSON.stringify(seen.at(-1)),/PENDING_AFTER_FAILED_SUMMARY/);
      assert.ok(done.events.some(event=>event.type==='agent_compaction'&&!event.data.success));
    });
    await t.test('usage above former token budgets preserves tool execution, final answers and accounting', async () => {
      const settings = await api('PATCH','/settings',{agent:{maxTokens:1000,autoCompact:false}});
      assert.equal(settings.status,200); assert.equal('maxTokens' in settings.data.settings.agent,false);
      // Existing accounts may still have a pre-removal budget stored in the database.
      await app.get(Database).query("UPDATE users SET settings=jsonb_set(settings,'{agent,maxTokens}','1000'::jsonb) WHERE id=$1",[owner.data.id]);
      const done=await wait(await start('tokens')); assert.equal(done.status,'completed',done.error);
      assert.equal(done.agent_state.phase,'completed'); assert.equal(done.agent_state.tokens,6000033);
      assert.equal('maxTokens' in done.agent_state.policy,false); assert.equal(count,3);
      assert.equal(done.events.filter(event=>event.type==='usage').length,3);
      assert.ok(done.events.some(event=>event.type==='tool_end' && event.data.name==='ls' && !event.data.error));
      assert.ok(done.messages.some(message=>message.content==='累计用量已记录，任务继续完成。'));
      const recorded=await app.get(Database).one("SELECT sum(input_tokens+output_tokens+cache_tokens)::int AS total FROM usage_entries WHERE resource_id=$1 AND kind='tokens' AND purpose <> 'session_title'",[done.id]);
      assert.equal(recorded.total,6000033);
      assert.ok(!JSON.stringify(seen.map(request=>request.messages)).includes('累计 1000 token'));
    });
  } finally { await app.close(); remote.closeAllConnections(); await new Promise(done => remote.close(done)); await rm(dir, { recursive: true, force: true }); }
});
