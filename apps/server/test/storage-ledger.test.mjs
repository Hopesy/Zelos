import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, readFile, rm, statfs, symlink, lstat, link } from 'node:fs/promises';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { openStorageLedger } from '../src/storage-ledger.mjs';
import { resolveStorageBudget } from '../src/storage-budget.mjs';
import { pruneStorageHistory } from '../src/storage-history.mjs';

const temporary = process.env.ZELOS_TEST_TEMP ? join(process.env.ZELOS_TEST_TEMP, 'ledger') : fileURLToPath(new URL('../../../.Zelos-temp/storage-ledger/', import.meta.url));
const MiB = 1024 * 1024;
const policy = resolveStorageBudget({ storage: { budget: { limits: { instanceMiB: 1, instanceFiles: 10 } } } });

test('materialized growth and remaining reservation are charged once before and after active scans and receipt expiry', async t => {
  const { ledger, root, rootId } = await fixture(t);
  const scope = { ownerId:'owner', workspaceId:'workspace', taskId:'task' }, projections = [{scope:{},relativePath:''}, {scope:{ownerId:'owner'},relativePath:''}, {scope:{ownerId:'owner',workspaceId:'workspace'},relativePath:''}, {scope,relativePath:''}];
  await ledger.measure(rootId,projections);
  const first = await ledger.reserve(rootId,{operationId:'stream-one',scope,bytes:700000,files:1,policy,writer:'external'});
  await writeFile(join(root,'one'),Buffer.alloc(600000,1));
  assert.deepEqual(ledger.observe(first.token,{actualBytes:600000,actualFiles:1}),{observedBytes:600000,observedFiles:1,remainingBytes:100000,remainingFiles:0,exceeded:false});
  const second = await ledger.reserve(rootId,{operationId:'stream-two',scope,bytes:300000,files:1,policy,writer:'external'});
  assert.equal(second.status,'held');
  await ledger.measure(rootId,projections,{allowActive:true});
  for(const name of ['instance','account','workspace','task']) {
    const usage=ledger.usage(ledger.root(rootId),scope)[name]; assert.equal(usage.bytes,600000); assert.equal(usage.reservedBytes,400000);
  }
  await writeFile(join(root,'two'),Buffer.alloc(100000,2));ledger.observe(second.token,{actualBytes:100000,actualFiles:1});
  assert.equal(ledger.usage(ledger.root(rootId),scope).task.bytes,700000);
  ledger.settle(first.token,{actualBytes:600000,actualFiles:1});
  assert.equal(ledger.usage(ledger.root(rootId),scope).task.bytes,700000);
  ledger.db.prepare('UPDATE operations SET completed_at=? WHERE token=?').run(Date.now()-40*86400000,first.token);
  assert.equal(pruneStorageHistory(ledger,{rootId}).operations,1);
  assert.equal(ledger.usage(ledger.root(rootId),scope).task.bytes,700000);
  assert.equal(ledger.db.prepare('SELECT count(*) AS n FROM usage_observations').get().n,0);
  await ledger.measure(rootId,projections,{allowActive:true});
  ledger.settle(second.token,{actualBytes:100000,actualFiles:1});
  assert.equal(ledger.usage(ledger.root(rootId),scope).task.bytes,700000);
  assert.equal(ledger.status(rootId).reservedBytes,0);
});

