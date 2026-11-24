import 'reflect-metadata';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,stat,utimes} from 'node:fs/promises';
import {fixtureLink} from './helpers/fixture-link.mjs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {PGlite} from '@electric-sql/pglite';
import {databaseSchema} from '../dist/database.js';
import {SqliteDatabase} from '../dist/sqlite-database.mjs';
import {migrateSqliteStorage} from '../dist/sqlite-migration.js';
import {localDatabase} from '../dist/local-database.mjs';
import {cleanupStorage} from '../dist/storage-cleanup.mjs';
import {createBackup,restoreBackup} from '../dist/backup.js';
import {Config} from '../dist/config.js';
import {Database} from '../dist/database.js';
const json=async(path,value)=>{await mkdir(join(path,'..'),{recursive:true});await writeFile(path,JSON.stringify(value));};
const makeHome=async(t,version=3)=>{const parent=await mkdtemp(join(tmpdir(),'zelos-sqlite-')),root=join(parent,'home');await json(join(root,'state/layout.json'),{version,scope:'local'});t.after(()=>rm(parent,{recursive:true,force:true,maxRetries:20,retryDelay:200}));return root;};

test('SQLite broker opens long Unicode home paths and authenticates its endpoint',{timeout:15000},async t=>{
  const parent=await makeHome(t),root=join(parent,'中文数据库路径'.repeat(7));await json(join(root,'state/layout.json'),{version:3,scope:'local'});
  assert.ok(Buffer.byteLength(join(root,'state/database.sock'))>108);
  let db=await localDatabase(root);
  try{
    const recordPath=join(root,'state/database-broker.json'),record=JSON.parse(await readFile(recordPath,'utf8'));
    if(process.platform==='linux'){assert.equal(record.address[0],'\0');assert.equal((await stat(recordPath)).mode&0o777,0o600);}
    const {createConnection}=await import('node:net'),{send,receive}=await import('../dist/local-database-wire.mjs');
    const socket=createConnection(record.address);
    try{
      const denied=new Promise((resolve,reject)=>{socket.once('error',reject);receive(socket,resolve);});
      socket.once('connect',()=>send(socket,{id:1,token:'wrong',scope:'public'}));
      assert.match((await denied).error.message,/验证失败/);
    }finally{socket.destroy();}
    await db.query("INSERT INTO users(id,email,name,password_hash) VALUES('long-home','long@test','Long','hash')");
    await db.close();db=await localDatabase(root);assert.equal((await db.query('SELECT name FROM users WHERE id=$1',['long-home'])).rows[0].name,'Long');
  }finally{await db.close();}
});

test('large JSON catalogs revoke availability in bounded time and LIKE remains case-sensitive',async()=>{
  const db=new SqliteDatabase(':memory:');await db.exec('CREATE SCHEMA IF NOT EXISTS public');
  try{
    await db.query("INSERT INTO users(id,email,name,password_hash) VALUES('owner','large@test','Owner','hash')");
    const models=Array.from({length:5000},(_,i)=>({id:'model-'+i,provider:i%2?'retained':'revoked',available:true,metadata:{context:200000,name:'模型 '+i}}));
    await db.query("INSERT INTO tasks(id,owner_id,title,prompt,model_catalog) VALUES('task','owner','Large','Test',$1)",[JSON.stringify({models})]);
    const start=Date.now();await db.query(`UPDATE tasks SET model_catalog=jsonb_set(model_catalog,'{models}',(SELECT jsonb_agg(CASE WHEN item->>'provider'=$1 THEN item||'{"available":false}'::jsonb ELSE item END ORDER BY ord) FROM jsonb_array_elements(model_catalog->'models') WITH ORDINALITY AS entries(item,ord)))`,['revoked']);
    assert.ok(Date.now()-start<5000,'Large catalog update must leave time for the 5-second lock heartbeat');
    const saved=(await db.query('SELECT model_catalog FROM tasks')).rows[0].model_catalog.models;
    assert.equal(saved.length,5000);assert.equal(saved[0].available,false);assert.equal(saved[1].available,true);
    assert.deepEqual((await db.query("SELECT 'ABC' LIKE 'a%' AS exact,'ABC' ILIKE 'a%' AS folded,'history-1' LIKE 'history-%' AS matched")).rows[0],{exact:false,folded:true,matched:true});
  }finally{await db.close();}
});

