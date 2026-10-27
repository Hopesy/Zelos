import 'reflect-metadata';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,relative,resolve,isAbsolute} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
test('registered cloud environments reconnect previews and queue capacity',{timeout:90000},async()=>{
 const root=await mkdtemp(join(tmpdir(),'zelos-environment-'));Object.assign(process.env,{DATA_DIR:root,DATABASE_URL:'',NODE_ENV:'test',CLOUD_ENVIRONMENT_CAPACITY:'1'});
 const {Config}=await import('../dist/config.js'),{Database}=await import('../dist/database.js'),{WorkspacesService}=await import('../dist/workspaces.js'),{SandboxService}=await import('../dist/sandbox.js');
 const config=new Config(),db=new Database(config);await db.onModuleInit();const sandbox=new SandboxService();let work=new WorkspacesService(config,sandbox,db);
 const owner=randomUUID(),task={id:randomUUID(),owner_id:owner},second={id:randomUUID(),owner_id:owner};
 await db.query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'Environment','unused')",[owner,owner+'@fixture.test']);
 for(const t of[task,second])await db.query("INSERT INTO tasks(id,owner_id,title,prompt,status) VALUES($1,$2,'Environment','','completed')",[t.id,owner]);
 try{
  await work.onApplicationBootstrap();
  await work.run(task,{kind:'code',language:'shell',code:"printf '<h1>Persistent preview</h1>' > index.html"});
  await work.startPreview(task,'python3 -m http.server 4173 --bind 127.0.0.1',4173);
  await work.onApplicationShutdown();work=new WorkspacesService(config,sandbox,db);await work.onApplicationBootstrap();
  assert.equal((await work.status(task)).previewPort,4173);assert.match(Buffer.from((await work.preview(task,'/')).body,'base64').toString(),/Persistent preview/);
  const controller=new AbortController();const waiting=work.run(second,{kind:'code',language:'shell',code:'echo waiting'},controller.signal);const cancelled=assert.rejects(waiting,/取消/);await delay(500);controller.abort();await cancelled;
  assert.equal((await work.status(task)).running,true,'capacity waits must not evict a live preview');
  const admitted=work.run(second,{kind:'code',language:'shell',code:'echo admitted'});await delay(300);await work.stopTask(task);assert.match((await admitted).result.stdout,/admitted/);
  const registered=await db.one('SELECT * FROM cloud_environments WHERE task_id=$1',[second.id]);assert.equal(registered.state,'running');
  await db.query('UPDATE cloud_environments SET busy=true WHERE name=$1',[registered.name]);await work.onApplicationShutdown();work=new WorkspacesService(config,sandbox,db);await work.onApplicationBootstrap();
  assert.equal((await work.status(second)).running,false,'unknown command process is not reattached');
  const rerun=await work.run(task,{kind:'code',language:'shell',code:'cat index.html'});assert.match(rerun.result.stdout,/Persistent preview/);
 }finally{await work.stopTask(task);await work.stopTask(second);await work.onApplicationShutdown();await db.onApplicationShutdown();const inside=relative(resolve(tmpdir()),root);assert.ok(inside.startsWith('zelos-environment-')&&!inside.startsWith('..')&&!isAbsolute(inside));await rm(root,{recursive:true,force:true});}
});
