import 'reflect-metadata';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { LocalExecutor } from '../dist/executor/local.js';
import { DeviceExecution, digest } from '../dist/device-execution.js';
import { SqliteDatabase } from '../dist/sqlite-database.mjs';
import { storageFailure, StorageWriteError, storageErrorFromWire } from '../dist/storage-errors.mjs';
import { normalizeDeviceStorageStatus } from '../dist/storage-device-status.mjs';
import { storageLocation } from '../dist/storage-governance.mjs';
import { openStorageLedger } from '../dist/storage-ledger.mjs';
import { executionContract, executionEvidence } from '../dist/execution-contract.js';
import { executionContext, executionSettingsVersion } from '../dist/workspace-execution-settings.js';

async function fixture(t, embedded = true) {
  assert.ok(process.env.ZELOS_TEST_TEMP);
  const base=await mkdtemp(join(process.env.ZELOS_TEST_TEMP,'device-')),home=join(base,'home'),root=join(base,'project'),state=join(home,'executor');
  await mkdir(join(home,'state'),{recursive:true});await mkdir(state);await mkdir(root);
  await writeFile(join(home,'state/layout.json'),JSON.stringify({version:3,scope:'local'}));
  const settings={storage:{cleanup:{enabled:false},budget:{volume:{reserveMiB:1,warningMiB:2,resumeMiB:3},limits:{accountMiB:4}}}};
  await writeFile(join(home,'settings.json'),JSON.stringify(settings));
  const owner=randomUUID(),other=randomUUID(),device=randomUUID(),workspace=randomUUID(),task=randomUUID(),token=randomBytes(32).toString('base64url');
  const sqlite=new SqliteDatabase(join(base,'service.sqlite'));await sqlite.exec('SET LOCAL search_path TO public');
  const db={transaction:fn=>sqlite.transaction(fn),query:(...args)=>sqlite.query(...args),rows:async(...args)=>(await sqlite.query(...args)).rows,one:async(...args)=>(await sqlite.query(...args)).rows[0]};
  await db.query('INSERT INTO users(id,email,name,password_hash) VALUES($1,\'a@fixture.test\',\'A\',\'hash\'),($2,\'b@fixture.test\',\'B\',\'hash\')',[owner,other]);
  await db.query("INSERT INTO execution_devices(id,owner_id,name,platform,token_hash) VALUES($1,$2,'device','win32',$3)",[device,owner,digest(token)]);
  await db.query("INSERT INTO workspace_catalog(id,owner_id,name,execution_target,device_id) VALUES($1,$2,'project','desktop',$3)",[workspace,owner,device]);
  await db.query("INSERT INTO tasks(id,owner_id,workspace_id,title,prompt,status,agent_state) VALUES($1,$2,$3,'fixture','fixture','running','{\"runId\":\"test-run\"}')",[task,owner,workspace]);
  const devices=new DeviceExecution(db),grant={id:workspace,root,name:'project'};
  const executor=embedded?new LocalExecutor(state,[grant],async()=>true,{storage:{home,ownerId:owner},userHome:home,userAgentsHome:join(home,'.agents')}):null;
  if(executor){await executor.initialize();await executor.maintenance.close();await devices.attachEmbedded(owner,device,executor);}
  const cleanups=[];
  t.after(async()=>{for(const cleanup of cleanups.reverse())await cleanup();await devices.onModuleDestroy();await executor?.close();await sqlite.close();await rm(base,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
  const call=(extra={})=>({id:randomUUID(),taskId:task,runId:'test-run',workspaceId:workspace,tool:'write',args:{path:'result.txt',content:'once'},...extra});
  return {base,home,root,state,settings,owner,other,device,workspace,task,token,db,devices,executor,grant,call,cleanups};
}

test('storage error wire projection is bounded, strips unknown fields and keeps uncertainty dominant',()=>{
  const condition={reason:'account-bytes-budget',scope:'account',unit:'bytes',action:'release-or-adjust-budget',shortfall:123,secretPath:'private'};
  const error=new StorageWriteError('STORAGE_BUDGET_EXCEEDED','budget',{reasons:['account-bytes-budget','/private/file'],pressure:{recovery:{conditions:Array.from({length:100},()=>condition)}},secret:'credential'});
  const safe=storageFailure(error);assert.deepEqual(safe.reasons,['account-bytes-budget']);assert.equal(safe.conditions.length,16);assert.equal(safe.conditions[0].shortfall,123);
  assert.ok(!JSON.stringify(safe).includes('private'));assert.ok(!JSON.stringify(safe).includes('credential'));assert.equal(safe.automaticRetry,false);
  const uncertain=storageFailure({code:'EXECUTION_UNCERTAIN',storage:safe});assert.equal(uncertain.retry,'verify-effects-before-retry');
  assert.equal(storageFailure({code:'TOOL_ERROR',storage:safe}),undefined);
  assert.ok(storageErrorFromWire({storageWrite:true,code:error.code,message:error.message,details:error.details}) instanceof StorageWriteError);
});

test('negotiated contract derives authority, persists matching evidence and replays after a renewed deadline',async t=>{
  const f=await fixture(t),execute=f.executor.execute.bind(f.executor);let observed;
  t.mock.method(f.executor,'execute',async(call,...args)=>{observed=call;return execute(call,...args);});
  const call=f.call({executionContract:{version:999,authority:{ownerId:f.other}},deadline:Date.now()+10000});
  await f.devices.call(f.owner,call);
  assert.deepEqual(observed.executionContract.authority,{ownerId:f.owner,deviceId:f.device});
  assert.equal(observed.executionContract.policy.paths.anchor,'workspace');
  assert.equal(observed.executionContract.lifecycle.deadline,call.deadline);
  assert.ok(!JSON.stringify(observed.executionContract).includes(f.root));
  const local=JSON.parse(await readFile(join(f.state,'receipts',call.id+'.json'),'utf8'));
  const saved=(await f.db.one('SELECT result FROM execution_calls WHERE id=$1',[call.id])).result;
  assert.deepEqual(saved.execution,local.execution);
  assert.equal(saved.execution.contractDigest,executionEvidence(observed,'completed').contractDigest);
  await writeFile(join(f.root,'result.txt'),'newer-user-content');
  await f.devices.call(f.owner,{...call,deadline:Date.now()+20000});
  assert.equal(await readFile(join(f.root,'result.txt'),'utf8'),'newer-user-content');
});

test('CLI execution identity is pinned independently of its shared storage principal',async t=>{
  const root=await mkdtemp(join(process.env.ZELOS_TEST_TEMP,'cli-authority-')),owner=randomUUID(),device=randomUUID();
  const executor=new LocalExecutor(join(root,'executor'),[],async()=>false,{storage:{home:root,ownerId:'cli-local-home'},executionOwnerId:owner});
  t.after(async()=>{await executor.close();await rm(root,{recursive:true,force:true});});
  assert.throws(()=>executor.setExecutionAuthority({ownerId:randomUUID(),deviceId:device}),{code:'EXECUTION_CONTRACT_INVALID'});
  executor.setExecutionAuthority({ownerId:owner,deviceId:device});
  assert.throws(()=>executor.setExecutionAuthority({ownerId:owner,deviceId:randomUUID()}),{code:'EXECUTION_CONTRACT_INVALID'});
});

test('contract tampering is rejected before local writes or receipt creation',async t=>{
  const f=await fixture(t),call={...f.call(),version:2,deadline:null};
  call.executionContract=executionContract(call,{ownerId:f.owner,deviceId:f.device});
  const mutations=[c=>c.authority.ownerId=f.other,c=>c.authority.deviceId=randomUUID(),c=>c.invocation.runId='stale',c=>c.policy.authorized=true,
    c=>c.policy.paths.inputs='writable',c=>c.policy.environment.version='changed',c=>c.resources.budget='bypass',c=>c.extra='unknown'];
  for(const mutate of mutations){const contract=structuredClone(call.executionContract);mutate(contract);await assert.rejects(f.executor.execute({...call,executionContract:contract}),{code:'EXECUTION_CONTRACT_INVALID'});}
  await assert.rejects(readFile(join(f.root,'result.txt')),{code:'ENOENT'});
  assert.deepEqual((await readdir(join(f.state,'receipts')).catch(e=>e.code==='ENOENT'?[]:Promise.reject(e))),[]);
  assert.throws(()=>f.executor.setExecutionAuthority({ownerId:f.other,deviceId:f.device}),{code:'EXECUTION_CONTRACT_INVALID'});
});

test('a hook-policy-only workspace snapshot is pinned in the contract and an unknown revision cannot write',async t=>{
  const f=await fixture(t);await mkdir(join(f.root,'.claude'));
  await writeFile(join(f.root,'.claude/settings.json'),JSON.stringify({disableAllHooks:true}));
  const resources=await f.devices.call(f.owner,f.call({tool:'workspace_resources',args:{}}));
  assert.equal(resources.executionSettings.hookPolicy.disableAllHooks,true);
  const settings=resources.executionSettings,version=executionSettingsVersion(settings),execute=f.executor.execute.bind(f.executor);let observed;
  t.mock.method(f.executor,'execute',async(call,...args)=>{observed=call;return execute(call,...args);});
  await executionContext.run({settings,version},()=>f.devices.call(f.owner,f.call()));
  assert.equal(observed.executionContract.policy.settingsVersion,version);
  assert.equal(observed.executionContract.policy.environment.version,version);
  await executionContext.run({settings,version:'0'.repeat(64)},()=>assert.rejects(f.devices.call(f.owner,f.call({args:{path:'stale.txt',content:'unexpected'}}))));
  await assert.rejects(readFile(join(f.root,'stale.txt')),{code:'ENOENT'});
});

test('legacy local receipts retain provenance and missing negotiated evidence remains recoverable without another effect',async t=>{
  const f=await fixture(t),call=f.call();
  await f.executor.execute({...call,version:2,deadline:null});
  await writeFile(join(f.root,'result.txt'),'after-legacy-effect');
  await f.devices.call(f.owner,call);
  assert.equal((await f.db.one('SELECT result FROM execution_calls WHERE id=$1',[call.id])).result.execution.backend,'legacy-receipt');
  assert.equal(await readFile(join(f.root,'result.txt'),'utf8'),'after-legacy-effect');
  const execute=f.executor.execute.bind(f.executor),drop=t.mock.method(f.executor,'execute',async(...args)=>{const {execution,...receipt}=await execute(...args);return receipt;});
  const next=f.call({args:{path:'next.txt',content:'once'}});
  await assert.rejects(f.devices.call(f.owner,next),error=>error.code==='EXECUTION_UNCERTAIN');
  assert.equal((await f.db.one('SELECT status FROM execution_calls WHERE id=$1',[next.id])).status,'started');
  await writeFile(join(f.root,'next.txt'),'after-unconfirmed-effect');drop.mock.restore();
  await f.devices.call(f.owner,next);
  assert.equal(await readFile(join(f.root,'next.txt'),'utf8'),'after-unconfirmed-effect');
});

test('native Shell policy is host-derived, snapshot-pinned and never downgraded to a legacy executor',async t=>{
  const f=await fixture(t);await mkdir(join(f.root,'.zelos'));
  await writeFile(join(f.root,'.zelos/settings.json'),JSON.stringify({shellSandbox:'windows-mxc'}));
  const resources=await f.devices.call(f.owner,f.call({tool:'workspace_resources',args:{}}));
  const settings=resources.executionSettings,version=executionSettingsVersion(settings);assert.equal(settings.shellSandbox,'windows-mxc');
  const execute=f.executor.execute.bind(f.executor);let observed;
  t.mock.method(f.executor,'execute',async(call,...args)=>{observed=call;return execute(call,...args);});
  const request=f.call({tool:'bash',args:{command:'echo unexpected > escaped.txt'}});
  await executionContext.run({settings,version,authorized:true},()=>assert.rejects(f.devices.call(f.owner,request),error=>error.code==='EXECUTION_SANDBOX_SHELL_UNAVAILABLE'));
  assert.equal(observed.shellSandbox,'windows-mxc');assert.equal(observed.settingsVersion,version);
  assert.deepEqual(observed.executionContract.policy.nativeShell,{backend:'windows-mxc',filesystem:'workspace-and-runtime-allowlist',network:'deny-all',fallback:'reject'});
  await assert.rejects(readFile(join(f.root,'escaped.txt')),{code:'ENOENT'});
  await writeFile(join(f.root,'.zelos/settings.json'),JSON.stringify({shellSandbox:'invalid-backend'}));
  const invalid=(await f.devices.call(f.owner,f.call({tool:'workspace_resources',args:{}}))).executionSettings;assert.equal(invalid.invalid,true);
  await executionContext.run({settings:invalid,version:executionSettingsVersion(invalid),authorized:true},()=>assert.rejects(f.devices.call(f.owner,f.call({args:{path:'invalid.txt',content:'unexpected'}})),/执行配置无效/));
  assert.equal(observed.settingsVersion,executionSettingsVersion(invalid));await assert.rejects(readFile(join(f.root,'invalid.txt')),{code:'ENOENT'});
  Object.defineProperty(f.executor,'executionContractVersion',{value:undefined});
  await executionContext.run({settings,version,authorized:true},()=>assert.rejects(f.devices.call(f.owner,{...request,id:randomUUID()}),error=>error.code==='EXECUTOR_UPDATE_REQUIRED'));
});

test('execution capability query probes the actual native backend while retaining readonly and legacy status',async t=>{
  const f=await fixture(t),report=await f.devices.executionStatus(f.owner,f.device,f.workspace);
  assert.equal(report.status,'ready');assert.equal(report.contractVersion,1);
  assert.equal(report.shell.status,process.platform==='win32'?'available':'unsupported');
  assert.equal(report.filesystem.nativeShell,'host-user');assert.equal(report.network.nativeShell,'host-network');
  assert.ok(!JSON.stringify(report).includes(f.root));assert.ok(!JSON.stringify(report).includes(f.home));
  assert.equal(Number((await f.db.one('SELECT COUNT(*) AS n FROM execution_calls')).n),0);
  await assert.rejects(f.devices.executionStatus(f.other,f.device,f.workspace));
  f.executor.executionContractVersion=undefined;
  assert.equal((await f.devices.executionStatus(f.owner,f.device,f.workspace)).status,'unsupported');
  const old=f.call();await f.devices.call(f.owner,old);
  assert.equal((await f.db.one('SELECT result FROM execution_calls WHERE id=$1',[old.id])).result.execution,undefined);
});

test('authorized device query is readonly, bounded and survives storage pressure without new receipts',async t=>{
  const f=await fixture(t),location=await storageLocation(f.home),ledger=await openStorageLedger(location.directory);
  try{
    const before=ledger.db.prepare('SELECT COUNT(*) AS n FROM operations').get().n;
    const status=await f.devices.storageStatus(f.owner,f.device,f.workspace);assert.equal(status.status,'ready');assert.ok(status.workspaceVolume.availableBytes>0);
    assert.equal(status.source,'executor-read-only');assert.ok(!JSON.stringify(status).includes(f.root));assert.ok(!JSON.stringify(status).includes(f.home));
    assert.equal(ledger.db.prepare('SELECT COUNT(*) AS n FROM operations').get().n,before);
    assert.equal(Number((await f.db.one('SELECT COUNT(*) AS n FROM execution_calls')).n),0);
    await assert.rejects(f.devices.storageStatus(f.other,f.device,f.workspace));
    await assert.rejects(f.devices.storageStatus(f.owner,randomUUID(),f.workspace));
    const privatePayload={...status,privatePath:f.root,account:{...status.account,ownerId:f.other,pressure:status.account.pressure.map(p=>({...p,privatePath:f.root}))}};
    assert.ok(!JSON.stringify(normalizeDeviceStorageStatus(privatePayload)).includes(f.root));
    f.executor.emergency.handle(Object.assign(Error('full'),{code:'ENOSPC'}));
    assert.equal((await f.devices.storageStatus(f.owner,f.device,f.workspace)).status,'ready');
    f.executor.setGrants([]);await assert.rejects(f.devices.storageStatus(f.owner,f.device,f.workspace),error=>error.code==='STORAGE_STATUS_UNAVAILABLE');
  }finally{ledger.close();}
});

test('older executors are reported explicitly and late device queries cannot cross a workspace transfer',async t=>{
  const f=await fixture(t);
  const version=f.executor.storageStatusVersion;f.executor.storageStatusVersion=undefined;
  assert.equal((await f.devices.storageStatus(f.owner,f.device,f.workspace)).status,'unsupported');
  f.executor.storageStatusVersion=version;
  const original=f.executor.execute.bind(f.executor);let entered,release;
  const waiting=new Promise(resolve=>entered=resolve),gate=new Promise(resolve=>release=resolve);
  t.mock.method(f.executor,'execute',async(...args)=>{const result=await original(...args);entered();await gate;return result;});
  const pending=f.devices.storageStatus(f.owner,f.device,f.workspace);
  await waiting;await f.db.query('UPDATE workspace_catalog SET device_id=NULL WHERE id=$1',[f.workspace]);release();
  await assert.rejects(pending);
  assert.equal(Number((await f.db.one('SELECT COUNT(*) AS n FROM execution_calls')).n),0);
});

test('budget failure crosses the embedded device, persists structured conditions and replay stays inert',async t=>{
  const f=await fixture(t);
  const call=f.call({args:{path:'result.txt',content:'x'.repeat(5*1024*1024)}});
  let failure;
  await assert.rejects(f.devices.call(f.owner,call),error=>{failure=error;return error.code==='STORAGE_BUDGET_EXCEEDED';});
  assert.equal(failure.storage.retry,'recheck-capacity');assert.ok(failure.storage.conditions.some(c=>c.scope==='account'&&c.shortfall>0));
  assert.ok(!JSON.stringify(failure.storage).includes(f.root));
  const saved=await f.db.one('SELECT result FROM execution_calls WHERE id=$1',[call.id]);assert.deepEqual(saved.result.error.storage,failure.storage);
  await assert.rejects(readFile(join(f.root,'result.txt')),{code:'ENOENT'});
  await writeFile(join(f.home,'settings.json'),JSON.stringify({storage:{...f.settings.storage,budget:{...f.settings.storage.budget,limits:{accountMiB:12}}}}));
  await assert.rejects(f.devices.call(f.owner,call),error=>error.code==='STORAGE_BUDGET_EXCEEDED'&&error.storage.retry==='recheck-capacity');
  await f.devices.call(f.owner,{...call,id:randomUUID(),args:{path:'result.txt',content:'recovered'}});
  assert.equal(await readFile(join(f.root,'result.txt'),'utf8'),'recovered');
});

test('post-effect receipt failure keeps uncertain storage metadata across server replay',async t=>{
  const f=await fixture(t),persist=f.executor.persistReceipt.bind(f.executor),invoke=f.executor.invoke.bind(f.executor);let effects=0;
  t.mock.method(f.executor,'invoke',async(...args)=>{effects++;return invoke(...args);});
  t.mock.method(f.executor,'persistReceipt',async(file,value,compact)=>{if(value.status==='completed')throw Object.assign(Error('private target'),{code:'ENOSPC'});return persist(file,value,compact);});
  const call=f.call();
  for(let n=0;n<2;n++)await assert.rejects(f.devices.call(f.owner,call),error=>error.code==='EXECUTION_UNCERTAIN'&&error.storage?.code==='STORAGE_DISK_FULL'&&error.storage.retry==='verify-effects-before-retry');
  assert.equal(effects,1);assert.equal(await readFile(join(f.root,'result.txt'),'utf8'),'once');
  const disk=JSON.parse(await readFile(join(f.state,'receipts',call.id+'.json'),'utf8'));assert.equal(disk.error.storage.automaticRetry,false);
  assert.deepEqual((await readdir(join(f.state,'receipts'))).filter(name=>name.endsWith('.tmp')),[]);
});

test('real worker advertises storage status over WebSocket and reconnect retains read-only querying', {timeout:45000}, async t=>{
  const f=await fixture(t,false),server=createServer((_,response)=>{response.writeHead(404);response.end();});f.devices.attach(server);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const child=spawn(process.execPath,[fileURLToPath(new URL('../dist/executor/worker.js',import.meta.url))],{windowsHide:true,stdio:['ignore','ignore','pipe','ipc']});
  const exited=once(child,'exit');let errors='',readyResolve;child.stderr.on('data',chunk=>errors=(errors+chunk).slice(-8000));
  child.on('message',message=>{if(message.type==='status'&&message.online)readyResolve?.();});
  const connected=()=>new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('worker connect timeout '+errors)),15000);readyResolve=()=>{clearTimeout(timer);resolve();};});
  f.cleanups.push(async()=>{if(child.connected)child.send({type:'shutdown'});const timer=setTimeout(()=>child.kill(),13000);try{await exited;}finally{clearTimeout(timer);}await new Promise(resolve=>server.close(resolve));});
  assert.equal((await f.devices.storageStatus(f.owner,f.device,f.workspace)).status,'offline');
  let ready=connected();child.send({type:'start',settings:{origin:`http://127.0.0.1:${server.address().port}`,token:f.token,stateDir:f.state,grants:[f.grant],ownerId:f.owner,userHome:f.home}});await ready;
  assert.equal((await f.devices.storageStatus(f.owner,f.device,f.workspace)).status,'ready');
  assert.equal((await f.devices.executionStatus(f.owner,f.device,f.workspace)).contractVersion,1);
  ready=connected();child.send({type:'network-changed'});await ready;
  assert.equal((await f.devices.storageStatus(f.owner,f.device,f.workspace)).status,'ready');
  assert.equal((await f.devices.executionStatus(f.owner,f.device,f.workspace)).contractVersion,1);
  assert.equal(Number((await f.db.one('SELECT COUNT(*) AS n FROM execution_calls')).n),0);
  const send=f.devices.send.bind(f.devices),drop=t.mock.method(f.devices,'send',(id,data)=>send(id,data.type==='call'?{...data,call:{...data.call,executionContract:undefined}}:data));
  const rejected=f.call();
  await assert.rejects(f.devices.call(f.owner,rejected),error=>error.code==='EXECUTION_UNCERTAIN');
  await assert.rejects(readFile(join(f.root,'result.txt')),{code:'ENOENT'});
  drop.mock.restore();await f.devices.call(f.owner,rejected);
  assert.equal(await readFile(join(f.root,'result.txt'),'utf8'),'once');
  assert.equal((await f.db.one('SELECT result FROM execution_calls WHERE id=$1',[rejected.id])).result.execution.version,1);
});
