import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,relative,resolve} from 'node:path';
import {SqliteDatabase} from '../dist/sqlite-database.mjs';
import {sqliteCatalog} from '../dist/sqlite-catalog.mjs';
const previousHash='c28c33128baabc5b212da1fb6d634627fb9dd6038e72a7ff5275a290e23548a6';

test('run authority seal upgrades without changing native task history or prior release intent',async t=>{
 const db=await fixture(t);await db.exec('SET LOCAL search_path TO public');
 await db.query("INSERT INTO users(id,email,name,password_hash) VALUES('owner','authority@test','Owner','hash')");
 await db.query("INSERT INTO tasks(id,owner_id,title,prompt,status,agent_state) VALUES('task','owner','Kept','Prompt','waiting','{\"runId\":\"kept\"}')");
 db.db.exec('ALTER TABLE public__tasks DROP COLUMN execution_released_run_id');
 previousCatalog(db,'b1e80da5e370ea4bed5cd44681cdb41873ef129a75113bfab5df563be643d7c1');
 await db.exec('SET LOCAL search_path TO public');
 assert.deepEqual((await db.query('SELECT execution_released_run_id,agent_state,status FROM tasks')).rows,[{execution_released_run_id:null,agent_state:{runId:'kept'},status:'waiting'}]);
});

test('execution dispatch columns upgrade existing receipts and pending cleanup atomically',async t=>{
 const db=await fixture(t);await db.exec('SET LOCAL search_path TO public');
 await db.query("INSERT INTO users(id,email,name,password_hash) VALUES('owner','dispatch@test','Kept','hash')");
 await db.query("INSERT INTO execution_devices(id,owner_id,name,platform,token_hash) VALUES('device','owner','Device','win32','secret')");
 await db.query("INSERT INTO workspace_catalog(id,owner_id,name) VALUES('workspace','owner','Project')");
 await db.query("INSERT INTO execution_calls(id,owner_id,device_id,workspace_id,task_id,digest,status,result) VALUES('call','owner','device','workspace','task','digest','completed','{\"result\":\"kept\"}')");
 await db.query("INSERT INTO execution_releases(id,owner_id,device_id,workspace_id,task_id,run_id,attempts) VALUES('release','owner','device','workspace','task','run',3)");
 db.db.exec('ALTER TABLE public__execution_calls DROP COLUMN run_id; ALTER TABLE public__execution_releases DROP COLUMN requested');
 const hash='35954ea3bd775dcdd26ad8324cb2fd9584caac92cb2b7481602fd8aada5990dc';
 previousCatalog(db,hash);
 db.db.exec("CREATE TRIGGER fixture_dispatch_abort BEFORE UPDATE ON _zelos_scopes BEGIN SELECT RAISE(ABORT,'interrupted dispatch upgrade'); END");
 await assert.rejects(db.exec('SET LOCAL search_path TO public'),/interrupted dispatch upgrade/);
 assert.equal(db.db.prepare('PRAGMA table_info(public__execution_calls)').all().some(row=>row.name==='run_id'),false);
 assert.equal(db.db.prepare('SELECT source_hash FROM _zelos_scopes').get().source_hash,hash);
 db.db.exec('DROP TRIGGER fixture_dispatch_abort');await db.exec('SET LOCAL search_path TO public');
 assert.deepEqual((await db.query('SELECT run_id,result FROM execution_calls')).rows,[{run_id:null,result:{result:'kept'}}]);
 assert.deepEqual((await db.query('SELECT requested,attempts FROM execution_releases')).rows,[{requested:true,attempts:3}]);
 await db.exec('SET LOCAL search_path TO public');assert.equal((await db.query('SELECT token_hash FROM execution_devices')).rows[0].token_hash,'secret');
});

