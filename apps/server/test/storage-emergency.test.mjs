import 'reflect-metadata';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, stat, readdir, utimes, link, symlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import lockfile from 'proper-lockfile';
import { StorageEmergencyReserve, emergencyReserveBytes } from '../dist/storage-emergency.mjs';
import { StorageWriteError, storageWriteError, storageErrorFromWire } from '../dist/storage-errors.mjs';
import { SqliteDatabase } from '../dist/sqlite-database.mjs';
import { openStorageLedger } from '../dist/storage-ledger.mjs';
import { localDatabase } from '../dist/local-database.mjs';
import { LocalExecutor } from '../dist/executor/local.js';
import { Database } from '../dist/database.js';
import { resolveStorageBudget } from '../dist/storage-budget.mjs';
import { fixtureLink } from './helpers/fixture-link.mjs';

const full = () => Object.assign(Error('private path / SQL must stay local'), { code: 'ENOSPC' });
async function directory(t) {
  // The budgeted runner removes this capsule after every database/process has
  // closed. Removing it in an earlier test hook races Windows SQLite handles.
  assert.ok(process.env.ZELOS_TEST_TEMP,'run through test-storage-governance.mjs');
  const parent=resolve(process.env.ZELOS_TEST_TEMP),path=await mkdtemp(join(parent,'emergency-'));
  return path;
}
async function executorFixture(t) {
  const base=await directory(t),root=join(base,'project'),state=join(base,'executor');await mkdir(root);await mkdir(state);
  const grant={id:randomUUID(),root,name:'emergency'},executors=[];
  const make=()=>{const executor=new LocalExecutor(state,[grant],async()=>true);executors.push(executor);return executor;};
  const executor=make();await executor.initialize();
  t.after(async()=>{for(const item of executors)await item.close();});
  const call={version:1,id:randomUUID(),taskId:randomUUID(),runId:'emergency',workspaceId:grant.id,tool:'write',args:{path:'result.txt',content:'once'},deadline:Date.now()+30000};
  return {root,state,executor,call,make};
}

test('control reserve releases real allocated bytes, preserves restart cooldown and refills after recovery',async t=>{
  const base=await directory(t),file=join(base,'reserve'),guard=new StorageEmergencyReserve(file,{resumeBytes:0,cooldownMs:60000});
  assert.equal(guard.initialize().state,'ready');assert.equal((await stat(file)).size,1048576);
  const before=await readFile(file),time=(await stat(file)).mtimeMs;
  assert.ok(before.subarray(4096).some(byte=>byte!==0));guard.status();assert.equal((await stat(file)).mtimeMs,time);
  const error=guard.handle(full());assert.equal(error.code,'STORAGE_DISK_FULL');assert.equal(error.details.controlReserveReleased,true);
  assert.equal((await stat(file)).size,4096);assert.equal(error.cause.code,'ENOSPC');assert.ok(!JSON.stringify(error.details).includes('private'));
  const restarted=new StorageEmergencyReserve(file,{resumeBytes:0});assert.equal(restarted.initialize().state,'pressure');
  assert.throws(()=>restarted.assertReady(),{code:'STORAGE_CONTROL_PRESSURE'});
  const old=new Date(Date.now()-61000);await utimes(file,old,old);
  assert.equal(restarted.prepare().state,'ready');assert.equal((await stat(file)).size,emergencyReserveBytes);
  assert.deepEqual((await readdir(base)).sort(),['reserve']);
});

test('reserve recovery obeys volume headroom and a failed refill stays small',async t=>{
  const base=await directory(t),file=join(base,'reserve'),guard=new StorageEmergencyReserve(file,{resumeBytes:Number.MAX_SAFE_INTEGER,cooldownMs:0});
  assert.equal(guard.initialize().state,'pressure');assert.equal((await stat(file)).size,4096);
  guard.resumeBytes=0;const write=guard.write.bind(guard);
  t.mock.method(guard,'write',(fd,bytes,offset)=>{if(offset>=4096)throw full();return write(fd,bytes,offset);});
  assert.throws(()=>guard.prepare(),{code:'ENOSPC'});assert.equal((await stat(file)).size,4096);
  t.mock.restoreAll();
  // A filesystem timestamp can be ahead of Date.now() even in the same millisecond.
  const ahead=new Date(Date.now()+1000);await utimes(file,ahead,ahead);
  assert.equal(guard.prepare().state,'ready');
});