test('SQLite migration preserves all scopes, microseconds, sequence gaps, secrets and the complete original', {timeout:120000},async t=>{
  const root=await makeHome(t,2),source=new PGlite(join(root,'state/postgres')),scope='cli_'+randomUUID().replaceAll('-','');
  await json(join(root,'models.json'),{version:2,privateFixture:'unchanged'});await json(join(root,'projects/fixture/sessions/history.jsonl'),{text:'original history'});
  try{for(const name of ['public',scope]){
    await source.exec('CREATE SCHEMA IF NOT EXISTS "'+name+'";SET search_path TO "'+name+'";'+databaseSchema);
    if(name==='public')await source.exec('CREATE TABLE harness_schema(id integer PRIMARY KEY CHECK(id=1),version integer NOT NULL);INSERT INTO harness_schema VALUES(1,1)');
    await source.query("INSERT INTO users(id,email,name,password_hash) VALUES('owner','fixture@test','Fixture','hash')");
    await source.query("INSERT INTO tasks(id,owner_id,title,prompt,status,agent_state,created) VALUES('task','owner','History','Test','interrupted',$1,'2026-10-29T01:02:03.123456Z')",[JSON.stringify({str:'保存',nested:[true,null,{z:1,a:2}]})]);
    await source.query("INSERT INTO events(task_id,type,data) VALUES('task','first','\"JSON scalar\"')");
    await source.query("SELECT setval(pg_get_serial_sequence('events','id'),90,true)");
    if(name==='public')await source.query("INSERT INTO files(id,owner_id,name,path,size,starred) VALUES('file','owner','Favorite','fixture',1,true)");
    else await source.exec('ALTER TABLE files DROP COLUMN starred');
  }}finally{await source.close();}
  assert.equal((await migrateSqliteStorage(root,{dryRun:true})).status,'planned');
  const report=await migrateSqliteStorage(root);assert.equal(report.status,'completed');assert.equal(report.instances.length,2);
  assert.equal(await stat(join(root,'state/postgres')).catch(()=>null),null);
  assert.equal(await readFile(join(root,'models.json'),'utf8'),await readFile(join(report.backup,'models.json'),'utf8'));
  assert.equal(await readFile(join(root,'projects/fixture/sessions/history.jsonl'),'utf8'),await readFile(join(report.backup,'projects/fixture/sessions/history.jsonl'),'utf8'));
  const sqlite=new SqliteDatabase(join(root,'state/state.sqlite'));
  assert.equal(sqlite.db.prepare('SELECT starred FROM public__files').get().starred,1);
  try{for(const name of ['public',scope]){
    const task=sqlite.db.prepare('SELECT * FROM "'+name+'__tasks"').get();assert.equal(task.created,'2026-10-29T01:02:03.123456Z');
    await sqlite.exec('SET LOCAL search_path TO "'+name+'"');const value=(await sqlite.query('SELECT agent_state FROM tasks')).rows[0];assert.equal(value.agent_state.nested[2].a,2);
    assert.equal((await sqlite.query("INSERT INTO events(task_id,type,data) VALUES('task','next','{}') RETURNING id")).rows[0].id,91);
    assert.equal((await sqlite.query("SELECT data FROM events WHERE type='first'")).rows[0].data,'JSON scalar');
  }}finally{await sqlite.close();}
  assert.equal((await migrateSqliteStorage(root)).status,'current');
  const old=new PGlite(join(report.backup,'state/postgres'));try{assert.equal((await old.query('SELECT count(*) AS n FROM public.events')).rows[0].n,1);}finally{await old.close();}
});

test('SQLite broker isolates scopes, rolls back errors, fences owners and reopens persisted state', {timeout:60000},async t=>{
  const root=await makeHome(t),[a,b]=await Promise.all([localDatabase(root),localDatabase(root,'cli_'+'a'.repeat(32))]);
  try{
    await a.query("INSERT INTO users(id,email,name,password_hash) VALUES('owner','a@test','A','hash')");await b.query("INSERT INTO users(id,email,name,password_hash) VALUES('owner','b@test','B','hash')");
    await assert.rejects(localDatabase(root),/正在使用/);
    await assert.rejects(a.transaction(async tx=>{await tx.query("UPDATE users SET name='rolled back'");throw Error('fixture rollback');}),/fixture rollback/);
    await Promise.all([a.transaction(async tx=>{await tx.query("UPDATE users SET name='saved'");await delay(40);}),b.query("UPDATE users SET name='B saved'")]);
    await assert.rejects(a.query("INSERT INTO users(id,email,name,password_hash) VALUES('other','a@test','duplicate','hash')"),{code:'23505'});
    await assert.rejects(cleanupStorage(root),/正在使用/);
  }finally{await Promise.all([a.close(),b.close()]);}
  const reopened=await localDatabase(root);try{assert.equal((await reopened.query('SELECT name FROM users')).rows[0].name,'saved');}finally{await reopened.close();}
  assert.equal(JSON.parse(await readFile(join(root,'state/maintenance/cleanup.json'),'utf8')).automatic,true);
});