test('observation revisions fence concurrent scans; deletion refresh restores available quota',async t=>{
  const {ledger,root,rootId}=await fixture(t);
  const reservation=await ledger.reserve(rootId,{operationId:'changing',bytes:700000,files:1,policy,writer:'external'});
  await writeFile(join(root,'file'),Buffer.alloc(500000));ledger.observe(reservation.token,{actualBytes:500000,actualFiles:1});
  // Keep the writer advancing throughout the asynchronous registration and scan.
  const writer=setInterval(()=>ledger.observe(reservation.token,{actualBytes:500000,actualFiles:1}),1);
  try{await assert.rejects(ledger.measure(rootId,undefined,{allowActive:true}),{code:'STORAGE_MEASUREMENT_CHANGED'});}finally{clearInterval(writer);}
  await ledger.measure(rootId,undefined,{allowActive:true});
  await rm(join(root,'file'));ledger.observe(reservation.token,{actualBytes:0,actualFiles:0});
  await ledger.measure(rootId,undefined,{allowActive:true});
  const usage=ledger.usage(ledger.root(rootId),{}).instance;assert.equal(usage.bytes,0);assert.equal(usage.reservedBytes,700000);
  const next=await ledger.reserve(rootId,{operationId:'available',bytes:300000,policy});assert.equal(next.status,'held');
});

test('a scan after an unreported truncation retains observed charge until a new writer measurement',async t=>{
  const {ledger,root,rootId}=await fixture(t);
  const item=await ledger.reserve(rootId,{operationId:'truncate-between-samples',bytes:700000,files:1,policy,writer:'external'});
  await writeFile(join(root,'file'),Buffer.alloc(500000));ledger.observe(item.token,{actualBytes:500000,actualFiles:1});
  await rm(join(root,'file'));
  await ledger.measure(rootId,undefined,{allowActive:true});
  let usage=ledger.usage(ledger.root(rootId),{}).instance;
  assert.equal(usage.bytes,500000);assert.equal(usage.reservedBytes,200000);
  await writeFile(join(root,'file'),Buffer.alloc(600000));ledger.observe(item.token,{actualBytes:600000,actualFiles:1});
  usage=ledger.usage(ledger.root(rootId),{}).instance;assert.equal(usage.bytes,600000);assert.equal(usage.reservedBytes,100000);
  await rm(join(root,'file'));ledger.observe(item.token,{actualBytes:0,actualFiles:0});
  await ledger.measure(rootId,undefined,{allowActive:true});
  assert.equal(ledger.usage(ledger.root(rootId),{}).instance.bytes,0);
});

test('observed overrun remains charged and is reported to the writer; closed observations reject',async t=>{
  const {ledger,root,rootId}=await fixture(t);
  const item=await ledger.reserve(rootId,{operationId:'overrun',bytes:10,files:1,policy,writer:'external'});
  await writeFile(join(root,'written'),Buffer.alloc(20));
  assert.equal(ledger.observe(item.token,{actualBytes:20,actualFiles:1}).exceeded,true);
  assert.equal((await ledger.check(item.token,policy)).rejection.code,'STORAGE_WRITE_LIMIT');
  assert.equal(ledger.status(rootId).observedBytes,20);assert.equal(ledger.status(rootId).reservedBytes,0);
  assert.equal(ledger.usage(ledger.root(rootId),{}).instance.bytes,20);
  assert.throws(()=>ledger.observe(item.token,{actualBytes:-1,actualFiles:0}),{code:'STORAGE_INVALID_REQUEST'});
  ledger.settle(item.token,{actualBytes:20,actualFiles:1});
  assert.equal(ledger.usage(ledger.root(rootId),{}).instance.bytes,20);
  assert.throws(()=>ledger.observe(item.token,{actualBytes:0,actualFiles:0}),{code:'STORAGE_OPERATION_CLOSED'});
});

