import 'reflect-metadata';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import runtime from '../runtime-home.cjs';
import paths from '../storage-layout.cjs';
import models from '../model-configuration.cjs';
import { localDatabase } from '../dist/local-database.mjs';
import { databaseSchema } from '../dist/database.js';
import { putObject, readObject } from '../dist/storage.js';
import { Config } from '../dist/config.js';
import { Database } from '../dist/database.js';
import { createBackup,restoreBackup } from '../dist/backup.js';

async function home(t, scope = 'local') {
  const root = await mkdtemp(join(tmpdir(), 'zelos-unified-'));
  await mkdir(join(root, 'state')); runtime.atomicJson(join(root, 'state', 'layout.json'), { version: 2, scope });
  t.after(async () => { await delay(2500); await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); });
  return root;
}
test('shared local database isolates session schemas and serializes transactions across clients', { timeout: 60000 }, async t => {
  const root = await home(t);
  const [a,b] = await Promise.all([localDatabase(root),localDatabase(root,'cli_'+'a'.repeat(32))]);
  try {
    await a.exec(databaseSchema); await b.exec(databaseSchema);
    await a.query("INSERT INTO users(id,email,name,password_hash) VALUES('a','a@local','A','x')");
    await b.query("INSERT INTO users(id,email,name,password_hash) VALUES('b','b@local','B','x')");
    assert.equal((await a.query('SELECT id FROM users')).rows[0].id,'a');
    assert.equal((await b.query('SELECT id FROM users')).rows[0].id,'b');
    await assert.rejects(a.transaction(async tx => { await tx.query("UPDATE users SET name='rollback'"); throw Error('expected'); }), /expected/);
    assert.equal((await a.query('SELECT name FROM users')).rows[0].name,'A');
    const first = a.transaction(async tx => { await tx.query("UPDATE users SET name='committed'"); await delay(50); });
    const second = b.query('SELECT name FROM users'); await first;
    assert.equal((await second).rows[0].name,'B');
    await assert.rejects(localDatabase(root), /正在使用/);
  } finally { await Promise.all([a.close(),b.close()]); }
  await delay(3000);
  const reopened = await localDatabase(root);
  try { assert.equal((await reopened.query('SELECT name FROM users')).rows[0].name,'committed'); } finally { await reopened.close(); }
});
test('account layout and immutable objects preserve independent ownership and reused content', async t => {
  const root=await home(t,'accounts'), bytes=Buffer.from('same bytes');
  const [first,repeat,other]=await Promise.all([putObject(root,'owner-a',bytes),putObject(root,'owner-a',bytes),putObject(root,'owner-b',bytes)]);
  assert.equal(first.path,repeat.path); assert.notEqual(first.path,other.path);
  assert.ok(paths.inside(join(root,'accounts','owner-a'),first.path));
  assert.deepEqual(await readObject(root,'owner-a',first.hash),bytes);
  assert.throws(()=>paths.account(root,'../other'), /标识/);
  await writeFile(first.path,'corrupt'); await assert.rejects(readObject(root,'owner-a',first.hash),/损坏/);
});
test('provider files use credential references and revision conflicts preserve the current secret', async t => {
  const root=await home(t), value={model:{provider:'openai-completions',baseUrl:'https://model.example',model:'test',apiKey:'private-fixture',headers:{'x-private':'private-header'}}};
  models.write(root,value);
  const file=await readFile(join(root,'models.json'),'utf8'), record=JSON.parse(file);
  assert.equal(record.version,2); assert.equal(record.providers[0].protocol,'openai-completions');
  assert.ok(!file.includes('private-fixture')&&!file.includes('private-header'));
  assert.equal(models.read(root).model.apiKey,'private-fixture');
  assert.throws(()=>models.write(root,{...value,model:{...value.model,apiKey:'next'}},{expectedRevision:'old'}),/已变化/);
  assert.equal(models.read(root).model.apiKey,'private-fixture');
});
test('unified logical backup restores account data and content objects into an empty home', {timeout:60000},async t=>{
  const root=await home(t,'accounts'),restored=join(root,'..','restore-'+Date.now());
  t.after(async()=>{await delay(2500);await rm(restored,{recursive:true,force:true,maxRetries:10,retryDelay:200});});
  const prior={DATA_DIR:process.env.DATA_DIR,DATABASE_URL:process.env.DATABASE_URL,NODE_ENV:process.env.NODE_ENV};
  Object.assign(process.env,{DATA_DIR:root,DATABASE_URL:'',NODE_ENV:'test'});
  try{
    const config=new Config(),db=new Database(config);await db.onModuleInit();
    try{await db.query("INSERT INTO users(id,email,name,password_hash) VALUES('owner','backup@local','Backup','hash')");const object=await putObject(root,'owner',Buffer.from('restore-evidence'));
      await db.query("INSERT INTO files(id,owner_id,name,path,size,content_hash) VALUES('file','owner','evidence.txt',$1,$2,$3)",[object.path,object.size,object.hash]);
    }finally{await db.onApplicationShutdown();}
    const bytes=await createBackup(root,'','Unified-backup-test-passphrase');process.env.DATA_DIR=restored;
    await restoreBackup(bytes,'Unified-backup-test-passphrase',restored,'');
    assert.equal(paths.readLayout(restored).scope,'accounts');const next=new Database(new Config());await next.onModuleInit();
    try{const file=await next.one("SELECT * FROM files WHERE id='file'");assert.ok(paths.inside(restored,file.path));assert.equal(await readFile(file.path,'utf8'),'restore-evidence');}finally{await next.onApplicationShutdown();}
  }finally{for(const [key,value]of Object.entries(prior))if(value===undefined)delete process.env[key];else process.env[key]=value;}
});