test('manual and automatic cleanup remove only stale cache/logs, preserve all durable data and skip links',async t=>{
  const root=await makeHome(t),old=new Date(Date.now()-40*86400000),protectedFiles=['models.json','settings.json','projects/p/sessions/history.jsonl','objects/sha256/hash','skills/a/SKILL.md','plugins/registry.json','state/executors/a/receipts/result.json','state/backups/old.json','cache/downloads/result.pdf','cache/tools/python/tool','logs/database-worker.log'];
  for(const file of protectedFiles){await json(join(root,file),{});await utimes(join(root,file),old,old);}
  await json(join(root,'settings.json'),{storage:{cleanup:{cacheDays:7,logDays:30}},desktop:{serverUrl:'preserved'}});
  for(const file of ['cache/previews/stale.png','logs/stale.log','cache/previews/recent.png']){await json(join(root,file),{value:1});if(!file.includes('recent'))await utimes(join(root,file),old,old);}
  const outside=join(root,'..','outside');await json(join(outside,'protected.txt'),{});
  await fixtureLink(outside,join(root,'cache/previews/linked'));
  const plan=await cleanupStorage(root,{dryRun:true});assert.equal(plan.status,'planned');assert.equal(plan.candidates.length,2);assert.ok(plan.skipped.some(p=>p.reason==='link'));
  assert.ok(await stat(join(root,'cache/previews/stale.png')));
  const result=await cleanupStorage(root);assert.equal(result.files,2);
  for(const file of protectedFiles)assert.ok(await stat(join(root,file)),file);
  assert.ok(await stat(join(outside,'protected.txt')));assert.ok(await stat(join(root,'cache/previews/recent.png')));
  assert.equal((await cleanupStorage(root)).files,0);
  // Make automatic maintenance due, then exercise the actual idle broker trigger.
  await rm(join(root,'state/maintenance/cleanup.json'));await json(join(root,'logs/automatic.log'),{});await utimes(join(root,'logs/automatic.log'),old,old);
  const db=await localDatabase(root);await db.close();assert.equal(await stat(join(root,'logs/automatic.log')).catch(()=>null),null);
  assert.equal(JSON.parse(await readFile(join(root,'settings.json'),'utf8')).desktop.serverUrl,'preserved');
});

test('SQLite logical backups restore history and timestamps without copying the live database file',{timeout:60000},async t=>{
  const root=await makeHome(t),restored=join(root,'..','restored'),previous={...process.env};
  Object.assign(process.env,{DATA_DIR:root,DATABASE_URL:'',NODE_ENV:'test'});
  try{
    const db=new Database(new Config());await db.onModuleInit();
    try{await db.query("INSERT INTO users(id,email,name,password_hash) VALUES('owner','backup@test','Backup','hash')");await db.query("INSERT INTO tasks(id,owner_id,title,prompt,status) VALUES('task','owner','History','Prompt','completed')");}finally{await db.onApplicationShutdown();}
    const bytes=await createBackup(root,'','SQLite-backup-fixture-passphrase');process.env.DATA_DIR=restored;
    await restoreBackup(bytes,'SQLite-backup-fixture-passphrase',restored,'');
    const next=new Database(new Config());await next.onModuleInit();try{assert.equal((await next.one("SELECT title FROM tasks WHERE id='task'")).title,'History');}finally{await next.onApplicationShutdown();}
    assert.equal(JSON.parse(await readFile(join(restored,'state/layout.json'),'utf8')).version,3);
  }finally{for(const key of ['DATA_DIR','DATABASE_URL','NODE_ENV'])if(previous[key]===undefined)delete process.env[key];else process.env[key]=previous[key];}
});
