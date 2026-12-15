import 'reflect-metadata';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir,mkdtemp,writeFile,readFile,rm,lstat,symlink,rename,rmdir } from 'node:fs/promises';
import { resolve,join,relative,isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID,createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { createExecutionStorage,listExecutionStorage } from '../dist/storage-execution.mjs';
import { openStorageLedger } from '../dist/storage-ledger.mjs';
import { storageLocation } from '../dist/storage-governance.mjs';
import { pruneStorageHistory } from '../dist/storage-history.mjs';
import { reserveOwnedDirectoriesWrite } from '../dist/storage-owned-write.mjs';
import { newProcessOwnerName,processOwnerContext,recoverOwnedProcess } from '../dist/native-process-owner.mjs';
import { WorkspacesService } from '../dist/workspaces.js';
import { sandboxPolicyIdentity,sandboxPolicyLabel } from '../dist/sandbox-policy.mjs';
import paths from '../storage-layout.cjs';

const temporary=process.env.ZELOS_TEST_TEMP||fileURLToPath(new URL('../../../.Zelos-temp/storage-execution/',import.meta.url));
async function fixture(t) {
  await mkdir(temporary,{recursive:true});const base=await mkdtemp(join(temporary,'run-execution-')),home=join(base,'home');
  await mkdir(join(home,'state'),{recursive:true});await writeFile(join(home,'state','layout.json'),JSON.stringify({version:3,scope:'accounts'}));
  await writeFile(join(home,'settings.json'),JSON.stringify({storage:{cleanup:{enabled:false},budget:{limits:{workspaceMiB:1,taskMiB:1,workspaceFiles:4}}}}));
  const scope={ownerId:randomUUID(),workspaceId:randomUUID()},root=paths.workspace(home,scope.ownerId,scope.workspaceId);await mkdir(root,{recursive:true});
  const cleanup=[],old=process.env.ZELOS_STORAGE_CONTROL_DIR;delete process.env.ZELOS_STORAGE_CONTROL_DIR;
  t.after(async()=>{for(const fn of cleanup.reverse())await fn();if(old===undefined)delete process.env.ZELOS_STORAGE_CONTROL_DIR;else process.env.ZELOS_STORAGE_CONTROL_DIR=old;
    const rel=relative(resolve(temporary),resolve(base));assert.ok(rel&&!rel.startsWith('..')&&!isAbsolute(rel));assert.ok(!(await lstat(base)).isSymbolicLink());await rm(base,{recursive:true,force:true,maxRetries:10,retryDelay:100});});
  const ledger=async()=>openStorageLedger((await storageLocation(home)).directory);
  return {base,home,root,scope,cleanup,ledger,key:'workspace-'+scope.workspaceId,name:'generation-'+randomUUID()};
}
async function until(fn) {const end=Date.now()+10000;while(!await fn()){if(Date.now()>end)throw Error('condition timeout');await delay(50);}}

async function desktopFixture(t) {
  const f=await fixture(t),root=join(f.base,'project');await mkdir(root);
  const scope={...f.scope,taskId:randomUUID()},kind='desktop-shell';
  const reserve=({taskRoot,...request})=>reserveOwnedDirectoriesWrite(f.home,scope,{
    ...request,targetRoot:taskRoot,accountPaths:[f.home,root],workspacePaths:[root],taskPaths:[root],
  });
  return {...f,root,scope,kind,reserve};
}

test('external desktop roots share durable admission and count legacy-named subdirectories',async t=>{
  const f=await desktopFixture(t),context={backend:'fixture',sessionId:7};
  const guard=await createExecutionStorage(f.home,{...f,context},{reserve:f.reserve,chunkBytes:65536,chunkFiles:1});
  f.cleanup.push(()=>guard.stop(async()=>{}));
  const records=await listExecutionStorage(f.home,{kind:f.kind});
  assert.equal(records.length,1);assert.equal(records[0].external.path,f.root);assert.deepEqual(records[0].external.context,context);
  assert.equal((await listExecutionStorage(f.home)).length,0);
  const before=await f.ledger();try{const row=before.db.prepare('SELECT * FROM operations').get();assert.equal(row.bytes,65536);assert.equal(row.files,1);}finally{before.close();}
  const output=join(f.root,'.zelos','runtime','tasks','kept');await mkdir(output,{recursive:true});await writeFile(join(output,'result.bin'),Buffer.alloc(12345));
  await guard.check();
  const ledger=await f.ledger();try{const row=ledger.db.prepare('SELECT * FROM operations').get();assert.equal(row.observed_bytes,12345);assert.equal(row.observed_files,1);}finally{ledger.close();}
  await assert.rejects(createExecutionStorage(f.home,{...f,context:{...context,sessionId:8}},{reserve:f.reserve,record:records[0]}),{code:'STORAGE_OPERATION_CONFLICT'});
  await assert.rejects(createExecutionStorage(f.home,{...f,context},{reserve:f.reserve,record:records[0]}),{code:'STORAGE_OPERATION_BUSY'});
  await guard.stop(async()=>{});
  const ended=await f.ledger();try{const row=ended.db.prepare('SELECT * FROM operations').get();assert.equal(row.status,'settled');assert.equal(row.actual_bytes,12345);assert.equal(row.actual_files,1);}finally{ended.close();}
  assert.equal((await readFile(join(output,'result.bin'))).length,12345);
});

test('directory observation and a completed host write charge each retained byte once',async t=>{
  const f=await desktopFixture(t),guard=await createExecutionStorage(f.home,f,{reserve:f.reserve,chunkBytes:65536,chunkFiles:1});
  f.cleanup.push(()=>guard.stop(async()=>{}));
  const host=await f.reserve({taskRoot:f.root,bytes:160000,files:1});
  await writeFile(join(f.root,'host.bin'),Buffer.alloc(160000));await host.finish({actualBytes:160000,actualFiles:1});
  await writeFile(join(f.root,'process.bin'),Buffer.alloc(80000));await guard.check();
  const ledger=await f.ledger();try{
    const root=ledger.db.prepare('SELECT * FROM roots WHERE path=?').get(f.root),usage=ledger.usage(root,f.scope);
    assert.equal(usage.workspace.bytes,240000);assert.equal(usage.workspace.files,2);
    assert.equal(usage.task.bytes,240000);assert.equal(usage.task.files,2);
  }finally{ledger.close();}
  await guard.stop(async()=>{});
  const ended=await f.ledger();try{const root=ended.db.prepare('SELECT * FROM roots WHERE path=?').get(f.root);assert.equal(ended.usage(root,f.scope).workspace.bytes,240000);}finally{ended.close();}
});

test('shared directory monitors reconcile active host writes, both completion orders, truncation and receipt expiry',async t=>{
  const f=await desktopFixture(t);
  await writeFile(join(f.home,'settings.json'),JSON.stringify({storage:{budget:{limits:{workspaceMiB:2,taskMiB:2,workspaceFiles:20}}}}));
  const host=await f.reserve({taskRoot:f.root,bytes:160000,files:1});
  await writeFile(join(f.root,'host.bin'),Buffer.alloc(160000));
  const first=await createExecutionStorage(f.home,f,{reserve:f.reserve,chunkBytes:65536,chunkFiles:1});
  const secondScope={...f.scope,taskId:randomUUID()},secondReserve=({taskRoot,...request})=>reserveOwnedDirectoriesWrite(f.home,secondScope,{...request,targetRoot:taskRoot,accountPaths:[f.home,f.root],workspacePaths:[f.root],taskPaths:[f.root]});
  const second=await createExecutionStorage(f.home,{...f,key:'second',name:'second',scope:secondScope},{reserve:secondReserve,chunkBytes:65536,chunkFiles:1});
  f.cleanup.push(()=>first.stop(async()=>{}),()=>second.stop(async()=>{}));
  await writeFile(join(f.root,'process.bin'),Buffer.alloc(80000));
  await first.check();await host.finish({actualBytes:160000,actualFiles:1});
  await Promise.all([first.check(),second.check()]);
  const verify=async bytes=>{const ledger=await f.ledger();try{const root=ledger.db.prepare('SELECT * FROM roots WHERE path=?').get(f.root);for(const scope of [f.scope,secondScope])for(const name of ['account','workspace','task']){const usage=ledger.usage(root,scope)[name];if(name!=='account')assert.equal(usage.bytes,bytes);else assert.ok(usage.bytes>=bytes);}}finally{ledger.close();}};
  await verify(240000);
  const next=await f.reserve({taskRoot:f.root,bytes:20000,files:1});await writeFile(join(f.root,'next'),Buffer.alloc(20000));
  await next.observe({actualBytes:20000,actualFiles:1});await second.check();await next.finish({actualBytes:20000,actualFiles:1});await first.check();await verify(260000);
  await rm(join(f.root,'process.bin'));
  // Passive inventory preserves the last known observation until an explicit sample.
  const ledger=await f.ledger();try{const root=ledger.db.prepare('SELECT * FROM roots WHERE path=?').get(f.root);await ledger.measure(root.id,[{scope:f.scope,relativePath:''}],{allowActive:true});assert.equal(ledger.usage(root,f.scope).task.bytes,260000);}finally{ledger.close();}
  await first.check();await verify(180000);await first.stop(async()=>{});await second.check();await second.stop(async()=>{});await verify(180000);
  const ended=await f.ledger();try{ended.db.prepare('UPDATE operations SET completed_at=?').run(Date.now()-40*86400000);assert.equal(pruneStorageHistory(ended).operations,4);}finally{ended.close();}
  await verify(180000);
});

test('exit settlement observes the final write even when another monitor has an older scan in flight',async t=>{
  const f=await desktopFixture(t),options={reserve:f.reserve,chunkBytes:65536,chunkFiles:1};
  const first=await createExecutionStorage(f.home,f,options);
  const second=await createExecutionStorage(f.home,{...f,key:'second',name:'second'},options);
  f.cleanup.push(()=>first.stop(async()=>{}),()=>second.stop(async()=>{}));
  const ledger=await f.ledger(),prototype=Object.getPrototypeOf(ledger),measure=prototype.measure;
  ledger.close();
  const scanned=Promise.withResolvers(),resume=Promise.withResolvers();
  t.mock.method(prototype,'measure',async function(...args){
    const result=await measure.apply(this,args);
    scanned.resolve();await resume.promise;return result;
  },{times:1});
  const check=first.check();
  await Promise.race([scanned.promise,check]);
  const stop=second.stop(async()=>{
    await writeFile(join(f.root,'last.bin'),Buffer.alloc(1234));
    setImmediate(resume.resolve);
  });
  await Promise.all([check,stop]);
  const final=await f.ledger();
  try{
    const receipt=final.db.prepare("SELECT actual_bytes,actual_files FROM operations WHERE status='settled'").get();
    assert.equal(receipt.actual_bytes,1234);assert.equal(receipt.actual_files,1);
  }finally{final.close();}
});

test('a directory replacement retains the complete epoch and rolling windows release unused high water',async t=>{
  const f=await desktopFixture(t),path=join(f.root,'child');await mkdir(path);
  const guard=await createExecutionStorage(f.home,{...f,root:path},{reserve:f.reserve,chunkBytes:65536,chunkFiles:1});f.cleanup.push(()=>guard.stop(async()=>{}));
  await writeFile(join(path,'file'),Buffer.alloc(240000));await guard.check();await rm(join(path,'file'));await guard.check();
  const ledger=await f.ledger();let before;
  try{const row=ledger.db.prepare('SELECT * FROM operations').get();assert.equal(row.bytes,65536);assert.equal(row.observed_bytes,0);before=ledger.db.prepare('SELECT * FROM usage').all();}finally{ledger.close();}
  await rename(path,path+'-old');await mkdir(path);
  try{
    await assert.rejects(guard.check(),{code:'STORAGE_ROOT_CHANGED'});
    const unchanged=await f.ledger();try{assert.deepEqual(unchanged.db.prepare('SELECT * FROM usage').all(),before);assert.equal(unchanged.db.prepare('SELECT status FROM operations').get().status,'held');}finally{unchanged.close();}
  }finally{await rmdir(path);await rename(path+'-old',path);}
});

test('one inventory reconciles disjoint observed directories while preserving an unreported ordinary writer and old unknown paths',async t=>{
  const f=await desktopFixture(t);await writeFile(join(f.home,'settings.json'),JSON.stringify({storage:{budget:{limits:{workspaceMiB:2,taskMiB:2,workspaceFiles:20}}}}));
  const a=join(f.root,'a'),b=join(f.root,'b');await mkdir(a);await mkdir(b);
  const first=await createExecutionStorage(f.home,{...f,root:a},{reserve:f.reserve,chunkBytes:65536,chunkFiles:1});
  const second=await createExecutionStorage(f.home,{...f,root:b,key:'b',name:'b'},{reserve:f.reserve,chunkBytes:65536,chunkFiles:1});
  f.cleanup.push(()=>first.stop(async()=>{}),()=>second.stop(async()=>{}));
  await writeFile(join(a,'one'),Buffer.alloc(10000));await writeFile(join(b,'two'),Buffer.alloc(20000));await first.check();
  const ordinary=await f.reserve({taskRoot:f.root,bytes:40000,files:1});await writeFile(join(f.root,'ordinary'),Buffer.alloc(40000));await ordinary.observe({actualBytes:40000,actualFiles:1});await rm(join(f.root,'ordinary'));
  await second.check();
  const usage=async()=>{const l=await f.ledger();try{return l.usage(l.db.prepare('SELECT * FROM roots WHERE path=?').get(f.root),f.scope).task.bytes;}finally{l.close();}};
  assert.equal(await usage(),70000);await ordinary.finish({actualBytes:0,actualFiles:0});await first.check();assert.equal(await usage(),30000);
  const ledger=await f.ledger();try{ledger.db.prepare('UPDATE usage SET bytes=90000,paths_complete=0 WHERE scope=?').run(JSON.stringify(['task',f.scope.ownerId,f.scope.workspaceId,f.scope.taskId]));}finally{ledger.close();}
  await first.check();assert.equal(await usage(),90000);
});

test('desktop recovery claims a dead host before confirming its Windows job and settling retained files',{skip:process.platform!=='win32',timeout:45000},async t=>{
  const f=await desktopFixture(t),env={...process.env,TEMP:f.base,TMP:f.base,TMPDIR:f.base};
  const context=await processOwnerContext(env),name=newProcessOwnerName(),spec={key:f.key,name,root:f.root,scope:f.scope,kind:f.kind,context};
  const module=name=>JSON.stringify(new URL('../dist/'+name+'.mjs',import.meta.url).href);
  const writer="require('fs').writeFileSync('retained.bin',Buffer.alloc(4096));setInterval(()=>{},1000);";
  const script=`import {createExecutionStorage} from ${module('storage-execution')};
import {reserveOwnedDirectoriesWrite} from ${module('storage-owned-write')};
import {startOwnedProcess} from ${module('native-process-owner')};
const home=${JSON.stringify(f.home)},spec=${JSON.stringify(spec)};
const reserve=({taskRoot,...request})=>reserveOwnedDirectoriesWrite(home,spec.scope,{...request,targetRoot:taskRoot,accountPaths:[home,spec.root],workspacePaths:[spec.root],taskPaths:[spec.root]});
await createExecutionStorage(home,spec,{reserve,chunkBytes:65536,chunkFiles:1});
const owner=await startOwnedProcess({program:process.execPath,args:['-e',${JSON.stringify(writer)}],cwd:spec.root,name:spec.name});
process.send({pid:owner.pid,ownerPid:owner.ownerPid});setInterval(()=>{},1000);`;
  const host=spawn(process.execPath,['--input-type=module','-e',script],{cwd:f.base,env,windowsHide:true,stdio:['ignore','ignore','pipe','ipc']});
  const exited=once(host,'exit');let errors='';host.stderr.on('data',bytes=>{errors=(errors+bytes).slice(-4096);});
  const alive=pid=>{try{process.kill(pid,0);return true;}catch(error){if(error.code==='ESRCH')return false;throw error;}};
  f.cleanup.push(async()=>{if(host.exitCode===null&&host.signalCode===null){host.kill();await exited;}});
  const message=await Promise.race([once(host,'message').then(([value])=>value),exited.then(()=>{throw Error('fixture host exited: '+errors);})]);
  await until(()=>readFile(join(f.root,'retained.bin')).then(bytes=>bytes.length===4096).catch(()=>false));
  const [record]=await listExecutionStorage(f.home,{kind:f.kind});assert.equal(record.external.name,name);assert.deepEqual(record.external.context,context);
  await assert.rejects(createExecutionStorage(f.home,spec,{reserve:f.reserve,record}),{code:'STORAGE_OPERATION_BUSY'});
  assert.equal(alive(message.pid),true);
  host.kill();await exited;
  const guard=await createExecutionStorage(f.home,spec,{reserve:f.reserve,record});
  const remove=()=>recoverOwnedProcess({name,...context},env);f.cleanup.push(()=>guard.stop(remove,'failed'));
  await assert.rejects(guard.stop(()=>recoverOwnedProcess({name,sessionId:context.sessionId+1},env),'failed'),{code:'EXECUTION_OWNER_UNCONFIRMED'});
  assert.equal((await listExecutionStorage(f.home,{kind:f.kind})).length,1);
  await guard.stop(async()=>{const proof=await remove();assert.equal(proof.stopped,true);assert.equal(proof.activeProcesses,0);},'failed');
  await until(()=>!alive(message.pid)&&!alive(message.ownerPid));
  assert.equal((await listExecutionStorage(f.home,{kind:f.kind})).length,0);
  const ledger=await f.ledger();try{const row=ledger.db.prepare('SELECT * FROM operations').get();assert.equal(row.status,'settled');assert.equal(row.actual_bytes,4096);assert.equal(row.actual_files,1);assert.equal(row.outcome,'failed');assert.equal(ledger.db.prepare('SELECT COUNT(*) AS n FROM operations').get().n,1);}finally{ledger.close();}
  assert.equal((await readFile(join(f.root,'retained.bin'))).length,4096);assert.equal(errors,'');
});

test('rolling execution reservation survives command lifetime, stops excess bytes and settles retained output after exit',async t=>{
  const f=await fixture(t),guard=await createExecutionStorage(f.home,f);let stopped=false;
  f.cleanup.push(()=>guard.stop(async()=>{}));
  const ledger=await f.ledger();try{const row=ledger.db.prepare('SELECT * FROM operations').get();assert.equal(row.bytes,1048576);assert.equal(row.files,4);assert.equal(row.writer,'external');}finally{ledger.close();}
  guard.start(async()=>{await guard.stop(async()=>{stopped=true;},'failed');});
  await writeFile(join(f.root,'background.bin'),Buffer.alloc(400000));await guard.check();
  assert.equal((await listExecutionStorage(f.home)).length,1);
  await assert.rejects(createExecutionStorage(f.home,{...f,name:'different'}),{code:'STORAGE_OPERATION_BUSY'});
  await writeFile(join(f.root,'background.bin'),Buffer.alloc(1200000));
  await until(()=>stopped);assert.equal(guard.signal.aborted,true);
  await until(async()=>!(await listExecutionStorage(f.home)).length);
  const after=await f.ledger();try{const row=after.db.prepare('SELECT * FROM operations').get();assert.equal(row.status,'overdrawn');assert.equal(row.actual_bytes,1200000);assert.equal(row.outcome,'failed');}finally{after.close();}
  assert.equal((await readFile(join(f.root,'background.bin'))).length,1200000);
});

test('handoff changes the ownership token and failed stop preserves the external reservation',async t=>{
  const f=await fixture(t),first=await createExecutionStorage(f.home,f),record=(await listExecutionStorage(f.home))[0];let paused=false;
  await assert.rejects(createExecutionStorage(f.home,f,{record}),{code:'STORAGE_OPERATION_BUSY'});
  const before=await f.ledger();const token=before.db.prepare('SELECT token FROM operations').get().token;before.close();
  await first.detach(async()=>{paused=true;});assert.equal(paused,true);
  const resumed=await createExecutionStorage(f.home,f,{record});f.cleanup.push(()=>resumed.stop(async()=>{}));
  const current=await f.ledger();try{assert.notEqual(current.db.prepare('SELECT token FROM operations').get().token,token);assert.throws(()=>current.heartbeat(token),{code:'STORAGE_LEASE_LOST'});}finally{current.close();}
  await assert.rejects(resumed.stop(async()=>{throw Error('stop not confirmed');}),/stop not confirmed/);
  assert.equal((await listExecutionStorage(f.home)).length,1);
  await writeFile(join(f.root,'kept'),Buffer.alloc(300));await resumed.stop(async()=>{});
  assert.equal((await listExecutionStorage(f.home)).length,0);
});

test('real host exit permits recovery while a live host and another generation retain ownership',async t=>{
  const f=await fixture(t),script=join(f.base,'owner.mjs');
  await writeFile(script,`import {createExecutionStorage} from ${JSON.stringify(new URL('../dist/storage-execution.mjs',import.meta.url).href)}; const [home,spec]=process.argv.slice(2);await createExecutionStorage(home,JSON.parse(spec));process.send('ready');setInterval(()=>{},1000);`);
  const child=spawn(process.execPath,[script,f.home,JSON.stringify(f)],{stdio:['ignore','ignore','pipe','ipc'],windowsHide:true}),done=once(child,'exit');child.stderr.resume();
  f.cleanup.push(async()=>{if(child.exitCode===null&&child.signalCode===null){child.kill();await done;}});
  await once(child,'message');const record=(await listExecutionStorage(f.home))[0];
  await assert.rejects(createExecutionStorage(f.home,f,{record}),{code:'STORAGE_OPERATION_BUSY'});
  await assert.rejects(createExecutionStorage(f.home,{...f,name:'replacement'},{record}),{code:'STORAGE_OPERATION_CONFLICT'});
  child.kill();await done;
  const resumed=await createExecutionStorage(f.home,f,{record});f.cleanup.push(()=>resumed.stop(async()=>{}));
  await resumed.check();await resumed.stop(async()=>{});assert.equal((await listExecutionStorage(f.home)).length,0);
});

async function transport(f) {
  const children=new Map(),registrations=new Map(),actions=[];
  const db={withoutExecution:fn=>fn(),one:async(_sql,args)=>registrations.get(args[0]),query:async(sql,args)=>{
    if(sql.includes('INSERT INTO cloud_environments'))registrations.set(args[0],{name:args[0],owner_id:args[1],task_id:args[2],workspace_id:args[3],root:args[4],image:args[5],state:'starting',busy:false});
    const row=registrations.get(args[0]);if(row){if(sql.includes("state='running'"))row.state='running';if(sql.includes("state='sleeping'")){row.state='sleeping';row.preview_port=null;}if(sql.includes('busy=true'))row.busy=true;if(sql.includes('busy=false'))row.busy=false;if(sql.includes('preview_port=$2'))row.preview_port=args[1];}
    if(sql.startsWith('DELETE FROM cloud_environments'))registrations.delete(args[0]);return {rows:[]};
  }};
  const send=async(item,data)=>{const ack=once(item.child,'message');item.child.send(data);await ack;};
  const control=async args=>{
    actions.push(args.slice());const op=args[0];
    if(op==='image')return {stdout:JSON.stringify([{Id:'fixture-image'}])};
    if(op==='ps')return {stdout:[...children.values()].map(v=>v.id).join('\n')};
    if(op==='run'){
      const name=args[args.indexOf('--name')+1],mount=args[args.indexOf('--mount')+1],root=mount.split(',').find(s=>s.startsWith('source=')).slice(7);
      const child=spawn(process.execPath,['--input-type=module','-e',`import {writeFile} from 'node:fs/promises';import {join} from 'node:path';let paused=false;process.on('message',async m=>{if(m.pause!==undefined)paused=m.pause;if(m.bytes!==undefined&&!paused)await writeFile(join(process.argv[1],'background.bin'),Buffer.alloc(m.bytes));process.send({paused});});process.send('ready');`,root],{stdio:['ignore','ignore','pipe','ipc'],windowsHide:true});child.stderr.resume();
      const done=once(child,'exit');await once(child,'message');const item={name,child,done,root,id:createHash('sha256').update(name).digest('hex'),paused:false};children.set(name,item);return {stdout:item.id};
    }
    const item=children.get(args[1])||[...children.values()].find(v=>v.id===args[1]);
    if(op==='inspect'){assert.ok(item);return {stdout:JSON.stringify([{Name:'/'+item.name,State:{Running:true,Paused:item.paused},Image:'fixture-image',Config:{User:'1000:1000',Labels:{[sandboxPolicyLabel]:sandboxPolicyIdentity()}},HostConfig:{NetworkMode:'none',ReadonlyRootfs:true}}])};}
    if(op==='pause'||op==='unpause'){assert.ok(item);item.paused=op==='pause';await send(item,{pause:item.paused});return {stdout:''};}
    if(op==='rm'){const target=children.get(args.at(-1));if(target){target.child.kill();await target.done;children.delete(target.name);}return {stdout:''};}
    throw Error('Unexpected protocol: '+args.join(' '));
  };
  f.cleanup.push(async()=>{for(const item of children.values()){item.child.kill();await item.done;}});
  const service=()=>{const value=new WorkspacesService({dataDir:f.home},{status:async()=>({available:true})},db);value.control=control;
    value.spawnCommand=()=>spawn(process.execPath,['-e',`process.stdin.once('data',()=>process.stdout.write(JSON.stringify({type:'result',result:{stdout:'command complete',exitCode:0}})+'\\n'));setInterval(()=>{},1000);`],{stdio:['pipe','pipe','pipe'],windowsHide:true});return value;};
  return {service,children,registrations,actions,send};
}

test('production workspace lifecycle monitors a real background writer after command return and retains its output',async t=>{
  const f=await fixture(t),wire=await transport(f),service=wire.service(),task={id:randomUUID(),owner_id:f.scope.ownerId,workspace_id:f.scope.workspaceId};
  f.cleanup.push(()=>service.onApplicationShutdown());
  assert.equal((await service.run(task,{kind:'code',language:'shell',code:'fixture'})).result.stdout,'command complete');
  assert.equal((await service.status(task)).busy,false);
  const item=[...wire.children.values()][0];await wire.send(item,{bytes:1200000});
  await until(async()=>!(await service.status(task)).running);
  assert.equal(wire.children.size,0);assert.equal((await readFile(join(f.root,'background.bin'))).length,1200000);
  assert.ok(!wire.actions.some(args=>args.includes('du')),'legacy fixed quota monitor removed');
  assert.equal((await listExecutionStorage(f.home)).length,0);
});

test('production service shutdown pauses idle previews and restart reclaims the same reservation before resuming',async t=>{
  const f=await fixture(t),wire=await transport(f),task={id:randomUUID(),owner_id:f.scope.ownerId,workspace_id:f.scope.workspaceId};let service=wire.service();
  f.cleanup.push(()=>service.onApplicationShutdown());
  await service.startPreview(task,'fixture',4173);const record=(await listExecutionStorage(f.home))[0],item=[...wire.children.values()][0];
  await wire.send(item,{bytes:1000});await service.onApplicationShutdown();assert.equal(item.paused,true);
  await wire.send(item,{bytes:2000});assert.equal((await readFile(join(f.root,'background.bin'))).length,1000);
  service=wire.service();await service.onApplicationBootstrap();
  assert.equal((await service.status(task)).previewPort,4173);assert.equal(item.paused,false);
  assert.equal((await listExecutionStorage(f.home))[0].operationId,record.operationId);assert.equal(wire.children.size,1);
  await service.stopTask(task);assert.equal(wire.children.size,0);assert.equal((await listExecutionStorage(f.home)).length,0);
  assert.equal(wire.registrations.size,0,'stopped generations leave no unbounded cloud environment history');
});

test('another live host remains protected and a recovered interrupted command retires only its own generation',async t=>{
  const f=await fixture(t),wire=await transport(f),task={id:randomUUID(),owner_id:f.scope.ownerId,workspace_id:f.scope.workspaceId};let service=wire.service();
  f.cleanup.push(()=>service.onApplicationShutdown());await service.run(task,{kind:'code',language:'shell',code:'fixture'});
  const competitor=wire.service();f.cleanup.push(()=>competitor.onApplicationShutdown());
  await competitor.onApplicationBootstrap();assert.equal(wire.children.size,1);assert.equal((await competitor.status(task)).running,false);
  const item=[...wire.children.values()][0];wire.registrations.get(item.name).busy=true;
  await service.onApplicationShutdown();service=wire.service();await service.onApplicationBootstrap();
  assert.equal(wire.children.size,0);assert.equal((await service.status(task)).running,false);assert.equal((await listExecutionStorage(f.home)).length,0);
});

test('file-count exhaustion stops a background environment and retains the actual count',async t=>{
  const f=await fixture(t),guard=await createExecutionStorage(f.home,f);f.cleanup.push(()=>guard.stop(async()=>{}));
  for(let i=0;i<5;i++)await writeFile(join(f.root,'file-'+i),'x');
  await assert.rejects(guard.check(),{code:'STORAGE_WRITE_LIMIT'});await guard.stop(async()=>{},'failed');
  const ledger=await f.ledger();try{const row=ledger.db.prepare('SELECT * FROM operations').get();assert.equal(row.actual_files,5);assert.equal(row.status,'overdrawn');}finally{ledger.close();}
});

for(const namespace of ['.zelos-tasks','.zelos/runtime/tasks'])test(`parent execution excludes ${namespace} while shared workspace scopes count both consumers`,async t=>{
  const f=await fixture(t);await writeFile(join(f.home,'settings.json'),JSON.stringify({storage:{budget:{limits:{workspaceMiB:4,taskMiB:2},streamChunkMiB:1}}}));
  const taskId=randomUUID(),childRoot=join(f.root,namespace,taskId);await mkdir(childRoot,{recursive:true});
  const parent=await createExecutionStorage(f.home,f),child=await createExecutionStorage(f.home,{...f,key:'child',name:'child-generation',root:childRoot,scope:{...f.scope,taskId}});
  f.cleanup.push(()=>parent.stop(async()=>{}),()=>child.stop(async()=>{}));
  await writeFile(join(f.root,'parent'),Buffer.alloc(80000));await writeFile(join(childRoot,'child'),Buffer.alloc(180000));
  await child.check();await parent.check();
  const ledger=await f.ledger();try {const rows=ledger.db.prepare('SELECT observed_bytes FROM operations').all();assert.deepEqual(rows.map(row=>row.observed_bytes).sort((a,b)=>a-b),[80000,180000]);}finally{ledger.close();}
});

test('workspace quota measures npm-style links without following targets or blocking ordinary runtime use',async t=>{
  const f=await fixture(t),outside=join(f.base,'external');await mkdir(outside);await writeFile(join(outside,'large'),Buffer.alloc(1200000));
  await symlink(outside,join(f.root,'dependency'),process.platform==='win32'?'junction':'dir');
  const guard=await createExecutionStorage(f.home,f);f.cleanup.push(()=>guard.stop(async()=>{}));await guard.check();
  const ledger=await f.ledger();try {const row=ledger.db.prepare('SELECT * FROM roots').get();assert.ok(ledger.usage(row,f.scope).workspace.bytes<1000);assert.equal(ledger.usage(row,f.scope).workspace.files,1);}finally{ledger.close();}
  assert.equal((await readFile(join(outside,'large'))).length,1200000);
});

test('settlement acknowledgement failure retries against the same durable receipt after confirmed exit',async t=>{
  const f=await fixture(t),guard=await createExecutionStorage(f.home,f);f.cleanup.push(()=>guard.stop(async()=>{}));
  await writeFile(join(f.root,'kept'),Buffer.alloc(300));
  const ledger=await f.ledger(),prototype=Object.getPrototypeOf(ledger),original=prototype.settle;ledger.close();let injected=false,stops=0;
  t.mock.method(prototype,'settle',function(...args){const result=original.apply(this,args);if(!injected){injected=true;throw Error('acknowledgement lost');}return result;});
  await assert.rejects(guard.stop(async()=>{stops++;}),/acknowledgement lost/);
  await guard.stop(async()=>{stops++;});assert.equal(stops,2);
  const current=await f.ledger();try{const row=current.db.prepare('SELECT * FROM operations').get();assert.equal(row.status,'settled');assert.equal(row.actual_bytes,300);assert.equal(current.db.prepare('SELECT COUNT(*) AS n FROM operations').get().n,1);}finally{current.close();}
});

test('concurrent stop requests release one environment slot exactly once',async t=>{
  const f=await fixture(t),wire=await transport(f),service=wire.service(),task={id:randomUUID(),owner_id:f.scope.ownerId,workspace_id:f.scope.workspaceId};
  f.cleanup.push(()=>service.onApplicationShutdown());await service.run(task,{kind:'code',language:'shell',code:'fixture'});
  const original=service.capacity.release.bind(service.capacity);let releases=0;
  t.mock.method(service.capacity,'release',key=>{releases++;return original(key);});
  await Promise.all([service.stopTask(task),service.stopTask(task)]);assert.equal(releases,1);assert.equal(wire.children.size,0);
});

test('failed generation removal keeps the real child, reservation and capacity until a confirmed retry',async t=>{
  const f=await fixture(t),wire=await transport(f),service=wire.service(),task={id:randomUUID(),owner_id:f.scope.ownerId,workspace_id:f.scope.workspaceId};
  f.cleanup.push(()=>service.onApplicationShutdown());await service.run(task,{kind:'code',language:'shell',code:'fixture'});
  const control=service.control.bind(service),release=service.capacity.release.bind(service.capacity);let failure=true,releases=0;
  t.mock.method(service,'control',async(...args)=>{if(failure&&args[0][0]==='rm')throw Error('engine temporarily unavailable');return control(...args);});
  t.mock.method(service.capacity,'release',key=>{releases++;return release(key);});
  await assert.rejects(service.stopTask(task),/无法停止工作空间/);
  assert.equal(releases,0);assert.equal(wire.children.size,1);assert.equal((await listExecutionStorage(f.home)).length,1);assert.equal((await service.status(task)).busy,true);
  failure=false;await service.stopTask(task);assert.equal(releases,1);assert.equal(wire.children.size,0);assert.equal((await listExecutionStorage(f.home)).length,0);
});