test('schema seven upgrades preserve active reservations and initialize observation baselines',async t=>{
  const {ledger,directory,rootId}=await fixture(t);
  const item=await ledger.reserve(rootId,{operationId:'upgrade-live',bytes:400,files:1,policy,writer:'external'});
  ledger.db.exec('DROP TABLE usage_observations; ALTER TABLE operations DROP COLUMN observed_bytes; ALTER TABLE operations DROP COLUMN observed_files; PRAGMA user_version=7');
  const before=ledger.db.prepare('SELECT * FROM operations').all().map(row=>({...row}));
  const upgraded=await openStorageLedger(directory);
  try{
    assert.equal(upgraded.db.prepare('PRAGMA user_version').get().user_version,13);
    assert.deepEqual(upgraded.db.prepare('SELECT * FROM operations').all().map(({observed_bytes,observed_files,...row})=>row),before);
    assert.equal(upgraded.owned(item.token).observed_bytes,0);assert.equal(upgraded.status(rootId).reservedBytes,400);
  }finally{upgraded.close();}
});
test('durable scope paths aggregate devices, collapse parent aliases and deduplicate hardlinked bytes',async t=>{
  const {ledger,root,rootId}=await fixture(t),scope={ownerId:'owner'};
  for(const path of ['device-a/nested','device-b'])await mkdir(join(root,path),{recursive:true});
  await writeFile(join(root,'device-a','first'),Buffer.alloc(100));await writeFile(join(root,'device-a/nested','second'),Buffer.alloc(200));
  await writeFile(join(root,'device-b','third'),Buffer.alloc(300));
  await link(join(root,'device-a','first'),join(root,'device-b','shared'));
  await ledger.measure(rootId,[{scope,relativePath:'device-a',exclusive:true}]);
  assert.equal(ledger.usage(ledger.root(rootId),scope).account.bytes,300);
  await ledger.registerScopePaths(rootId,[{scope,relativePath:'device-b',exclusive:true}]);
  assert.equal(ledger.usage(ledger.root(rootId),scope).account.status,'missing');
  await ledger.measure(rootId,[{scope,relativePath:'device-b',exclusive:true},{scope,relativePath:'device-a/nested',exclusive:true}]);
  let usage=ledger.usage(ledger.root(rootId),scope).account;assert.equal(usage.bytes,600);assert.equal(usage.files,4);
  await writeFile(join(root,'device-a','extra'),Buffer.alloc(50));
  await ledger.measure(rootId,[{scope,relativePath:'device-b'}]);
  usage=ledger.usage(ledger.root(rootId),scope).account;assert.equal(usage.bytes,650);assert.equal(usage.files,5);
  assert.equal(ledger.db.prepare('SELECT COUNT(*) AS n FROM scope_paths WHERE scope=?').get(JSON.stringify(['account','owner'])).n,3);
});

test('exclusive account paths reject same, parent and child ownership conflicts atomically',async t=>{
  const {ledger,root,rootId}=await fixture(t);
  await mkdir(join(root,'device/nested'),{recursive:true});await mkdir(join(root,'second'));
  await ledger.registerScopePaths(rootId,[{scope:{ownerId:'owner-a'},relativePath:'device',exclusive:true}]);
  for(const path of ['device','device/nested','']){
    await assert.rejects(ledger.registerScopePaths(rootId,[{scope:{ownerId:'owner-b'},relativePath:'second',exclusive:true},{scope:{ownerId:'owner-b'},relativePath:path,exclusive:true}]),{code:'STORAGE_SCOPE_CONFLICT'});
    assert.equal(ledger.db.prepare('SELECT COUNT(*) AS n FROM scope_paths WHERE scope=?').get(JSON.stringify(['account','owner-b'])).n,0);
  }
  // A historical whole-home estimate can coexist until explicit inventory migration.
  await ledger.registerScopePaths(rootId,[{scope:{ownerId:'legacy'},relativePath:''}]);
  await assert.rejects(ledger.registerScopePaths(rootId,[{scope:{ownerId:'legacy'},relativePath:'',exclusive:true}]),{code:'STORAGE_SCOPE_CONFLICT'});
});

