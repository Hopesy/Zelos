import 'reflect-metadata';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,relative,resolve} from 'node:path';
import {SessionManager} from '@earendil-works/pi-coding-agent';

test('project recovery is bounded, durable, model-only and never replays uncertain tools',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'zelos-project-recovery-'));
  Object.assign(process.env,{DATA_DIR:directory,DATABASE_URL:'',NODE_ENV:'test',PI_OFFLINE:'1'});
  const {Config}=await import('../dist/config.js'),{Database}=await import('../dist/database.js');
  const {ModelRequestFailure,scheduleProjectRecovery,projectResumeBlock}=await import('../dist/project-recovery.js');
  const db=new Database(new Config());await db.onModuleInit();
  try{
    const owner=randomUUID(),id=randomUUID(),scope=randomUUID();
    await db.query('INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,$3,$4)',[owner,'retry@example.test','Fixture','unused']);
    const manager=SessionManager.create(directory,join(directory,'session'));
    manager.appendMessage({role:'user',content:'Continue existing work',timestamp:Date.now()});
    manager.appendMessage({role:'assistant',content:[],api:'openai-completions',provider:'fixture',model:'fixture',stopReason:'error',errorMessage:'Request timed out.',timestamp:Date.now(),usage:{input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}}});
    await db.query("INSERT INTO tasks(id,owner_id,title,prompt,status,coordination_id,session_path) VALUES($1,$2,'Project','Recognize','running',$3,$4)",[id,owner,scope,manager.getSessionFile()]);
    const get=()=>db.one('SELECT * FROM tasks WHERE id=$1',[id]);
    const retry=async(error)=>db.transaction(async tx=>scheduleProjectRecovery(tx,(await tx.query('SELECT * FROM tasks WHERE id=$1',[id])).rows[0],new ModelRequestFailure(error),1000));
    assert.equal(await retry('401 invalid API key'),false);
    assert.equal(await retry('Request timed out.'),true);
    assert.deepEqual((await get()).agent_state.projectRecovery,{attempt:1,maxAttempts:2,status:'waiting',retryAt:31000,error:'Request timed out.'});
    assert.equal(await retry('503 temporarily unavailable'),true);
    assert.equal((await get()).agent_state.projectRecovery.retryAt,121000);
    assert.equal(await retry('Request timed out.'),false);
    assert.equal((await get()).agent_state.projectRecovery.status,'exhausted');
    await db.query("UPDATE tasks SET agent_state='{}' WHERE id=$1",[id]);
    await db.query("INSERT INTO events(task_id,type,data) VALUES($1,'tool_receipt',$2)",[id,JSON.stringify({key:'write:one',status:'started'})]);
    assert.equal(await retry('Request timed out.'),false);
    assert.equal((await get()).agent_state.projectRecovery.status,'blocked');
    await db.query("INSERT INTO events(task_id,type,data) VALUES($1,'tool_receipt',$2)",[id,JSON.stringify({key:'write:one',status:'completed'})]);
    await db.query("UPDATE tasks SET agent_state='{}',stop_requested_at=now() WHERE id=$1",[id]);
    assert.equal(await retry('Request timed out.'),false);
    await db.query('UPDATE tasks SET stop_requested_at=NULL WHERE id=$1',[id]);
    await db.query('UPDATE users SET settings=$2 WHERE id=$1',[owner,JSON.stringify({agent:{retries:0,projectRecoveries:2}})]);
    assert.equal(await retry('Request timed out.'),false);
    await db.query('UPDATE users SET settings=$2 WHERE id=$1',[owner,JSON.stringify({agent:{retries:2,projectRecoveries:0}})]);
    assert.equal(await retry('Request timed out.'),false);
    manager.appendMessage({role:'assistant',content:[{type:'toolCall',id:'pending',name:'write',arguments:{path:'a'}}],api:'openai-completions',provider:'fixture',model:'fixture',stopReason:'toolUse',timestamp:Date.now(),usage:{input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}}});
    assert.match(await db.transaction(async tx=>projectResumeBlock(tx,(await tx.query('SELECT * FROM tasks WHERE id=$1',[id])).rows[0])),/尚未返回/);
  }finally{await db.onApplicationShutdown();assert.ok(relative(resolve(tmpdir()),resolve(directory)).startsWith('zelos-project-recovery-'));await rm(directory,{recursive:true,force:true,maxRetries:5});}
});