test('execution release queue upgrades the current catalog while preserving credentials and events',async t=>{
 const db=await fixture(t);await db.exec('SET LOCAL search_path TO public');
 await db.query("INSERT INTO users(id,email,name,password_hash) VALUES('owner','release@test','Kept','hash')");
 db.db.exec('DROP TABLE public__execution_releases');previousCatalog(db,'005d8b1fe3a8c06fcee581d63884c59c9e7f54864cf705c13862e2af579643aa');
 await db.exec('SET LOCAL search_path TO public');assert.deepEqual((await db.query('SELECT * FROM execution_releases')).rows,[]);
 assert.equal((await db.query('SELECT password_hash FROM users')).rows[0].password_hash,'hash');
});
test('activity migration adds the feed without rewriting existing event identities',async t=>{
  const db=await fixture(t);await db.exec('SET LOCAL search_path TO public');
  await db.query("INSERT INTO users(id,email,name,password_hash) VALUES('owner','activity@test','Kept','hash')");
  await db.query("INSERT INTO tasks(id,owner_id,title,prompt,status) VALUES('task','owner','History','Prompt','completed')");
  await db.query("INSERT INTO events(task_id,type,data) VALUES('task','tool_end','{}')");
  db.db.exec('DROP TABLE public__execution_releases; DROP TABLE public__a2a_activity');
  previousCatalog(db,'f54b9e24c0460daa37b4aef06be5652611a36c66dcd2b3ac0dd9773a7eb4741f');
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
    // Simulate the prior catalog before the reviewed additive tables.
    db.db.exec('DROP TABLE '+scope+'__execution_releases');
    db.db.exec('DROP TABLE "'+scope+'__a2a_activity"; DROP TABLE "'+scope+'__pi_package_cleanup"');
    db.db.exec('DROP TABLE "'+scope+'__service_accounts"');
    db.db.exec('DROP TABLE "'+scope+'__task_model_bindings"; DROP TABLE "'+scope+'__model_profiles"; DROP TABLE "'+scope+'__task_resource_bindings"; DROP TABLE "'+scope+'__service_resource_profiles"');
    previousCatalog(db,previousHash,scope);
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
  previousCatalog(db,'f'.repeat(64));
  await assert.rejects(db.exec('SET LOCAL search_path TO public'),/explicit compatible migration/);
  previousCatalog(db,previousHash);
  // A conflicting existing table makes the migration fail before committing.
  await assert.rejects(db.exec('SET LOCAL search_path TO public'),/already exists/);
  assert.equal(db.db.prepare('SELECT source_hash FROM _zelos_scopes').get().source_hash,previousHash);
  assert.equal((await db.query('SELECT name FROM users')).rows[0].name,'Kept');
  db.db.exec('DROP TABLE public__pi_package_cleanup');
  db.db.exec('DROP TABLE public__service_accounts');
  db.db.exec('DROP TABLE public__execution_releases; DROP TABLE public__a2a_activity; DROP TABLE public__task_model_bindings; DROP TABLE public__model_profiles; DROP TABLE public__task_resource_bindings; DROP TABLE public__service_resource_profiles');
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
  db.db.exec('DROP TABLE public__execution_releases; DROP TABLE public__a2a_activity; DROP TABLE public__task_model_bindings; DROP TABLE public__model_profiles; DROP TABLE public__task_resource_bindings; DROP TABLE public__service_resource_profiles');
  previousCatalog(db,'3a4e257e73379f5923e1e36f34968a0711c52938e2a940bf6ee2893c82f321fa');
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
  db.db.exec('DROP TABLE public__execution_releases; DROP TABLE public__a2a_activity; DROP TABLE public__task_model_bindings; DROP TABLE public__model_profiles; DROP TABLE public__task_resource_bindings; DROP TABLE public__service_resource_profiles');
  previousCatalog(db,'ac5bb5a20cbe2883c134dd84ca56b67748c192ce33eb4b846257de9ef0620a22');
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
  db.db.exec('DROP TABLE public__execution_releases; DROP TABLE public__a2a_activity; DROP TABLE public__task_resource_bindings; DROP TABLE public__service_resource_profiles');
  previousCatalog(db,'755036548e82d940c80b8a355cf9fb92e1813934ab4d00bbaeb700f976385414');
  await db.exec('SET LOCAL search_path TO public');
  assert.equal((await db.query('SELECT payload FROM task_model_bindings')).rows[0].payload,'encrypted');
  assert.deepEqual((await db.query('SELECT * FROM service_resource_profiles')).rows,[]);
  assert.deepEqual((await db.query('SELECT * FROM task_resource_bindings')).rows,[]);
});

function previousCatalog(db,hash,scope){
 const scopes=scope?[{name:scope}]:db.db.prepare('SELECT name FROM _zelos_scopes').all();
 for(const row of scopes){db.db.exec('DROP TABLE IF EXISTS '+row.name+'__task_file_references');db.db.prepare('UPDATE _zelos_scopes SET source_hash=? WHERE name=?').run(hash,row.name);}
}