test('schema nine upgrades preserve unknown historical paths and live reservations',async t=>{
  const {ledger,root,directory,rootId}=await fixture(t),scope={ownerId:'old-owner'};
  await mkdir(join(root,'device-a'));await mkdir(join(root,'device-b'));
  await writeFile(join(root,'device-a','one'),Buffer.alloc(2000));await writeFile(join(root,'device-b','two'),Buffer.alloc(3000));
  await ledger.measure(rootId,[{scope,relativePath:''}]);
  const item=await ledger.reserve(rootId,{operationId:'schema-nine-live',scope,bytes:10000,files:1,policy,writer:'external'});
  ledger.db.exec('DROP TABLE scope_paths; ALTER TABLE usage DROP COLUMN paths_complete; PRAGMA user_version=9');
  const upgraded=await openStorageLedger(directory);
  try{
    assert.equal(upgraded.db.prepare('PRAGMA user_version').get().user_version,13);
    assert.equal(upgraded.owned(item.token).status,'held');
    await upgraded.measure(rootId,[{scope,relativePath:'device-a',exclusive:true}],{allowActive:true});
    const usage=upgraded.usage(upgraded.root(rootId),scope).account;
    assert.equal(usage.bytes,5000);assert.equal(usage.reservedBytes,10000);
    assert.equal(upgraded.db.prepare('SELECT paths_complete FROM usage WHERE scope=?').get(JSON.stringify(['account','old-owner'])).paths_complete,0);
  }finally{upgraded.close();}
});

