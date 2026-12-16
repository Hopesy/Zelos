import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { SessionManager } from '@earendil-works/pi-coding-agent';

test('default project runs four children, keeps coordinator available and starts the next drawing automatically', { timeout: 45000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'zelos-project-parallel-'));
  const previousConcurrency = process.env.AGENT_CONCURRENCY;
  delete process.env.AGENT_CONCURRENCY;
  Object.assign(process.env, { DATA_DIR: root, DATABASE_URL: process.env.ZELOS_TEST_DATABASE_URL || '', NODE_ENV: 'test', PI_OFFLINE: '1', AGENT_MODEL: 'fixture', AGENT_API_KEY: 'fixture', AGENT_BASE_URL: 'http://127.0.0.1:1/v1' });
  const { createApp } = await import('../dist/app.js');
  const { Config } = await import('../dist/config.js');
  const { Database } = await import('../dist/database.js');
  const { TasksService } = await import('../dist/tasks.js');
  const { AgentService } = await import('../dist/agent.js');
  const { AgentCoordination } = await import('../dist/agent-coordination.js');
  const { AgentInputs } = await import('../dist/agent-inputs.js');
  const app = await createApp(true), db = app.get(Database), tasks = app.get(TasksService), config = app.get(Config);
  clearInterval(tasks.timer);
  const active = new Set(), started = [], release = new Map(), managers = new Map();
  let peak = 0, coordinatedWithFour = false;
  t.after(async () => {
    for (const done of release.values()) done();
    await app.close();
    if (previousConcurrency === undefined) delete process.env.AGENT_CONCURRENCY;
    else process.env.AGENT_CONCURRENCY = previousConcurrency;
    assert.ok(relative(resolve(tmpdir()), resolve(root)).startsWith('zelos-project-parallel-'));
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  });
  assert.equal(config.concurrency, 4);
  const owner = randomUUID(), parentId = randomUUID();
  await db.query('INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,$3,$4)', [owner, 'parallel@test.example', 'Fixture', 'unused']);
  await db.query("INSERT INTO tasks(id,owner_id,title,prompt,status,source,coordination_id,permission_mode) VALUES($1,$2,'Project','Scheduling fixture','running','a2a',$1,'full')", [parentId, owner]);
  const parent = await db.one('SELECT * FROM tasks WHERE id=$1', [parentId]);
  const children = await tasks.delegate(parent, randomUUID(), { mode: 'parallel', background: true,
    tasks: Array.from({ length: 5 }, (_, index) => ({ title: 'Drawing ' + index, prompt: 'Whole original drawing ' + index, workspace: 'isolated' })) }, new AbortController().signal);
  await db.query("UPDATE tasks SET status='waiting',agent_state='{\"phase\":\"coordinating\"}' WHERE id=$1", [parentId]);
  app.get(AgentService).run = async (task, signal) => {
    if (!task.parent_task_id) {
      coordinatedWithFour ||= active.size === 4;
      let manager = managers.get(task.id);
      if (!manager) {
        manager = SessionManager.create(root, join(root, randomUUID()));
        manager.appendMessage({ role: 'user', content: task.prompt, timestamp: 1 });
        managers.set(task.id, manager);
      }
      const inputs = new AgentInputs(db, task.id, { sessionFile: manager.getSessionFile(), sessionManager: manager, isIdle: true, isStreaming: false, _pendingNextTurnMessages:[],clearQueue() {},
        sendCustomMessage: async value => manager.appendCustomMessageEntry(value.customType, value.content, value.display, value.details) });
      try { let input; while (input = await inputs.next()) await inputs.deliver(input, false); }
      finally { inputs.dispose(); }
      return { outcome: 'completed' };
    }
    assert.equal(task.permission_mode, 'full');
    active.add(task.id); started.push(task.id); peak = Math.max(peak, active.size);
    try {
      await new Promise((done, reject) => {
        const abort = () => reject(signal.reason);
        release.set(task.id, () => { signal.removeEventListener('abort', abort); done(); });
        signal.addEventListener('abort', abort, { once: true });
      });
      return { outcome: 'completed' };
    } finally { active.delete(task.id); }
  };
  const until = async check => {
    for (let n = 0; n < 400; n++) { await tasks.tick(); if (await check()) return; await delay(15); }
    throw Error('Scheduling timeout: ' + JSON.stringify(await db.rows('SELECT title,status,error FROM tasks')));
  };
  await until(() => active.size === 4);
  assert.equal(started.length, 4);
  const queued = children.find(child => !active.has(child.id)), first = started[0];
  assert.ok(queued);
  assert.equal((await db.one('SELECT status FROM tasks WHERE id=$1', [queued.id])).status, 'queued');
  await new AgentCoordination(db).send(owner, first, 'progress-with-four', { to: 'parent', kind: 'information', content: 'All four drawings are progressing.' });
  await until(() => coordinatedWithFour);
  assert.equal(active.size, 4, 'coordinator runs while all four child slots are occupied');
  release.get(first)();
  await until(() => active.has(queued.id));
  assert.equal(active.size, 4);
  assert.equal(peak, 4);
  for (const done of release.values()) done();
  await until(async () => (await db.one('SELECT status FROM tasks WHERE id=$1', [parentId])).status === 'completed');
  assert.equal(new Set(started).size, 5);
  assert.equal(started.length, 5);
  assert.ok((await db.rows('SELECT status FROM tasks WHERE parent_task_id=$1', [parentId])).every(child => child.status === 'completed'));

  await t.test('shared policy replaces the four-child pool and retains valid settings on reload errors',async()=>{
    const limits=config.agentLimits;
    let now=Date.now()+5000;
    const apply=async value=>{
      await writeFile(limits.file,JSON.stringify(value));
      await limits.refresh(now+=4000);
    };
    await apply({global:5,accounts:{[owner]:1}});
    assert.equal(limits.global,5);
    await apply({agent:{maxConcurrency:5,maxChildren:16,maxDepth:1}});
    await apply({agent:{maxConcurrency:0,maxChildren:0}});
    assert.equal(limits.global,5);assert.equal(limits.maxChildren,16);
    const root=await tasks.create(owner,{prompt:'Fan out',permissionMode:'full'},false,false,{source:'a2a',created:async()=>{}});
    await db.query("UPDATE tasks SET status='running' WHERE id=$1",[root.id]);
    const dispatch=n=>tasks.delegate(root,randomUUID(),{mode:'parallel',background:true,
      tasks:Array.from({length:n},(_,i)=>({title:'Work '+i,prompt:'Check evidence',workspace:'isolated'}))},new AbortController().signal);
    await dispatch(5);
    await assert.rejects(dispatch(12),/上限 16/);
    await apply({agent:{maxConcurrency:5,maxChildren:20,maxDepth:1}});
    await dispatch(15);
    await assert.rejects(dispatch(1),/上限 20/);
    await db.query("UPDATE tasks SET status='waiting',agent_state=$2 WHERE id=$1",[root.id,JSON.stringify({phase:'coordinating'})]);
    await until(()=>active.size===5);
    assert.equal(peak,5);
    await tasks.cancel(owner,root.id);
    await until(()=>!active.size);
    assert.equal((await tasks.subtasks(owner,root.id)).length,20);
    await rm(limits.file);await limits.refresh(now+4000);
    assert.equal(limits.global,4);
  });
});