test('four independent processes release one shared reserve without growing the directory',async t=>{
  const base=await directory(t),file=join(base,'reserve'),guard=new StorageEmergencyReserve(file);guard.initialize();
  const module=new URL('../dist/storage-emergency.mjs',import.meta.url).href;
  const code=`import {StorageEmergencyReserve} from ${JSON.stringify(module)};const guard=new StorageEmergencyReserve(process.argv[1]);const failure=guard.handle(Object.assign(Error('full'),{code:'ENOSPC'}));if(failure.code!=='STORAGE_DISK_FULL')process.exitCode=1;`;
  await Promise.all(Array.from({length:4},async()=>{const child=spawn(process.execPath,['--input-type=module','-e',code,file],{windowsHide:true,stdio:'pipe'});let error='';child.stderr.on('data',bytes=>error+=bytes);assert.equal((await once(child,'exit'))[0],0,error);}));
  assert.equal(guard.status().state,'pressure');assert.equal((await stat(file)).size,4096);
  assert.deepEqual(await readdir(base),['reserve']);
});

test('an occupied control lock and unsafe paths preserve the original failure and external sentinel',async t=>{
  const base=await directory(t),file=join(base,'reserve'),guard=new StorageEmergencyReserve(file);guard.initialize();
  const unlock=await lockfile.lock(file);try{const error=guard.handle(full());assert.equal(error.code,'STORAGE_DISK_FULL');assert.equal(error.details.controlReserveReleased,false);assert.equal(guard.status().state,'ready');}finally{await unlock();}
  const outside=join(base,'outside'),alias=join(base,'alias');await mkdir(outside);await writeFile(join(outside,'sentinel'),'keep');
  await link(join(outside,'sentinel'),join(base,'hardlink'));
  assert.throws(()=>new StorageEmergencyReserve(join(base,'hardlink')).initialize(),{code:'STORAGE_UNSAFE_PATH'});
  await fixtureLink(outside,alias);
  const unsafe=new StorageEmergencyReserve(join(alias,'sentinel'));assert.throws(()=>unsafe.status(),{code:'STORAGE_UNSAFE_PATH'});
  assert.equal(unsafe.handle(full()).code,'STORAGE_DISK_FULL');assert.equal(await readFile(join(outside,'sentinel'),'utf8'),'keep');
});

test('real SQLite FULL auto-rolls back; original code survives and callback executes exactly once',async t=>{
  const base=await directory(t),db=new SqliteDatabase(join(base,'state.sqlite'));t.after(()=>db.close());
  db.db.exec('CREATE TABLE probe(value BLOB)');
  const pages=db.db.prepare('PRAGMA page_count').get().page_count;db.db.exec('PRAGMA max_page_count='+pages);
  // Reproduce the previous recovery defect using actual SQLite behavior.
  db.db.exec('BEGIN IMMEDIATE');let original;
  try{db.db.prepare('INSERT INTO probe VALUES(?)').run(Buffer.alloc(256*1024));}catch(error){original=error;}
  assert.equal(original.errcode,13);assert.equal(db.db.isTransaction,false);assert.throws(()=>db.db.exec('ROLLBACK'),/no transaction/i);
  let calls=0;
  await assert.rejects(db.transaction(async()=>{calls++;db.db.prepare('INSERT INTO probe VALUES(?)').run(Buffer.alloc(256*1024));}),error=>{
    assert.ok(error instanceof StorageWriteError);assert.equal(error.code,'STORAGE_DISK_FULL');assert.equal(error.details.reason,'SQLITE_FULL');assert.equal(error.cause.errcode,13);return true;
  });
  assert.equal(calls,1);assert.equal(db.db.prepare('SELECT count(*) AS n FROM probe').get().n,0);assert.equal(db.emergency.status().state,'pressure');
  db.db.exec('PRAGMA max_page_count=1024');await db.transaction(async()=>db.db.prepare('INSERT INTO probe VALUES(?)').run(Buffer.from('control')));
  assert.equal(db.db.prepare('SELECT count(*) AS n FROM probe').get().n,1);
});