async function fixture(t, configured = policy) {
  await mkdir(temporary, { recursive: true });
  const base = await mkdtemp(join(temporary, 'run-')), directory = join(base, 'control'), root = join(base, 'data'), children = [];
  await mkdir(root);
  const ledger = await openStorageLedger(directory);
  const rootId = await ledger.registerRoot(root, { instanceId: 'instance-a', policy: configured });
  await ledger.measure(rootId);
  t.after(async () => {
    for (const child of children) if (child.exitCode === null && child.signalCode === null) { child.kill(); await once(child, 'exit'); }
    ledger.close();
    const path = resolve(base), rel = relative(resolve(temporary), path);
    assert.ok(rel && !rel.startsWith('..') && !isAbsolute(rel));
    await rm(path, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  const worker = join(base, 'worker.mjs');
  await writeFile(worker, `import {openStorageLedger} from ${JSON.stringify(new URL('../src/storage-ledger.mjs', import.meta.url).href)};
import {writeFile} from 'node:fs/promises'; import {join} from 'node:path';
const [directory,root,name,bytes,policyText,writer]=process.argv.slice(2), policy=JSON.parse(policyText);
const ledger=await openStorageLedger(directory), rootId=await ledger.registerRoot(root,{instanceId:'instance-a',policy});
const result=await ledger.reserve(rootId,{operationId:name,bytes:Number(bytes),files:1,policy,writer});
if(result.rejection){process.send({kind:'ready',result});ledger.close();process.disconnect();}
else {const command=new Promise(resolve=>process.once('message',resolve));process.send({kind:'ready',result});
const action=await command;
if(action==='write-and-hold'){await writeFile(join(root,name),Buffer.alloc(128,7));process.send({kind:'written'});await new Promise(()=>{});}
else {await writeFile(join(root,name),Buffer.alloc(128,7));ledger.settle(result.token,{actualBytes:128,actualFiles:1});ledger.close();process.disconnect();}}
`);
  const start = (name, bytes, writer = 'host') => {
    const child = spawn(process.execPath, [worker, directory, root, name, String(bytes), JSON.stringify(configured), writer], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'], windowsHide: true });
    children.push(child); let errors = '';
    child.stderr.on('data', chunk => { errors = (errors + chunk).slice(-4000); });
    const ready = new Promise((resolve, reject) => {
      child.once('error', reject); child.once('message', resolve);
      child.once('exit', code => { if (code) reject(Error(errors)); });
    });
    const done = once(child, 'exit');
    return { child, ready, done };
  };
  return { base, root, ledger, rootId, directory, start };
}

test('schema eight upgrades preserve observations and add generation ownership without modifying old tokens',async t=>{
  const {ledger,root,rootId,directory}=await fixture(t);
  const item=await ledger.reserve(rootId,{operationId:'schema-eight',bytes:600,files:1,policy,writer:'external'});
  await writeFile(join(root,'data'),Buffer.alloc(100));ledger.observe(item.token,{actualBytes:100,actualFiles:1});await ledger.measure(rootId,undefined,{allowActive:true});
  ledger.db.exec('ALTER TABLE operations DROP COLUMN external_context; PRAGMA user_version=8');
  const upgraded=await openStorageLedger(directory);
  try{assert.equal(upgraded.db.prepare('PRAGMA user_version').get().user_version,13);assert.equal(upgraded.owned(item.token).external_context,null);assert.equal(upgraded.status(rootId).observedBytes,100);assert.equal(upgraded.usage(upgraded.root(rootId),{}).instance.bytes,100);assert.equal(upgraded.status(rootId).reservedBytes,500);}finally{upgraded.close();}
});

test('reservations are idempotent, extended atomically and settled once with actual usage retained', async t => {
  const { ledger, rootId, root } = await fixture(t);
  const reservation = await ledger.reserve(rootId, { operationId: 'one', bytes: 400000, files: 1, policy });
  assert.equal(reservation.status, 'held');
  const again = await ledger.reserve(rootId, { operationId: 'one', bytes: 400000, files: 1, policy });
  assert.equal(again.token, reservation.token); assert.equal(again.reused, true);
  assert.equal(ledger.status(rootId).reservedBytes, 400000);
  const extended = await ledger.extend(reservation.token, { bytes: 200000, policy });
  assert.equal(extended.bytes, 600000);
  const rejected = await ledger.reserve(rootId, { operationId: 'too-much', bytes: 500000, policy });
  assert.ok(rejected.rejection.reasons.includes('instance-bytes-budget'));
  await writeFile(join(root, 'result'), Buffer.alloc(256));
  ledger.settle(reservation.token, { actualBytes: 256, actualFiles: 1 });
  assert.equal(ledger.settle(reservation.token, { actualBytes: 256, actualFiles: 1 }).reused, true);
  assert.throws(() => ledger.settle(reservation.token, { actualBytes: 0 }), { code: 'STORAGE_SETTLEMENT_CONFLICT' });
  assert.equal(ledger.status(rootId).reservedBytes, 0);
  const near = await ledger.reserve(rootId, { operationId: 'remaining', bytes: MiB - 255, policy });
  assert.ok(near.rejection); // The 256 committed bytes still count before a fresh scan.
  await ledger.measure(rootId);
  const exact = await ledger.reserve(rootId, { operationId: 'exact', bytes: MiB - 256, policy });
  assert.equal(exact.status, 'held'); ledger.settle(exact.token, { outcome: 'cancelled' });
});

test('four real processes share one budget and the committed total stays within capacity', { timeout: 30000 }, async t => {
  const { ledger, rootId, start } = await fixture(t);
  const workers = Array.from({ length: 4 }, (_, i) => start(`child-${i}`, 400000));
  const ready = await Promise.all(workers.map(async worker => ({ worker, ...(await worker.ready) })));
  const accepted = ready.filter(item => item.result.status === 'held'), refused = ready.filter(item => item.result.rejection);
  assert.equal(accepted.length, 2); assert.equal(refused.length, 2);
  assert.equal(ledger.status(rootId).reservedBytes, 800000);
  for (const item of accepted) item.worker.child.send('finish');
  await Promise.all(workers.map(worker => worker.done));
  assert.equal(ledger.status(rootId).reservedBytes, 0); assert.equal(ledger.status(rootId).activeOperations, 0);
});

test('separate instance roots share volume reservations without allocating large test files', async t => {
  const unbounded = resolveStorageBudget();
  const { base, root, ledger, rootId } = await fixture(t, unbounded);
  const other = join(base, 'second-instance'); await mkdir(other);
  const otherId = await ledger.registerRoot(other, { instanceId: 'instance-b', policy: unbounded });
  const fs = await statfs(root, { bigint: true }), available = Number(fs.bavail * fs.bsize);
  assert.ok(available > 5 * 1024 ** 3, 'This metadata-only contention test needs at least 5 GiB free');
  const large = await ledger.reserve(rootId, { operationId: 'reserve-only', bytes: available - 3 * 1024 ** 3, policy: unbounded });
  assert.equal(large.status, 'held');
  const refused = await ledger.reserve(otherId, { operationId: 'second', bytes: 2 * 1024 ** 3, policy: unbounded });
  assert.ok(refused.rejection.reasons.includes('volume-reserve'));
  ledger.settle(large.token, { outcome: 'cancelled' });
  const small = await ledger.reserve(otherId, { operationId: 'small', bytes: 1, policy: unbounded });
  assert.equal(small.status, 'held'); ledger.settle(small.token);
});

test('crashed direct writers retain bytes until process-exit verification and a complete recovery scan', { timeout: 30000 }, async t => {
  const { ledger, rootId, root, base, start } = await fixture(t);
  const legacy={ownerId:'legacy-owner'};
  await mkdir(join(root,'old-device'));await writeFile(join(root,'old-device','history'),Buffer.alloc(2000));
  await ledger.measure(rootId,[{scope:legacy,relativePath:'old-device'}]);
  ledger.db.prepare('UPDATE usage SET paths_complete=0 WHERE scope=?').run(JSON.stringify(['account','legacy-owner']));
  await rm(join(root,'old-device','history'));
  const worker = start('crash', 400000), { result } = await worker.ready;
  assert.equal(result.status, 'held');
  assert.equal((await ledger.recover(rootId)).reason, 'writer-alive');
  const written = once(worker.child, 'message'); worker.child.send('write-and-hold'); await written;
  worker.child.kill(); await worker.done;
  assert.equal(ledger.status(rootId).reservedBytes, 400000);
  const external=join(base,'external'),link=join(root,'dependency');await mkdir(external);await writeFile(join(external,'keep'),Buffer.alloc(4096));
  await symlink(external,link,process.platform==='win32'?'junction':'dir');
  const recovery = await ledger.recover(rootId);
  assert.equal(recovery.status, 'reconciled'); assert.equal(recovery.bytes, 128+(await lstat(link)).size);
  assert.equal((await readFile(join(external,'keep'))).length,4096);
  assert.equal(ledger.status(rootId).reservedBytes, 0);
  assert.equal(ledger.db.prepare('SELECT paths_complete FROM usage WHERE scope=?').get(JSON.stringify(['instance'])).paths_complete,1);
  await ledger.measure(rootId,[{scope:legacy,relativePath:'old-device'}]);
  assert.ok(ledger.usage(ledger.root(rootId),legacy).account.bytes>=2000);
  assert.equal((await readFile(join(root, 'crash'))).length, 128);
  const over = await ledger.reserve(rootId, { operationId: 'after-crash', bytes: MiB - 127, policy });
  assert.ok(over.rejection);
});

test('external process trees, missing measurements and symlinked roots retain conservative state', { timeout: 30000 }, async t => {
  const { ledger, rootId, base, root, start } = await fixture(t);
  const worker = start('external', 100, 'external'); await worker.ready; worker.child.kill(); await worker.done;
  assert.equal((await ledger.recover(rootId)).reason, 'writer-status-required');
  assert.equal(ledger.status(rootId).reservedBytes, 100);
  const missing = await ledger.reserve(rootId, { operationId: 'scope', bytes: 1, scope: { ownerId: 'a', workspaceId: 'w' }, policy });
  assert.ok(missing.rejection.reasons.includes('workspace-bytes-measurement'));
  const linked = join(base, 'linked'); await symlink(root, linked, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(ledger.registerRoot(linked, { instanceId: 'linked', policy }), { code: 'STORAGE_UNSAFE_PATH' });
  const nested = join(root, 'nested'); await mkdir(nested);
  await assert.rejects(ledger.registerRoot(nested, { instanceId: 'nested', policy }), { code: 'STORAGE_OVERLAPPING_ROOT' });
});
