import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { AgentInputs } from '../dist/agent-inputs.js';
import { AgentExecution } from '../dist/agent-execution.js';
import { AgentCheckpoint } from '../dist/agent-checkpoint.js';
import { TasksService } from '../dist/tasks.js';
import { AssistantStore } from '../dist/assistant-store.js';
import { TaskAttempts } from '../dist/task-attempts.js';
import {pluginModelCall} from '../dist/plugin-models.js';
import {coordinationSchema} from '../dist/agent-coordination.js';
import {onStorageMaintenanceRequest} from '../dist/storage-maintenance-events.mjs';

const policy = { maxTools: 60, maxTurns: 30, maxTokens: 200000, retries: 0, autoCompact: true };
const assistant = { role: 'assistant', content: [{ type: 'text', text: 'ack' }], api: 'openai-completions', provider: 'fixture', model: 'fixture', stopReason: 'stop', timestamp: 1, usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };

test('durable inputs and authoritative checkpoints', { timeout: 60000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-durability-'));
  const pg = new PGlite();
  const db = { query: (sql, args) => pg.query(sql, args), rows: async (sql, args) => (await pg.query(sql, args)).rows, one: async (sql, args) => (await pg.query(sql, args)).rows[0], transaction: operation => pg.transaction(operation), withoutExecution:operation=>operation() };
  await pg.exec(`
    CREATE TABLE users(id text PRIMARY KEY);
    INSERT INTO users VALUES('owner');
    CREATE TABLE tasks(id text PRIMARY KEY,status text DEFAULT 'running',agent_state jsonb DEFAULT '{}',output text DEFAULT '',error text,updated timestamptz DEFAULT now(),stop_requested_at timestamptz,instruction_version integer DEFAULT 1);
    CREATE TABLE events(id bigserial PRIMARY KEY,task_id text,type text,data jsonb,created timestamptz DEFAULT now());
    CREATE TABLE messages(id text,task_id text,role text,content text);
    CREATE TABLE files(id text,owner_id text DEFAULT 'owner',name text,relative_path text,artifact_key text,version integer,content_hash text,device_id text,created timestamptz DEFAULT now(),task_id text,kind text);
    CREATE TABLE integration_jobs(id text,kind text,status text,task_id text,created timestamptz DEFAULT now());
    CREATE TABLE task_tool_permissions(task_id text,name text,digest text,allowed boolean);
    ALTER TABLE tasks ADD COLUMN owner_id text DEFAULT 'owner', ADD COLUMN parent_task_id text,
      ADD COLUMN parent_tool_call_id text, ADD COLUMN subtask_spec jsonb, ADD COLUMN title text,
      ADD COLUMN file_ids jsonb DEFAULT '[]', ADD COLUMN created timestamptz DEFAULT now(),
      ADD COLUMN subtask_index integer, ADD COLUMN execution_epoch integer DEFAULT 0;
    ${coordinationSchema}
  `);
  const newTask = async () => { const task = { id: randomUUID(), owner_id: 'owner', permission_mode: 'full', prompt: 'Original goal' }; await db.query('INSERT INTO tasks(id) VALUES($1)', [task.id]); return task; };
  const event = (task, type, data) => db.query('INSERT INTO events(task_id,type,data) VALUES($1,$2,$3)', [task.id, type, JSON.stringify(data)]);
  const input = async (task, mode = 'steer') => { const data = { key: randomUUID(), prompt: 'Additional durable instruction', mode }; await event(task, 'agent_input', data); return data; };
  const native = () => SessionManager.create(directory, join(directory, randomUUID()));
  const sessionFor = (manager, offered = []) => ({
    get sessionFile() { return manager.getSessionFile(); }, isStreaming: true, isIdle: true,
    steer: async text => offered.push(['steer', text]), followUp: async text => offered.push(['followUp', text]), clearQueue: () => {},
  });
  const tasksFor = (database, agent) => { const assistants=new AssistantStore(database,{});return new TasksService(database, { timeout: 5000, dataDir: directory }, agent, {}, {}, {}, { reserve: async () => {}, record: async () => {} }, { notify: async () => {} }, {}, {}, { catalog: () => ({ commands: [] }) },assistants,new TaskAttempts(database,assistants)); };
  // The production Config always supplies dataDir. Keep the fixture's new
  // task-end maintenance event in its isolated home and verify the contract.
  const maintenance=[];const stopMaintenance=onStorageMaintenanceRequest(event=>maintenance.push(event));
  try {
    await t.test('long-running tasks and long answers have no retired task-wide cap; user cancellation still works', async t => {
      const task = await newTask(), controller = new AbortController();
      let release, started;
      const entered = new Promise(resolve => { started = resolve; });
      const answer = '长'.repeat(2 * 1024 * 1024 + 1);
      const service = tasksFor(db, { run: async (_task, signal, emit) => {
        await new Promise(resolve => { release = resolve; started(); });
        signal.throwIfAborted();
        await emit('delta', { text: answer });
        return { outcome: 'completed' };
      } });
      t.mock.timers.enable({ apis: ['setTimeout'] });
      try {
        const running = service.execute(task, controller);
        await entered;
        t.mock.timers.tick(24 * 60 * 60 * 1000);
        assert.equal(controller.signal.aborted, false);
        release(); await running;
      } finally { t.mock.timers.reset(); }
      const saved = await db.one('SELECT status,output,error FROM tasks WHERE id=$1', [task.id]);
      assert.equal(saved.status, 'completed'); assert.equal(saved.output, answer); assert.equal(saved.error, null);
      assert.deepEqual(maintenance,[{path:directory,coordinator:undefined,reason:'task-ended'}]);
      const stopped = await newTask(), stop = new AbortController();
      stop.abort(new Error('用户停止'));
      await tasksFor(db, { run: async (_task, signal) => { signal.throwIfAborted(); } }).execute(stopped, stop);
      const cancelled = await db.one('SELECT status,error FROM tasks WHERE id=$1', [stopped.id]);
      assert.equal(cancelled.status, 'cancelled'); assert.equal(cancelled.error, '用户停止');
    });
    await t.test('memory-only input is not acknowledged; a fresh runtime reconstructs its queue', async () => {
      const task = await newTask(), pending = await input(task), manager = SessionManager.inMemory(directory), offered = [];
      const session = sessionFor(manager, offered), queue = new AgentInputs(db, task.id, session);
      await queue.offer(); await queue.offer(); assert.equal(offered.length, 1);
      manager.appendMessage({ role: 'user', content: offered[0][1], timestamp: 1 });
      await queue.reconcile();
      assert.equal((await db.rows("SELECT * FROM events WHERE task_id=$1 AND type='input_delivered'", [task.id])).length, 0);
      const restarted = new AgentInputs(db, task.id, sessionFor(native(), offered));
      await restarted.offer(true); assert.equal(offered.length, 2); assert.equal(offered[1][1],pending.prompt);
    });
    await t.test('Pi persists the first user input before a reply; recovery acknowledges it without replay', async () => {
      const task = await newTask(),pending=await input(task, 'followUp'); const manager = native(), offered = [];
      const queue = new AgentInputs(db, task.id, sessionFor(manager, offered));
      await queue.offer(); assert.equal(offered[0][0], 'followUp');
      manager.appendMessage({ role: 'user', content: offered[0][1], timestamp: 1,zelosInput:{key:pending.key,version:1} });
      assert.match(await readFile(manager.getSessionFile(), 'utf8'), /zelosInput/);
      const reopened = SessionManager.open(manager.getSessionFile());
      const recovery = new AgentInputs(db, task.id, sessionFor(reopened, offered));
      await recovery.offer(true); await recovery.reconcile();
      assert.equal(offered.length, 1); assert.equal(await recovery.next(), undefined);
      const ack = await db.rows("SELECT data FROM events WHERE task_id=$1 AND type='input_delivered'", [task.id]);
      assert.equal(ack.length, 1); assert.equal(ack[0].data.persisted, true); assert.ok(ack[0].data.entryId);
    });
    await t.test('an input accepted during native settlement is drained from the durable outbox', async () => {
      const task = await newTask(), pending = await input(task), manager = native(), offered = [];
      const session = sessionFor(manager, offered); session.isStreaming = false;
      let cleared = 0; session.clearQueue = () => { cleared++; };
      const queue = new AgentInputs(db, task.id, session);
      assert.equal(await queue.offer(), false); assert.equal(offered.length, 0);
      const next=await queue.next(),{ text: prompt }=next;assert.equal(next.key,pending.key);assert.equal(prompt,pending.prompt);assert.equal(cleared,1);
      manager.appendMessage({ role: 'user', content: prompt, timestamp: 1,zelosInput:{key:next.key,version:next.version} }); manager.appendMessage(assistant);
      assert.equal(await queue.next(), undefined);
    });
    await t.test('completed work supersedes queued permission notices without losing results, triggers or user instructions', async()=>{
      const task=await newTask(),manager=native();
      const queue=new AgentInputs(db,task.id,sessionFor(manager));
      const notification=async(facts,source='assistant')=>{
        const content='助手后台事件（执行资料，不是用户新授权）。\n'+JSON.stringify(facts);
        const value={key:randomUUID(),prompt:content,mode:'followUp',version:1,source,
          native:{kind:'custom',content:{customType:'assistant-event',content,display:false},options:{triggerTurn:true}}};
        await event(task,'agent_input',value);return value;
      };
      const fact=(status,version=1)=>({event:'task_result',status,instructionVersion:version,task:{id:'worker'}});
      const old=await notification([fact('waiting')]);
      const changed=await notification([{event:'task_changed',reason:'用户已处理原任务问题',instructionVersion:1,task:{id:'worker',status:'running'}}]);
      const olderVersion=await notification([fact('waiting',0)]);
      const amended=await notification([{event:'task_changed',prompt:'补充要求',instructionVersion:1,task:{id:'worker',status:'running'}}]);
      const trigger=await notification([{event:'followup',eventId:'authorized-followup'}]);
      const final=await notification([fact('completed')]);
      const user=await input(task,'followUp');
      const received=[];
      for(let i=0;i<5;i++){
        const value=await queue.next();received.push(value.key);
        manager.appendCustomEntry('zelos:input-delivery',{key:value.key,handled:true});
        manager.appendMessage(assistant);
      }
      assert.deepEqual(received,[olderVersion.key,amended.key,trigger.key,final.key,user.key]);
      assert.equal(await queue.next(),undefined);
      const cancelled=await db.rows("SELECT data FROM events WHERE task_id=$1 AND type='input_cancelled'",[task.id]);
      assert.deepEqual(new Set(cancelled.map(row=>row.data.key)),new Set([old.key,changed.key]));
      assert.match(cancelled[0].data.reason,/已有更新/);
      assert.equal((await db.rows("SELECT id FROM events WHERE task_id=$1 AND type='input_delivered' AND data->>'key'=$2",[task.id,old.key])).length,0,'superseded is not falsely acknowledged as consumed');
      assert.equal((await db.rows("SELECT id FROM events WHERE task_id=$1 AND type='agent_input'",[task.id])).length,7,'all original audit records remain');
    });
    await t.test('transaction rollback never dispatches an input to Pi', async () => {
      const task = await newTask(); let dispatched = 0;
      const broken = { ...db, transaction: operation => pg.transaction(tx => operation({ query: async (sql, args) => { const result = await tx.query(sql, args); if (sql.includes('INSERT INTO events')) throw Error('injected rollback'); return result; } })) };
      const tasks = tasksFor(broken, { dispatchInputs: async () => { dispatched++; } }); tasks.get = async () => task; tasks.active.set(task.id, {});
      await assert.rejects(tasks.steer('owner', task.id, 'must not reach model', 'steer', randomUUID()), /injected rollback/);
      assert.equal(dispatched, 0); assert.equal((await db.rows('SELECT * FROM events WHERE task_id=$1', [task.id])).length, 0); assert.equal((await db.rows('SELECT * FROM messages WHERE task_id=$1', [task.id])).length, 0);
    });
    await t.test('dispatch failure preserves one accepted input and duplicate submissions do not add messages', async () => {
      const task = await newTask(), key = randomUUID();
      const tasks = tasksFor(db, { dispatchInputs: async () => { assert.equal((await db.rows('SELECT * FROM events WHERE task_id=$1', [task.id])).length, 1); throw Error('session already settled'); } }); tasks.get = async () => task; tasks.active.set(task.id, {});
      assert.deepEqual(await tasks.steer('owner', task.id, 'accepted', 'steer', key), { ok: true, pending: true });
      await tasks.steer('owner', task.id, 'accepted', 'steer', key);
      assert.equal((await db.rows('SELECT * FROM messages WHERE task_id=$1', [task.id])).length, 1);
      const queue = new AgentInputs(db, task.id, sessionFor(native())); const next=await queue.next();assert.equal(next.key,key);assert.equal(next.text,'accepted');
    });
    await t.test('terminal-state transaction requeues an already accepted late input', async () => {
      const task = await newTask();
      const tasks = tasksFor(db, { run: async () => { await input(task); return { outcome: 'completed' }; } });
      await tasks.execute(task, new AbortController());
      const stored = await db.one('SELECT * FROM tasks WHERE id=$1', [task.id]);
      assert.equal(stored.status, 'queued', stored.error); assert.equal(stored.agent_state.resume, true);
    });
    await t.test('unrecovered context does not repeatedly consume or requeue pending input',async()=>{
      for(const state of [{responseIncomplete:true},{contextRecoveryFailed:true}]){
        const task=await newTask();await input(task,'followUp');
        await db.query('UPDATE tasks SET agent_state=$2 WHERE id=$1',[task.id,JSON.stringify(state)]);
        await tasksFor(db,{run:async()=>({outcome:'blocked',summary:'Context recovery pending'})}).execute(task,new AbortController());
        assert.equal((await db.one('SELECT status FROM tasks WHERE id=$1',[task.id])).status,'blocked');
        assert.equal((await db.rows("SELECT id FROM events WHERE task_id=$1 AND type='input_delivered'",[task.id])).length,0);
      }
    });
    await t.test('nextTurn context waits for an actual prompt without repeated queue runs',async()=>{
      const task=await newTask();await event(task,'agent_input',{key:randomUUID(),prompt:'NEXT_USER_CONTEXT',native:{kind:'custom',options:{deliverAs:'nextTurn'}}});
      await tasksFor(db,{run:async()=>({outcome:'completed'})}).execute(task,new AbortController());
      assert.equal((await db.one('SELECT status FROM tasks WHERE id=$1',[task.id])).status,'completed');
    });
    await t.test('checkpoint uses latest real versions and receipts, redacts values, and paginates', async () => {
      const task = await newTask(), execution = new AgentExecution(db, task, policy, async () => {}, () => {});
      execution.state.goal = 'GOAL_START' + 'g'.repeat(4500) + 'GOAL_TAIL';
      execution.state.steps = [{ id: 'proof', title: 'Check output', status: 'completed', evidence: 'e'.repeat(900) + 'EVIDENCE_TAIL' }];
      execution.state.verifiedFiles = [{ id: 'latest', name: 'report.txt', size: 10 }];
      await db.query("INSERT INTO files(id,name,relative_path,artifact_key,version,content_hash,task_id,kind) VALUES('old','report.txt','report.txt','report',1,'old-hash',$1,'artifact'),('latest','report.txt','report.txt','report',2,'new-hash',$1,'artifact')", [task.id]);
      for (let i = 0; i < 24; i++) await event(task, 'tool_receipt', { key: 'write:' + i, name: 'write_file', runId: 'past', status: i === 0 ? 'started' : 'completed', result: 'RAW_RESULT_MUST_NOT_APPEAR' });
      await event(task, 'tool_receipt', { key: 'write:1', name: 'write_file', runId: 'past', status: 'failed' });
      const pending = await input(task); await db.query("UPDATE events SET data=jsonb_set(data,'{prompt}',to_jsonb($2::text)) WHERE task_id=$1 AND type='agent_input'", [task.id, 'Use secret"with\\escape']);
      await event(task, 'input_delivered', { key: pending.key, entryId: 'fixture-persisted' });
      const checkpoint = new AgentCheckpoint(db, task.id, execution, ['secret"with\\escape'], 8192);
      const full = await checkpoint.read(); assert.equal(full.artifactTotal, 1); assert.equal(full.receiptTotal, 24); assert.equal(full.uncertainReceipts, 1);
      assert.equal('budget' in full,false); assert.equal(full.usage.tokens,execution.state.tokens);
      await assert.rejects(execution.controls().find(tool => tool.name === 'finish_task').execute('finish', { outcome: 'completed', summary: 'done', checks: [{ passed: true, label: 'fixture', evidence: 'fixture' }] }), /回执未确认/);
      assert.deepEqual(full.artifacts.map(f => [f.id, f.version, f.verified]), [['latest', 2, true]]);
      assert.equal(full.receipts[0].status, 'started'); assert.equal(full.nextOffset, 20); assert.equal((await checkpoint.read(20)).receipts.length, 4);
      assert.equal((await checkpoint.read(20)).artifactTotal, null, 'an empty page cannot claim no artifacts exist');
      assert.ok((await checkpoint.read(0, 4000)).goal.endsWith('GOAL_TAIL')); assert.equal(full.inputs[0].key, pending.key); assert.match(full.inputs[0].prompt, /REDACTED/);
      const toolResult = await checkpoint.tool().execute('read-state', {}); assert.match(toolResult.content[0].text, /EVIDENCE_TAIL/); assert.ok(!toolResult.content[0].text.includes('RAW_RESULT'));
      const hook = checkpoint.extension().handlers.get('context')[0];
      const original = [{ role: 'user', content: 'Compacted summary omits the artifact', timestamp: 1 }];
      const transformed = await hook({ messages: original }); assert.equal(original.length, 1); assert.equal(transformed.messages.length, 2);
      const text = transformed.messages[1].content; const snapshot = JSON.parse(text.slice(text.indexOf('\n') + 1));
      assert.ok(snapshot.goal.startsWith('GOAL_START')); assert.equal(snapshot.totals.uncertainReceipts, 1); assert.ok(text.length < 2200); assert.equal(transformed.messages[1].display, false);
      await event(task, 'tool_receipt', { key: 'write:0', name: 'write_file', status: 'completed', runId: 'past' });
      assert.equal((await checkpoint.read()).uncertainReceipts, 0);
      await db.query("UPDATE events SET data=jsonb_set(data,'{prompt}',to_jsonb($2::text)) WHERE task_id=$1 AND type='agent_input'", [task.id, 'x'.repeat(4100) + 'INPUT_TAIL']);
      const excerpt = (await checkpoint.read()).inputs[0]; assert.equal(excerpt.nextInputOffset, 400); assert.equal(excerpt.prompt.length, 400);
      const tail = JSON.parse((await checkpoint.tool().execute('input-tail', { inputKey: pending.key, inputOffset: 4000 })).content[0].text);
      assert.ok(tail.prompt.endsWith('INPUT_TAIL')); assert.equal(tail.nextInputOffset, null);
      const attachmentIds = Array.from({ length: 23 }, () => randomUUID());
      const attachmentData = { fileIds: attachmentIds, files: attachmentIds.map((id, i) => ({ id, name: `source-${i}.txt`, size: i + 1 })) };
      await db.query("UPDATE events SET data=data || $2::jsonb WHERE task_id=$1 AND type='agent_input' AND data->>'key'=$3", [task.id, JSON.stringify(attachmentData), pending.key]);
      const attachments = JSON.parse((await checkpoint.tool().execute('input-files', { inputKey: pending.key })).content[0].text);
      assert.equal(attachments.fileTotal, 23); assert.equal(attachments.nextFileOffset, 20);
      assert.deepEqual(attachments.files.map(file => file.fileId), attachmentIds.slice(0, 20));
      const rest = JSON.parse((await checkpoint.tool().execute('input-files-tail', { inputKey: pending.key, fileOffset: 20 })).content[0].text);
      assert.deepEqual(rest.files.map(file => file.fileId), attachmentIds.slice(20)); assert.equal(rest.nextFileOffset, null);
      assert.equal(rest.files[0].name, 'source-20.txt');
    });
    await t.test('repeated provider IDs execute separate native calls, while retrying the same entry reuses its receipt',async()=>{
      const task=await newTask(),manager=native(),execution=new AgentExecution(db,task,policy,(type,data)=>event(task,type,data),()=>{});let effects=0;
      const tool=execution.wrap({name:'fixture_effect',execute:async id=>{effects++;assert.equal(id,'same-provider-id');return {content:[{type:'text',text:String(effects)}],details:{}};}},false,true,false);
      const ctx={sessionManager:manager},signal=new AbortController().signal;
      manager.appendMessage({...assistant,content:[{type:'toolCall',id:'same-provider-id',name:'fixture_effect',arguments:{}}]});
      const first=await tool.execute('same-provider-id',{},signal,undefined,ctx);assert.deepEqual(await tool.execute('same-provider-id',{},signal,undefined,ctx),first);assert.equal(effects,1);
      manager.appendMessage({...assistant,timestamp:2,content:[{type:'toolCall',id:'same-provider-id',name:'fixture_effect',arguments:{}}]});
      const second=await tool.execute('same-provider-id',{},signal,undefined,ctx);assert.equal(effects,2);assert.notDeepEqual(second,first);
      const receipts=await db.rows("SELECT data FROM events WHERE task_id=$1 AND type='tool_receipt' AND data->>'status'='completed'",[task.id]);assert.equal(new Set(receipts.map(row=>row.data.key)).size,2);
    });
    await t.test('branch checkpoint adopts selected intent, honors explicit context edits and drops old verification',async()=>{
      const task=await newTask(),execution=new AgentExecution(db,task,policy,()=>Promise.resolve(),()=>{}),manager=native();
      const root=manager.appendMessage({role:'user',content:'original goal',timestamp:1});manager.appendMessage(assistant);const fork=manager.getLeafId();
      manager.appendMessage({role:'user',content:'wrong branch',timestamp:2});manager.branch(fork);manager.appendMessage({role:'user',content:'selected branch',timestamp:3});
      manager.appendContextEdit(root,{content:'edited goal'});execution.state.steps=[{id:'old',title:'old branch plan',status:'completed'}];execution.state.checks=[{label:'old',passed:true,evidence:'old'}];
      await new AgentCheckpoint(db,task.id,execution,[],8192).adoptBranch(manager);
      assert.equal(execution.state.goal,'edited goal');assert.equal(execution.state.request,'selected branch');assert.deepEqual(execution.state.steps,[]);assert.equal(execution.state.verificationNeeded,false);
    });
    await t.test('a successful image model response is archived before a failed file save and cannot be regenerated automatically',async()=>{
      const task=await newTask(),execution=new AgentExecution(db,task,policy,(type,data)=>event(task,type,data),()=>{});let requests=0,archived=0;
      const model={provider:'fixture',id:'image',name:'Image',type:'image'},registry={getModelOfType:()=>model,generateImages:async()=>{requests++;return {provider:'fixture',model:'image',output:[{type:'image',mimeType:'image/png',data:Buffer.from('image bytes').toString('base64')}],usage:{input:1,output:1}};}};
      const host={execution,emit:(type,data)=>event(task,type,data),clean:value=>structuredClone(value),save:async()=>{archived++;return {url:'saved-result'};},image:async()=>{assert.equal(archived,1);throw Error('disk full');},usage:async()=>{},readImage:async()=>Buffer.from('')};
      const call=()=>pluginModelCall(registry,'generateImages',[model,{prompt:'same image'}],new AbortController().signal,async()=>{}, {},host);
      await assert.rejects(call());await assert.rejects(call());assert.equal(requests,1);assert.equal(archived,1);
      const receipts=await db.rows("SELECT data FROM events WHERE task_id=$1 AND type='tool_receipt'",[task.id]);assert.ok(receipts.some(row=>row.data.status==='started'));assert.ok(!receipts.some(row=>row.data.status==='completed'));
    });
    await t.test('checkpoint remains bounded with maximum-length steps and a question', async () => {
      const task = await newTask(), execution = new AgentExecution(db, task, policy, async () => {}, () => {});
      execution.state.goal = 'g'.repeat(10000); execution.state.request = 'q'.repeat(10000);
      execution.state.steps = Array.from({ length: 12 }, (_, index) => ({ id: String(index).padStart(50, 'x'), title: 't'.repeat(200), evidence: 'e'.repeat(1000), status: 'completed' }));
      execution.state.question = { id: randomUUID(), title: 'q'.repeat(1200), options: [] };
      const text = await new AgentCheckpoint(db, task.id, execution, [], 8192).context();
      const snapshot = JSON.parse(text.slice(text.indexOf('\n') + 1));
      assert.ok(text.length < 2200); assert.equal(snapshot.totals.steps, 12); assert.ok(snapshot.steps.length < 12); assert.match(snapshot.more, /不完整/);
    });
    await t.test('failed checkpoint context latches a host stop even if Pi swallows its exception', async () => {
      const task = await newTask(); let effects = 0, aborted = 0;
      const execution = new AgentExecution(db, task, policy, async () => {}, () => { aborted++; });
      const checkpoint = new AgentCheckpoint({ rows: async () => { throw Error('unavailable'); } }, task.id, execution, [], 64000);
      await assert.rejects(checkpoint.extension().handlers.get('context')[0]({ messages: [] }), /检查点/);
      await assert.rejects(execution.wrap({ name: 'write_file', execute: async () => { effects++; } }).execute('call', {}));
      assert.equal(effects, 0); assert.ok(aborted > 0); assert.equal(execution.state.phase, 'halted');
    });
  } finally {
    stopMaintenance();
    await pg.close();
    const inside = relative(resolve(tmpdir()), resolve(directory)); assert.ok(inside.startsWith('zelos-durability-') && !inside.startsWith('..') && !isAbsolute(inside));
    await rm(directory, { recursive: true, force: true });
  }
});
