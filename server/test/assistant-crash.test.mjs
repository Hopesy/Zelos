import 'reflect-metadata';
import test from 'node:test';
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,relative,resolve,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
test('forced process death preserves accepted work and never repeats an unknown external effect',{timeout:90000},async()=>{
  const root=await mkdtemp(join(tmpdir(),'zelos-assistant-crash-'));
  Object.assign(process.env,{DATA_DIR:root,DATABASE_URL:'',NODE_ENV:'test',PI_OFFLINE:'1'});
  const child=fork(fileURLToPath(new URL('./assistant-crash-child.mjs',import.meta.url)),[],{windowsHide:true,stdio:['ignore','ignore','pipe','ipc']});
  let stderr='';child.stderr.on('data',d=>stderr+=d);let db;
  try{
    const fixture=await new Promise((resolve,reject)=>{child.once('message',resolve);child.once('exit',()=>reject(Error(stderr)));child.once('error',reject);});
    const exited=new Promise(r=>child.once('exit',r));child.kill('SIGKILL');await exited;
    // Match the filesystem lock's crash expiry; no graceful shutdown is called.
    await delay(31000);
    const {Config}=await import('../dist/config.js'),{Database}=await import('../dist/database.js'),{AssistantStore}=await import('../dist/assistant-store.js'),{TaskAttempts}=await import('../dist/task-attempts.js');
    db=new Database(new Config());await db.onModuleInit();
    const store=new AssistantStore(db,{resolve:async()=>({model:'fixture'})}),attempts=new TaskAttempts(db,store);
    await attempts.recover(new Set(),true);
    const task=await db.one('SELECT * FROM tasks WHERE id=$1',[fixture.child]);assert.equal(task.status,'blocked');assert.match(task.error,/结果尚未确认/);
    const main=await db.one('SELECT * FROM tasks WHERE id=$1',[fixture.main]);
    const replay=await store.startTask(main,'durable-call',fixture.request);assert.equal(replay.id,fixture.child);
    await attempts.recover(new Set(),true);
    assert.equal((await db.one("SELECT count(*)::int AS n FROM tasks WHERE assistant_id=$1 AND kind='assistant_background'",[fixture.assistant])).n,1);
    assert.equal(await readFile(join(root,'external-effect.txt'),'utf8'),'1');
    assert.equal((await db.rows("SELECT id FROM task_attempts WHERE state='active'")).length,0);
  }finally{if(child.exitCode===null)child.kill('SIGKILL');await db?.onApplicationShutdown();const inside=relative(resolve(tmpdir()),root);assert.ok(inside.startsWith('zelos-assistant-crash-')&&!inside.startsWith('..')&&!isAbsolute(inside));await rm(root,{recursive:true,force:true});}
});
