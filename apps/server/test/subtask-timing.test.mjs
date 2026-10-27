import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { subtaskExecutionTimingSql } from '../src/subtask-timing.ts';

test('subtask execution time is reconstructed from durable running intervals', async t => {
  const pg = new PGlite();
  try {
    await pg.exec(`CREATE TABLE tasks(id text PRIMARY KEY,status text,agent_state jsonb,created timestamptz,updated timestamptz);
      CREATE TABLE events(id bigserial PRIMARY KEY,task_id text,type text,data jsonb,created timestamptz);
      CREATE INDEX event_task ON events(task_id,id);`);
    const task = async id => pg.query("INSERT INTO tasks VALUES($1,'queued','{}',to_timestamp(0),to_timestamp(0))", [id]);
    const event = async (id,type,at,data) => {
      await pg.query('INSERT INTO events(task_id,type,data,created) VALUES($1,$2,$3,to_timestamp($4))', [id,type,JSON.stringify(data),at]);
      if (type==='state') await pg.query('UPDATE tasks SET status=$2,updated=to_timestamp($3) WHERE id=$1', [id,data.status,at]);
      if (type==='execution') await pg.query('UPDATE tasks SET agent_state=$2 WHERE id=$1', [id,JSON.stringify(data)]);
    };
    const state = (id,at,status) => event(id,'state',at,{status});
    const execution = (id,at,phase='running',extra={}) => event(id,'execution',at,{runId:'run',phase,...extra});
    const timing = async id => (await pg.query(`SELECT (${subtaskExecutionTimingSql}) AS timing FROM tasks WHERE id=$1`,[id])).rows[0].timing;
    const duration = (value,now) => value.elapsedMs+(value.runningSince===null?0:Math.max(0,now-value.runningSince));

    await t.test('queue time is excluded, repeated snapshots do not double count, completion freezes',async()=>{
      await task('a');await state('a',10,'queued');
      assert.deepEqual(await timing('a'),{elapsedMs:0,runningSince:null});
      await state('a',120,'running');await execution('a',121,'preparing');await execution('a',150);
      assert.equal(duration(await timing('a'),180000),60000);
      await execution('a',185,'compacting');await execution('a',190,'verifying');await state('a',200,'completed');
      assert.deepEqual(await timing('a'),{elapsedMs:80000,runningSince:null});
      // A later title/metadata update and a stored execution snapshot are not new work.
      await pg.query("UPDATE tasks SET updated=to_timestamp(90000) WHERE id='a'");await execution('a',90001);
      assert.deepEqual(await timing('a'),{elapsedMs:80000,runningSince:null});
    });
    await t.test('live authorization and extension waits pause even when status remains running',async()=>{
      await task('permission');await state('permission',10,'running');await execution('permission',20,'waiting',{question:{id:'q',kind:'permission'}});
      await event('permission','question',21,{id:'q'});await execution('permission',25,'running',{question:{id:'q'}});
      assert.deepEqual(await timing('permission'),{elapsedMs:10000,runningSince:null});
      await event('permission','question_answer',1000,{questionId:'q',live:true});await state('permission',1000,'running');await execution('permission',1000);
      assert.equal(duration(await timing('permission'),1005000),15000);
      await execution('permission',1010,'waiting',{question:{id:'extension',kind:'extension'}});
      await execution('permission',2000);await event('permission','question_dismissed',2000,{questionId:'extension'});
      await state('permission',2010,'completed');
      assert.deepEqual(await timing('permission'),{elapsedMs:30000,runningSince:null});
    });
    await t.test('user and coordinator waits, recovery delay and interruption gaps do not accumulate',async()=>{
      await task('resume');await state('resume',10,'running');await execution('resume',20,'waiting',{question:{id:'q'}});await state('resume',21,'waiting');
      await event('resume','question_answer',1000,{questionId:'q',live:false});await state('resume',1000,'queued');
      await state('resume',1200,'running');await execution('resume',1200);await state('resume',1210,'interrupted');
      await state('resume',3000,'queued');await state('resume',3100,'running');await execution('resume',3100);
      await execution('resume',3110,'coordinating');await state('resume',3111,'waiting');
      await state('resume',5000,'queued');await state('resume',5100,'running');await execution('resume',5100);await state('resume',5110,'queued');
      assert.deepEqual(await timing('resume'),{elapsedMs:40000,runningSince:null});
      await state('resume',6000,'running');await execution('resume',6000);await state('resume',6010,'completed');
      assert.deepEqual(await timing('resume'),{elapsedMs:50000,runningSince:null});
    });
    await t.test('failed, stopped and blocked children retain only their own completed intervals',async()=>{
      for(const status of ['failed','cancelled','blocked']){
        await task(status);await state(status,10,'queued');await state(status,100,'running');await state(status,130,status);
        assert.deepEqual(await timing(status),{elapsedMs:30000,runningSince:null});
      }
      assert.equal((await timing('a')).elapsedMs,80000);
      await task('never-ran');assert.deepEqual(await timing('never-ran'),{elapsedMs:0,runningSince:null});
    });
  } finally { await pg.close(); }
});
