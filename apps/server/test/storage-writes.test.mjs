import 'reflect-metadata';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, readFile, rm, readdir, lstat, symlink, link } from 'node:fs/promises';
import { join, relative, resolve, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { putStoredFile, putObject } from '../dist/storage.js';
import { writeImmutableStorageFile, replaceStorageFile } from '../dist/storage-writes.mjs';
import { reserveStorageWrite, storageLocation } from '../dist/storage-governance.mjs';
import { openStorageLedger } from '../dist/storage-ledger.mjs';

const temporary = process.env.ZELOS_TEST_TEMP || fileURLToPath(new URL('../../../.Zelos-temp/storage-writes/', import.meta.url));
test('atomic replacement reserves the temporary copy, preserves concurrent edits and charges only retained growth',async t=>{
 const f=await fixture(t,'accounts',{}),target=join(f.root,'replace.txt');await writeFile(target,'old');
 const admit=()=>reserveStorageWrite(f.root,{bytes:11,files:1});
 const saved=await replaceStorageFile(f.root,target,Buffer.from('replacement'),{admit});assert.equal(saved.created,true);
 const reused=await replaceStorageFile(f.root,target,Buffer.from('replacement'),{admit:()=>{throw Error('reuse should not reserve');}});assert.equal(reused.created,false);
 await assert.rejects(replaceStorageFile(f.root,target,Buffer.from('next'),{admit,beforePublish:()=>writeFile(target,'manual user edit')}),{code:'STORAGE_CONTENT_CHANGED'});
 assert.equal(await readFile(target,'utf8'),'manual user edit');
 const controller=new AbortController();
 await assert.rejects(replaceStorageFile(f.root,target,Buffer.from('cancelled'),{admit,signal:controller.signal,beforePublish:async()=>controller.abort()}),{name:'AbortError'});
 assert.equal(await readFile(target,'utf8'),'manual user edit');
 const db=await f.ledger();try{const rows=db.db.prepare('SELECT status,actual_bytes,actual_files FROM operations').all();assert.equal(rows.length,3);assert.ok(rows.every(row=>row.status==='settled'));assert.equal(rows.reduce((n,row)=>n+row.actual_bytes,0),8);assert.ok(rows.every(row=>row.actual_files===0));}finally{db.close();}
 await f.clear();
});
async function fixture(t, scope = 'accounts', limits = { accountMiB: 1 }) {
  await mkdir(temporary, { recursive: true });
  const base = await mkdtemp(join(temporary, 'run-writes-')), root = join(base, 'home');
  await mkdir(join(root, 'state'), { recursive: true });
  if (scope) await writeFile(join(root, 'state', 'layout.json'), JSON.stringify({ version: 3, scope }));
  await writeFile(join(root, 'settings.json'), JSON.stringify({ storage: { cleanup: { enabled: false }, budget: { limits } } }));
  const env = { ZELOS_STORAGE_CONTROL_DIR: process.env.ZELOS_STORAGE_CONTROL_DIR }; delete process.env.ZELOS_STORAGE_CONTROL_DIR;
  const cleanups = [];
  t.after(async () => {
    for (const cleanup of cleanups.reverse()) await cleanup();
    for (const [key, value] of Object.entries(env)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
    const rel = relative(resolve(temporary), resolve(base)); assert.ok(rel && !rel.startsWith('..') && !isAbsolute(rel));
    assert.ok(!(await lstat(base)).isSymbolicLink());
    await rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  const ledger = async () => { const location = await storageLocation(root); return openStorageLedger(location.directory); };
  const clear = async () => assert.deepEqual((await readdir(root, { recursive: true })).filter(name => /\.tmp$|\.write-lock$/.test(name)), []);
  return { base, root, ledger, clear, cleanups };
}

test('account limits, immutable reuse and four identical uploads count retained content once', async t => {
  const f = await fixture(t, 'accounts', { accountMiB: 1, accountFiles: 1 });
  const bytes = Buffer.alloc(600000, 7);
  const values = await Promise.all(Array.from({ length: 4 }, () => putStoredFile(f.root, 'a', bytes)));
  assert.equal(values.filter(value => value.created).length, 1);
  assert.equal(new Set(values.map(value => value.path)).size, 1);
  await assert.rejects(putStoredFile(f.root, 'a', Buffer.from('next')), error => error.code === 'STORAGE_BUDGET_EXCEEDED' && error.details.reasons.includes('account-files-budget'));
  const other = await putStoredFile(f.root, 'b', bytes); assert.notEqual(other.path, values[0].path);
  assert.deepEqual(await readFile(values[0].path), bytes);
  const ledger = await f.ledger();
  try { const rows = ledger.db.prepare('SELECT status,actual_bytes,actual_files FROM operations').all();
    assert.equal(rows.length, 2); assert.ok(rows.every(row => row.status === 'settled' && row.actual_bytes === 600000 && row.actual_files === 1));
  } finally { ledger.close(); }
  await f.clear();
});

test('four real upload processes contend for one account budget and persist at most two files', { timeout: 45000 }, async t => {
  const f = await fixture(t); const url = new URL('../dist/storage.js', import.meta.url).href;
  const workers = Array.from({ length: 4 }, (_, index) => {
    const code = `import {putStoredFile} from ${JSON.stringify(url)};process.send('ready');process.once('message',async()=>{try{await putStoredFile(${JSON.stringify(f.root)},'shared',Buffer.alloc(400000,${index + 1}));process.send({ok:true});}catch(error){process.send({ok:false,code:error.code});}finally{process.disconnect();}});`;
    const child = spawn(process.execPath, ['--input-type=module', '-e', code], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
    const ready = once(child, 'message'), done = once(child, 'exit'); let stderr = ''; child.stderr.on('data', bytes => stderr += bytes);
    f.cleanups.push(async () => { if (child.exitCode === null && child.signalCode === null) { child.kill(); await done; } });
    return { child, ready, done, stderr: () => stderr };
  });
  await Promise.all(workers.map(worker => worker.ready));
  const results = await Promise.all(workers.map(async worker => { const result = once(worker.child, 'message'); worker.child.send('go'); const [value] = await result; const [exit] = await worker.done; assert.equal(exit, 0, worker.stderr()); return value; }));
  assert.equal(results.filter(value => value.ok).length, 2, JSON.stringify(results));
  assert.deepEqual(results.filter(value => !value.ok).map(value => value.code), ['STORAGE_BUDGET_EXCEEDED', 'STORAGE_BUDGET_EXCEEDED']);
  const ledger = await f.ledger();
  try { const rows = ledger.db.prepare('SELECT status,actual_bytes FROM operations').all();
    assert.equal(rows.length, 2); assert.equal(rows.reduce((n, row) => n + row.actual_bytes, 0), 800000); assert.ok(rows.every(row => row.status === 'settled'));
  } finally { ledger.close(); }
  await f.clear();
});

test('cancel and injected disk errors settle cleaned partial writes and retain existing originals', async t => {
  const f = await fixture(t, 'accounts', {});
  const original = await putObject(f.root, 'owner', Buffer.from('original'));
  for (const native of ['ENOSPC', 'EDQUOT', 'EFBIG', 'CANCEL']) {
    const controller = new AbortController();
    const target = join(f.root, 'pending-' + native);
    await assert.rejects(writeImmutableStorageFile(f.root, target, Buffer.from('fixture'), { admit: async () => {
      const reservation = await reserveStorageWrite(f.root, { bytes: 7, files: 1, signal: controller.signal });
      return { ...reservation, check: async () => {
        assert.ok((await readdir(f.root)).some(name => name.endsWith('.tmp')));
        if (native === 'CANCEL') { controller.abort(); reservation.signal.throwIfAborted(); }
        throw Object.assign(Error('simulated native failure at private path'), { code: native });
      } };
    } }), error => native === 'CANCEL' ? error.name === 'AbortError' : error.code === ({ ENOSPC: 'STORAGE_DISK_FULL', EDQUOT: 'STORAGE_QUOTA_EXCEEDED', EFBIG: 'STORAGE_FILE_LIMIT' })[native]);
    assert.equal(await lstat(target).catch(() => null), null);
  }
  const ledger = await f.ledger();
  try { const rows = ledger.db.prepare('SELECT status,actual_bytes,actual_files,outcome FROM operations').all();
    assert.equal(rows.length, 4); assert.ok(rows.every(row => row.status === 'settled' && row.actual_bytes === 0 && row.actual_files === 0));
    assert.equal(rows.filter(row => row.outcome === 'cancelled').length, 1);
  } finally { ledger.close(); }
  assert.equal(await readFile(original.path, 'utf8'), 'original'); await f.clear();
});

test('legacy and local uploads charge each account objects independently', async t => {
  for (const scope of [null, 'local']) {
    const f = await fixture(t, scope, {accountMiB:1});
    const first = await putStoredFile(f.root, 'a', Buffer.alloc(600000, 1), { legacyId: 'legacy-file' });
    if (!scope) assert.equal(first.path, join(f.root, 'uploads', 'a', 'legacy-file'));
    await putStoredFile(f.root, 'b', Buffer.alloc(600000, 2));
    await assert.rejects(putStoredFile(f.root, 'a', Buffer.alloc(600000, 3)), { code: 'STORAGE_BUDGET_EXCEEDED' });
    await f.clear();
  }
});

test('publisher rejects junction targets and replaced or externally hard-linked immutable content', async t => {
  const f = await fixture(t); const outside = join(f.base, 'external'); await mkdir(outside); await writeFile(join(outside, 'sentinel'), 'keep');
  const linked = join(f.root, 'junction'); await symlink(outside, linked, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(writeImmutableStorageFile(f.root, join(linked, 'new'), Buffer.from('new')), { code: 'STORAGE_UNSAFE_PATH' });
  const bytes = Buffer.from('immutable'), value = await putStoredFile(f.root, 'a', bytes);
  await link(value.path, join(outside, 'alias'));
  await assert.rejects(putStoredFile(f.root, 'a', bytes), { code: 'STORAGE_CONTENT_CHANGED' });
  assert.equal(await readFile(join(outside, 'sentinel'), 'utf8'), 'keep');
  assert.deepEqual(await readdir(outside), ['alias', 'sentinel']);
  await rm(linked); await f.clear();
});

test('immutable publication checks written bytes before a mutable input buffer can change the content identity', async t => {
  const f = await fixture(t, 'accounts', {}), bytes = Buffer.from('original'), path = join(f.root, 'never-published');
  await assert.rejects(writeImmutableStorageFile(f.root, path, bytes, { admit: async () => {
    const reservation = await reserveStorageWrite(f.root, { bytes: bytes.length, files: 1 }); bytes.fill(1); return reservation;
  } }), { code: 'STORAGE_CONTENT_CHANGED' });
  const early = Buffer.from('before-first-await'), pending = putStoredFile(f.root, 'early', early);
  early.fill(2);
  await assert.rejects(pending, { code: 'STORAGE_CONTENT_CHANGED' });
  assert.equal(await lstat(path).catch(() => null), null); await f.clear();
  const ledger = await f.ledger();
  try { const rows = ledger.db.prepare('SELECT status,actual_bytes FROM operations').all(); assert.equal(rows.length, 2); assert.ok(rows.every(row => row.status === 'settled' && row.actual_bytes === 0)); }
  finally { ledger.close(); }
});

for(const layoutScope of ['accounts','local'])test(`actual ${layoutScope} upload HTTP returns account-scoped storage refusal and preserves persisted files`, { timeout: 60000 }, async t => {
  const f = await fixture(t,layoutScope);
  const values = { DATA_DIR: f.root, ZELOS_HOME: join(f.base, 'runtime'), DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true', PI_OFFLINE: '1',
    AGENT_MODEL: 'fixture', AGENT_API_KEY: 'fixture-key', AGENT_BASE_URL: 'http://127.0.0.1:9/v1', ZELOS_STORAGE_SCOPE: layoutScope };
  const saved = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]])); Object.assign(process.env, values);
  f.cleanups.push(() => { for (const [key, value] of Object.entries(saved)) if (value === undefined) delete process.env[key]; else process.env[key] = value; });
  await import('./helpers/no-container-bootstrap.mjs');
  const { createApp } = await import('../dist/app.js'); let app = await createApp(true, { headless: true }); f.cleanups.push(async () => { if (app) await app.close(); });
  await app.listen(0, '127.0.0.1'); const origin = await app.getUrl();
  const register = async email => { const response = await fetch(origin + '/api/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'Storage-test-2026', name: email }) }); assert.equal(response.status, 201, await response.clone().text()); return response.headers.get('set-cookie').split(';')[0]; };
  const a = await register('writes-a@test.example'), b = await register('writes-b@test.example');
  const upload = async (cookie, bytes) => { const body = new FormData(); body.append('file', new Blob([bytes]), 'fixture.bin'); return fetch(origin + '/api/files', { method: 'POST', headers: { cookie }, body }); };
  const bytes = Buffer.alloc(700000, 3), first = await upload(a, bytes); assert.equal(first.status, 201, await first.clone().text()); const stored = await first.json();
  const rejected = await upload(a, Buffer.alloc(500000, 4)); assert.equal(rejected.status, 507); const refusal = await rejected.json();
  assert.equal(refusal.code, 'STORAGE_BUDGET_EXCEEDED'); assert.ok(refusal.details.reasons.includes('account-bytes-budget')); assert.equal(refusal.retryable, true);
  assert.ok(!JSON.stringify(refusal).includes(f.root));
  const repeat = await upload(a, bytes); assert.equal(repeat.status, 201, await repeat.clone().text());
  const other = await upload(b, bytes); assert.equal(other.status, 201, await other.clone().text());
  const download = await fetch(origin + '/api/files/' + stored.id + '/download', { headers: { cookie: a } }); assert.equal(download.status, 200); assert.deepEqual(Buffer.from(await download.arrayBuffer()), bytes);
  assert.equal((await fetch(origin + '/api/files/' + stored.id + '/download', { headers: { cookie: b } })).status, 404);
  const { Database } = await import('../dist/database.js'), { ToolResults } = await import('../dist/tool-results.js'), { ProjectsService } = await import('../dist/projects.js');
  const db = app.get(Database), taskId = randomUUID();
  const account = (await db.one('SELECT owner_id FROM files WHERE id=$1', [stored.id])).owner_id;
  await db.query("INSERT INTO tasks(id,owner_id,title,prompt,status) VALUES($1,$2,'Stored assets','fixture','completed')", [taskId, account]);
  const {TasksService}=await import('../dist/tasks.js'),{FilesService}=await import('../dist/files.js');
  const tasks=app.get(TasksService),files=app.get(FilesService),referencing=await tasks.create(account,{prompt:'Keep upload',fileIds:[stored.id]},true);
  assert.equal(Number((await db.one('SELECT COUNT(*) AS n FROM task_file_references WHERE task_id=$1 AND file_id=$2',[referencing.id,stored.id])).n),1);
  await assert.rejects(files.remove(account,stored.id),error=>error.getStatus?.()===409);
  assert.equal(Number((await files.list(account)).find(file=>file.id===stored.id).task_reference_count),1);
  const output=await files.put(account,'result.txt',Buffer.from('result'),{taskId,kind:'artifact'});
  assert.equal(Number((await db.one('SELECT COUNT(*) AS n FROM task_file_references WHERE task_id=$1 AND file_id=$2',[taskId,output.id])).n),1);
  assert.equal((await fetch(origin+'/api/storage/status')).status,401);
  const wait={status:'waiting',source:'service-storage',retryAt:Date.now()+60000,reasons:['account-bytes-budget'],recovery:{conditions:[]}};
  await db.query("UPDATE tasks SET status='queued',agent_state=agent_state||$2::jsonb WHERE id=$1",[taskId,JSON.stringify({storageWait:wait})]);
  const accountStatus=await (await fetch(origin+'/api/storage/status',{headers:{cookie:a}})).json(),otherStatus=await (await fetch(origin+'/api/storage/status?ownerId='+account,{headers:{cookie:b}})).json();
  assert.equal(accountStatus.budget.bytes,1024*1024);assert.equal(accountStatus.taskReferences.links,2);assert.equal(otherStatus.taskReferences.links,0);assert.ok(!JSON.stringify(accountStatus).includes(f.root));assert.ok(!JSON.stringify(otherStatus).includes(account));
  assert.equal(accountStatus.pressure.length,1);assert.equal(accountStatus.pressure[0].mode,'snapshot-not-reservation');
  assert.equal(accountStatus.waitingTasks.total,1);assert.equal(accountStatus.waitingTasks.items[0].id,taskId);assert.equal(otherStatus.waitingTasks.total,0);
  await db.query("UPDATE tasks SET status='completed',agent_state=agent_state-'storageWait' WHERE id=$1",[taskId]);
  const tools = app.get(ToolResults), imageResult = data => ({ content: [{ type: 'image', mimeType: 'image/png', data: data.toString('base64') }] });
  await tools.save(taskId, 'run', 'small', 'fixture', imageResult(Buffer.from('small-image')), []);
  const unavailable = await tools.save(taskId, 'run', 'over-budget', 'fixture', { content: [
    { type: 'text', text: 'before quota refusal' }, ...imageResult(Buffer.alloc(500000, 6)).content,
    { type: 'text', text: 'after quota refusal' }], structuredContent: { result: 'text result retained', rows: [1, 2] } }, []);
  assert.equal(unavailable.images, 0); assert.deepEqual(unavailable.storageWarnings, ['STORAGE_BUDGET_EXCEEDED']);
  assert.equal(Number((await db.one('SELECT COUNT(*) AS n FROM tool_results WHERE task_id=$1', [taskId])).n), 2);
  const pageResponse = await fetch(origin + '/api' + unavailable.url, { headers: { cookie: a } }); assert.equal(pageResponse.status, 200);
  const page = await pageResponse.json(); assert.deepEqual(page.parts.map(part => part.type), ['text', 'text', 'text']);
  assert.equal(page.parts[0].text, 'before quota refusal'); assert.equal(page.parts[2].text, 'after quota refusal'); assert.match(page.parts[1].text, /STORAGE_BUDGET_EXCEEDED/);
  assert.ok(page.parts.every(part => !part.asset && !part.url));
  const raw = await db.one('SELECT raw,structured FROM tool_results WHERE task_id=$1 AND call_id=$2', [taskId, 'over-budget']);
  assert.ok(!raw.raw.includes(Buffer.alloc(24, 6).toString('base64'))); assert.deepEqual(JSON.parse(raw.structured), { result: 'text result retained', rows: [1, 2] });
  assert.equal(Number((await db.one('SELECT COUNT(*) AS n FROM tool_result_assets')).n), 1);
  const replay = await tools.save(taskId, 'run', 'over-budget', 'fixture', imageResult(Buffer.alloc(500000, 6)), []);
  assert.deepEqual(replay, unavailable);
  const asset = await db.one('SELECT object_hash,data FROM tool_result_assets LIMIT 1'); assert.match(asset.object_hash, /^[a-f0-9]{64}$/); assert.equal(asset.data, '');
  const projects = app.get(ProjectsService), project = await projects.create(account, { title: 'Storage migration', description: '' });
  await db.query('UPDATE projects SET notes=$2 WHERE id=$1', [project.id, JSON.stringify([{ text: 'retained project note' }])]);
  await projects.onApplicationBootstrap();
  const note = await db.one('SELECT path FROM files WHERE id=(SELECT legacy_document_id FROM projects WHERE id=$1)', [project.id]);
  assert.match(await readFile(note.path, 'utf8'), /retained project note/);
  await writeFile(join(f.root, 'settings.json'), JSON.stringify({ storage: { cleanup: { enabled: false }, budget: { limits: { accountMiB: 4, workspaceMiB: 1 } } } }));
  const importWorkspace = async (name, bytes) => { const body = new FormData(); body.append('name', name); body.append('paths', JSON.stringify(['sub/input.txt'])); body.append('file_0', new Blob([bytes]), 'input.txt');
    return fetch(origin + '/api/workspaces/import', { method: 'POST', headers: { cookie: a }, body }); };
  const imported = await importWorkspace('budgeted import', Buffer.alloc(100000, 5)); assert.equal(imported.status, 201, await imported.clone().text());
  const rejectedImport = await importWorkspace('oversized import', Buffer.alloc(1200000, 5)); assert.equal(rejectedImport.status, 507);
  assert.ok((await rejectedImport.json()).details.reasons.includes('workspace-bytes-budget'));
  assert.equal(Number((await db.one("SELECT COUNT(*) AS n FROM workspace_catalog WHERE name='oversized import'")).n), 0);
  await f.clear();
  // Logical backups carry durable content while runtime caches/host coordinator are rebuilt at the new location.
  await app.close(); app = null;
  const { createBackup, inspectBackup, restoreBackup } = await import('../dist/backup.js');
  const backup = await createBackup(f.root, '', 'Storage-backup-test-2026');
  const inspected = await inspectBackup(backup, 'Storage-backup-test-2026');
  assert.ok(inspected.rows.task_file_references.some(row=>row.file_id===stored.id));
  assert.ok(inspected.files.every(file => !file.name.startsWith('state/storage-control/')));
  assert.ok(inspected.files.every(file => !file.name.includes('.emergency-reserve')));
  const restored = join(f.base, 'restored'); process.env.DATA_DIR = restored;
  await restoreBackup(backup, 'Storage-backup-test-2026', restored, '');
  const owner = inspected.rows.files.find(file => file.id === stored.id).owner_id;
  assert.equal((await putStoredFile(restored, owner, bytes)).created, false);
  const fresh = await putStoredFile(restored, owner, Buffer.from('after restore'));
  assert.equal(await readFile(fresh.path, 'utf8'), 'after restore');
});
