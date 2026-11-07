import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,relative,resolve} from 'node:path';
import {SqliteDatabase} from '../dist/sqlite-database.mjs';
import {sqliteCatalog} from '../dist/sqlite-catalog.mjs';
const previousHash='c28c33128baabc5b212da1fb6d634627fb9dd6038e72a7ff5275a290e23548a6';
test('activity migration adds the feed without rewriting existing event identities',async t=>{
  const db=await fixture(t);await db.exec('SET LOCAL search_path TO public');
  await db.query("INSERT INTO users(id,email,name,password_hash) VALUES('owner','activity@test','Kept','hash')");
  await db.query("INSERT INTO tasks(id,owner_id,title,prompt,status) VALUES('task','owner','History','Prompt','completed')");
  await db.query("INSERT INTO events(task_id,type,data) VALUES('task','tool_end','{}')");
  db.db.exec('DROP TABLE public__a2a_activity');
  db.db.prepare('UPDATE _zelos_scopes SET source_hash=?').run('f54b9e24c0460daa37b4aef06be5652611a36c66dcd2b3ac0dd9773a7eb4741f');
  await db.exec('SET LOCAL search_path TO public');
  assert.deepEqual((await db.query('SELECT * FROM a2a_activity')).rows,[]);
  assert.equal((await db.query('SELECT id FROM events')).rows[0].id,1);
});
async function fixture(t){
  const root=await mkdtemp(join(tmpdir(),'zelos-sqlite-upgrade-')),db=new SqliteDatabase(join(root,'db.sqlite'));
  t.after(async()=>{await db.close();assert.ok(relative(resolve(tmpdir()),resolve(root)).startsWith('zelos-sqlite-upgrade-'));await rm(root,{recursive:true,force:true,maxRetries:3});});
  return db;
}

test('known additive catalog upgrade preserves public and CLI history and initializes cleanup per scope',async t=>{
  const db=await fixture(t),scopes=['public','cli_'+'a'.repeat(32)];
  for(const scope of scopes){
    await db.exec('SET LOCAL search_path TO "'+scope+'"');
    await db.query("INSERT INTO users(id,email,name,password_hash) VALUES('owner','upgrade@test','Kept','hash')");
    await db.query("INSERT INTO tasks(id,owner_id,title,prompt,status) VALUES('task','owner','History','Prompt','completed')");
    await db.query("INSERT INTO events(task_id,type,data) VALUES('task','kept','{}')");
    // Simulate the prior catalog without either additive table.
    db.db.exec('DROP TABLE "'+scope+'__a2a_activity"; DROP TABLE "'+scope+'__pi_package_cleanup"');
    db.db.exec('DROP TABLE "'+scope+'__service_accounts"');
    db.db.exec('DROP TABLE "'+scope+'__task_model_bindings"; DROP TABLE "'+scope+'__model_profiles"; DROP TABLE "'+scope+'__task_resource_bindings"; DROP TABLE "'+scope+'__service_resource_profiles"');
    db.db.prepare('UPDATE _zelos_scopes SET source_hash=? WHERE name=?').run(previousHash,scope);
  }
  for(const scope of scopes){
    await db.exec('SET LOCAL search_path TO "'+scope+'"');
    assert.equal(db.db.prepare('SELECT source_hash FROM _zelos_scopes WHERE name=?').get(scope).source_hash,sqliteCatalog.sourceHash);
    assert.equal((await db.query('SELECT title FROM tasks')).rows[0].title,'History');
    assert.deepEqual((await db.query('SELECT * FROM pi_package_cleanup')).rows,[]);
    assert.deepEqual((await db.query('SELECT * FROM service_accounts')).rows,[]);
    assert.equal((await db.query("INSERT INTO events(task_id,type,data) VALUES('task','next','{}') RETURNING id")).rows[0].id,2);
    await db.exec('SET LOCAL search_path TO "'+scope+'"');
    assert.equal((await db.query('SELECT count(*) AS n FROM events')).rows[0].n,2,'repeated opening is idempotent');
  }
});