test('ledger FULL preserves the native error, blocks new reservations and permits settlement and recovery',async t=>{
  const base=await directory(t),root=join(base,'root');await mkdir(root);
  const ledger=await openStorageLedger(join(base,'control'));t.after(()=>ledger.close());
  const policy=resolveStorageBudget({}),rootId=await ledger.registerRoot(root,{instanceId:'test',policy});await ledger.measure(rootId);
  const held=await ledger.reserve(rootId,{operationId:'held',bytes:1,files:1,policy});
  ledger.db.exec('CREATE TABLE probe(value BLOB)');const pages=ledger.db.prepare('PRAGMA page_count').get().page_count;ledger.db.exec('PRAGMA max_page_count='+pages);
  let calls=0;assert.throws(()=>ledger.transaction(()=>{calls++;ledger.db.prepare('INSERT INTO probe VALUES(?)').run(Buffer.alloc(256*1024));}),error=>error.code==='STORAGE_DISK_FULL'&&error.cause.errcode===13);
  assert.equal(calls,1);assert.equal(ledger.status(rootId).emergency.state,'pressure');
  await assert.rejects(ledger.reserve(rootId,{operationId:'new',bytes:1,policy}),{code:'STORAGE_CONTROL_PRESSURE'});
  ledger.db.exec('PRAGMA max_page_count=16384');ledger.settle(held.token,{actualBytes:0,actualFiles:0});
  assert.equal(ledger.status(rootId).activeOperations,0);
  const old=new Date(Date.now()-61000);await utimes(ledger.emergency.file,old,old);
  const next=await ledger.reserve(rootId,{operationId:'recovered',bytes:1,policy});assert.equal(next.status,'held');ledger.settle(next.token,{actualBytes:0,actualFiles:0});
});

test('database rollback failure keeps PostgreSQL disk full identity and safe wire rehydration',async()=>{
  const db=new Database({}),original=Object.assign(Error('private SQL'),{code:'53100'});let calls=0,released=0;
  db.pg={connect:async()=>({query:async sql=>{if(sql==='ROLLBACK')throw Error('secondary rollback failure');},release:()=>released++})};
  await assert.rejects(db.transaction(async()=>{calls++;throw original;}),error=>{assert.equal(error.code,'STORAGE_DISK_FULL');assert.equal(error.cause,original);return true;});
  assert.equal(calls,1);assert.equal(released,1);
  const typed=storageWriteError(original),wire=storageErrorFromWire({storageWrite:true,code:typed.code,message:typed.message,details:typed.details});assert.ok(wire instanceof StorageWriteError);assert.equal(wire.details.reason,'POSTGRES_DISK_FULL');
  const unrelated=Object.assign(Error('disk full'),{code:'ERR_SQLITE_ERROR',errcode:1});assert.equal(storageWriteError(unrelated),unrelated);
  assert.equal(storageWriteError({code:'EDQUOT'}).code,'STORAGE_QUOTA_EXCEEDED');assert.equal(storageWriteError({code:'EFBIG'}).code,'STORAGE_FILE_LIMIT');
});

test('broker retains an aborted transaction until rollback, then accepts a fresh transaction',async t=>{
  const home=await directory(t);await mkdir(join(home,'state'));await writeFile(join(home,'state','layout.json'),JSON.stringify({version:3,scope:'local'}));
  const db=await localDatabase(home);t.after(()=>db.close());
  await db.query("INSERT INTO users(id,email,name,password_hash) VALUES('a','a@test','before','hash')");
  await assert.rejects(db.transaction(async tx=>{
    await tx.query("UPDATE users SET name='rolled back' WHERE id='a'");
    await assert.rejects(tx.query("INSERT INTO users(id,email,name,password_hash) VALUES('b','a@test','duplicate','hash')"),{code:'23505'});
    await tx.query("UPDATE users SET name='must stay rolled back' WHERE id='a'");
  }),{code:'23505'});
  assert.equal((await db.query("SELECT name FROM users WHERE id='a'")).rows[0].name,'before');
  await db.query("UPDATE users SET name='recovered' WHERE id='a'");assert.equal((await db.query("SELECT name FROM users WHERE id='a'")).rows[0].name,'recovered');
});