test('unknown catalog and failed additive DDL keep the prior identity and data',async t=>{
  const db=await fixture(t);await db.exec('SET LOCAL search_path TO public');
  await db.query("INSERT INTO users(id,email,name,password_hash) VALUES('owner','upgrade@test','Kept','hash')");
  db.db.prepare('UPDATE _zelos_scopes SET source_hash=?').run('f'.repeat(64));
  await assert.rejects(db.exec('SET LOCAL search_path TO public'),/explicit compatible migration/);
  db.db.prepare('UPDATE _zelos_scopes SET source_hash=?').run(previousHash);
  // A conflicting existing table makes the migration fail before committing.
  await assert.rejects(db.exec('SET LOCAL search_path TO public'),/already exists/);
  assert.equal(db.db.prepare('SELECT source_hash FROM _zelos_scopes').get().source_hash,previousHash);
  assert.equal((await db.query('SELECT name FROM users')).rows[0].name,'Kept');
  db.db.exec('DROP TABLE public__pi_package_cleanup');
  db.db.exec('DROP TABLE public__service_accounts');
  db.db.exec('DROP TABLE public__a2a_activity; DROP TABLE public__task_model_bindings; DROP TABLE public__model_profiles; DROP TABLE public__task_resource_bindings; DROP TABLE public__service_resource_profiles');
  db.db.exec("CREATE TRIGGER fixture_upgrade_abort BEFORE UPDATE ON _zelos_scopes BEGIN SELECT RAISE(ABORT,'fixture interrupted upgrade'); END");
  await assert.rejects(db.exec('SET LOCAL search_path TO public'),/fixture interrupted upgrade/);
  assert.equal(db.db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name='public__pi_package_cleanup'").get().n,0,'table creation rolls back with metadata failure');
  assert.equal(db.db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name='public__service_accounts'").get().n,0);
  assert.equal(db.db.prepare('SELECT source_hash FROM _zelos_scopes').get().source_hash,previousHash);
  db.db.exec('DROP TRIGGER fixture_upgrade_abort');
  await db.exec('SET LOCAL search_path TO public');
  assert.deepEqual((await db.query('SELECT * FROM pi_package_cleanup')).rows,[]);
});

test('service identity migration preserves users, tokens and existing cleanup rows',async t=>{
  const db=await fixture(t);await db.exec('SET LOCAL search_path TO public');
  await db.query("INSERT INTO users(id,email,name,password_hash) VALUES('owner','upgrade@test','Kept','hash')");
  await db.query("INSERT INTO a2a_credentials(id,owner_id,name,token_hash) VALUES('token','owner','Kept','token-hash')");
  db.db.exec('DROP TABLE public__service_accounts');
  db.db.exec('DROP TABLE public__a2a_activity; DROP TABLE public__task_model_bindings; DROP TABLE public__model_profiles; DROP TABLE public__task_resource_bindings; DROP TABLE public__service_resource_profiles');
  db.db.prepare('UPDATE _zelos_scopes SET source_hash=?').run('3a4e257e73379f5923e1e36f34968a0711c52938e2a940bf6ee2893c82f321fa');
  await db.exec('SET LOCAL search_path TO public');
  assert.deepEqual((await db.query('SELECT * FROM service_accounts')).rows,[]);
  assert.equal((await db.query('SELECT token_hash FROM a2a_credentials')).rows[0].token_hash,'token-hash');
  await db.query("INSERT INTO service_accounts(name,owner_id) VALUES('xdterminal-service','owner')");
  await db.exec('SET LOCAL search_path TO public');
  assert.equal((await db.query('SELECT owner_id FROM service_accounts')).rows[0].owner_id,'owner');
});

test('model profile migration preserves existing service identities',async t=>{
  const db=await fixture(t);await db.exec('SET LOCAL search_path TO public');
  await db.query("INSERT INTO users(id,email,name,password_hash) VALUES('owner','upgrade@test','Kept','hash')");
  await db.query("INSERT INTO service_accounts(name,owner_id) VALUES('xdtrace-service','owner')");
  db.db.exec('DROP TABLE public__a2a_activity; DROP TABLE public__task_model_bindings; DROP TABLE public__model_profiles; DROP TABLE public__task_resource_bindings; DROP TABLE public__service_resource_profiles');
  db.db.prepare('UPDATE _zelos_scopes SET source_hash=?').run('ac5bb5a20cbe2883c134dd84ca56b67748c192ce33eb4b846257de9ef0620a22');
  await db.exec('SET LOCAL search_path TO public');
  assert.equal((await db.query('SELECT name FROM service_accounts')).rows[0].name,'xdtrace-service');
  assert.deepEqual((await db.query('SELECT * FROM model_profiles')).rows,[]);
  assert.deepEqual((await db.query('SELECT * FROM task_model_bindings')).rows,[]);
});

test('resource profile migration preserves existing model bindings',async t=>{
  const db=await fixture(t);await db.exec('SET LOCAL search_path TO public');
  await db.query("INSERT INTO users(id,email,name,password_hash) VALUES('owner','resources@test','Kept','hash')");
  await db.query("INSERT INTO tasks(id,owner_id,title,prompt,status) VALUES('task','owner','History','Prompt','completed')");
  await db.query("INSERT INTO task_model_bindings(task_id,owner_id,payload,metadata) VALUES('task','owner','encrypted','{}')");
  db.db.exec('DROP TABLE public__a2a_activity; DROP TABLE public__task_resource_bindings; DROP TABLE public__service_resource_profiles');
  db.db.prepare('UPDATE _zelos_scopes SET source_hash=?').run('755036548e82d940c80b8a355cf9fb92e1813934ab4d00bbaeb700f976385414');
  await db.exec('SET LOCAL search_path TO public');
  assert.equal((await db.query('SELECT payload FROM task_model_bindings')).rows[0].payload,'encrypted');
  assert.deepEqual((await db.query('SELECT * FROM service_resource_profiles')).rows,[]);
  assert.deepEqual((await db.query('SELECT * FROM task_resource_bindings')).rows,[]);
});