for(const phase of ['started','completed','both'])test(`desktop ${phase} receipt failure returns a bounded outcome and replay performs no extra side effects`,async t=>{
  const f=await executorFixture(t),persist=f.executor.persistReceipt.bind(f.executor),invoke=f.executor.invoke.bind(f.executor);let effects=0;
  t.mock.method(f.executor,'invoke',async(...args)=>{effects++;return invoke(...args);});
  t.mock.method(f.executor,'persistReceipt',async(file,value,compact)=>{
    if(phase==='started'&&value.status==='started'||phase!=='started'&&value.status==='completed'||phase==='both'&&compact)throw full();
    return persist(file,value,compact);
  });
  const result=await f.executor.execute(f.call);assert.equal(result.status,'failed');assert.equal(result.error.code,phase==='started'?'STORAGE_DISK_FULL':'EXECUTION_UNCERTAIN');
  assert.equal(effects,phase==='started'?0:1);
  const disk=JSON.parse(await readFile(join(f.state,'receipts',f.call.id+'.json'),'utf8'));assert.equal(disk.status,phase==='both'?'started':'failed');
  assert.equal((await stat(join(f.state,'receipts.emergency-reserve'))).size,4096);
  if(phase==='started')await assert.rejects(readFile(join(f.root,'result.txt')),{code:'ENOENT'});else assert.equal(await readFile(join(f.root,'result.txt'),'utf8'),'once');
  assert.deepEqual((await readdir(join(f.state,'receipts'))).filter(name=>name.endsWith('.tmp')),[]);
  await f.executor.close();const restarted=f.make();
  const nextInvoke=restarted.invoke.bind(restarted);t.mock.method(restarted,'invoke',async(...args)=>{effects++;return nextInvoke(...args);});
  const repeated=await restarted.execute(f.call);assert.equal(repeated.error.code,result.error.code);assert.equal(effects,phase==='started'?0:1);
  const refused=await restarted.execute({...f.call,id:randomUUID(),args:{path:'late.txt',content:'new'}});assert.equal(refused.error.code,'STORAGE_CONTROL_PRESSURE');
  await assert.rejects(readFile(join(f.root,'late.txt')),{code:'ENOENT'});
  assert.equal(effects,phase==='started'?0:1);
  const old=new Date(Date.now()-61000);await utimes(join(f.state,'receipts.emergency-reserve'),old,old);
  const recovered=await restarted.execute({...f.call,id:randomUUID(),args:{path:'fresh.txt',content:'recovered'}});assert.equal(recovered.status,'completed',JSON.stringify(recovered));
  assert.equal(await readFile(join(f.root,'fresh.txt'),'utf8'),'recovered');assert.equal(effects,phase==='started'?1:2);
  assert.equal((await restarted.execute(f.call)).error.code,result.error.code);assert.equal(effects,phase==='started'?1:2);
});

test('failed started receipt and failed compact fallback return a disk error with zero tool invocations',async t=>{
  const f=await executorFixture(t);let calls=0;
  t.mock.method(f.executor,'invoke',async()=>{calls++;throw Error('must remain idle');});t.mock.method(f.executor,'persistReceipt',async()=>{throw full();});
  const result=await f.executor.execute(f.call);assert.equal(result.error.code,'STORAGE_DISK_FULL');assert.equal(calls,0);
  await assert.rejects(readFile(join(f.root,'result.txt')),{code:'ENOENT'});
});

test('real receipt rename failure removes its temporary file and persists only a compact uncertain result',async t=>{
  const f=await executorFixture(t),target=join(f.state,'receipts',f.call.id+'.json'),rename=fs.promises.rename;
  let renames=0,effects=0;const invoke=f.executor.invoke.bind(f.executor);
  t.mock.method(f.executor,'invoke',async(...args)=>{effects++;return invoke(...args);});
  t.mock.method(fs.promises,'rename',async(from,to)=>{if(to===target&&++renames===2)throw full();return rename(from,to);});syncBuiltinESMExports();
  try {
    const result=await f.executor.execute(f.call);assert.equal(result.error.code,'EXECUTION_UNCERTAIN');assert.equal(effects,1);assert.equal(renames,3);
    const saved=await readFile(target,'utf8');assert.ok(Buffer.byteLength(saved)<2048);assert.equal(JSON.parse(saved).error.code,'EXECUTION_UNCERTAIN');
    assert.deepEqual(await readdir(join(f.state,'receipts')),[f.call.id+'.json']);assert.equal(await readFile(join(f.root,'result.txt'),'utf8'),'once');
  } finally {t.mock.restoreAll();syncBuiltinESMExports();}
});

test('an auto-rolled-back direct SQLite transaction fences subsequent statements even if callback catches FULL',async t=>{
  const base=await directory(t),db=new SqliteDatabase(join(base,'state.sqlite'));t.after(()=>db.close());
  await db.exec('CREATE SCHEMA IF NOT EXISTS public');await db.query("INSERT INTO users(id,email,name,password_hash) VALUES('a','a@test','before','hash')");
  const pages=db.db.prepare('PRAGMA page_count').get().page_count;db.db.exec('PRAGMA max_page_count='+pages);
  await assert.rejects(db.transaction(async tx=>{
    await assert.rejects(tx.query("UPDATE users SET name=$1 WHERE id='a'",['x'.repeat(256*1024)]),{code:'STORAGE_DISK_FULL'});
    await assert.rejects(tx.query("UPDATE users SET name='must not autocommit' WHERE id='a'"),{code:'STORAGE_DISK_FULL'});
  }),{code:'STORAGE_DISK_FULL'});
  assert.equal((await db.query("SELECT name FROM users WHERE id='a'")).rows[0].name,'before');
});
