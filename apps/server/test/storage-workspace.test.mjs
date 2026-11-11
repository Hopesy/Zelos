import 'reflect-metadata';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, readFile, rm, readdir, lstat } from 'node:fs/promises';
import { resolve, join, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { reserveWorkspaceWrite } from '../dist/storage-workspace.mjs';
import { storageLocation } from '../dist/storage-governance.mjs';
import { openStorageLedger } from '../dist/storage-ledger.mjs';
import { WorkspaceCatalog } from '../dist/workspace-catalog.js';
import paths from '../storage-layout.cjs';

const temporary = process.env.ZELOS_TEST_TEMP || fileURLToPath(new URL('../../../.Zelos-temp/storage-workspace/', import.meta.url));
async function fixture(t, limits = { accountMiB: 4, workspaceMiB: 1, taskMiB: 1 }) {
  await mkdir(temporary, { recursive: true }); const base = await mkdtemp(join(temporary, 'run-workspace-')), root = join(base, 'home');
  await mkdir(join(root, 'state'), { recursive: true }); await writeFile(join(root, 'state', 'layout.json'), JSON.stringify({ version: 3, scope: 'accounts' }));
  await writeFile(join(root, 'settings.json'), JSON.stringify({ storage: { cleanup: { enabled: false }, budget: { limits } } }));
  const owner = randomUUID(), workspace = randomUUID(), scope = { ownerId: owner, workspaceId: workspace };
  const old = process.env.ZELOS_STORAGE_CONTROL_DIR; delete process.env.ZELOS_STORAGE_CONTROL_DIR;
  const cleanup = [];
  t.after(async () => { for (const fn of cleanup.reverse()) await fn(); if (old === undefined) delete process.env.ZELOS_STORAGE_CONTROL_DIR; else process.env.ZELOS_STORAGE_CONTROL_DIR = old;
    const rel = relative(resolve(temporary), resolve(base)); assert.ok(rel && !rel.startsWith('..') && !isAbsolute(rel)); assert.ok(!(await lstat(base)).isSymbolicLink()); await rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  const ledger = async () => openStorageLedger((await storageLocation(root)).directory);
  return { root, base, scope, owner, workspace, workspaceRoot: paths.workspace(root, owner, workspace), cleanup, ledger };
}

test('workspace/task admission measures trusted directory scopes and accounts sibling task reservations together', async t => {
  const f = await fixture(t), taskA = randomUUID(), taskB = randomUUID();
  const a = await reserveWorkspaceWrite(f.root, { ...f.scope, taskId: taskA }, { taskRoot: join(f.workspaceRoot, 'tasks', taskA), bytes: 600000, files: 1 }); f.cleanup.push(() => a.finish({ actualBytes: 0, actualFiles: 0, outcome: 'cancelled' }));
  await assert.rejects(reserveWorkspaceWrite(f.root, { ...f.scope, taskId: taskB }, { taskRoot: join(f.workspaceRoot, 'tasks', taskB), bytes: 600000, files: 1 }), error => error.code === 'STORAGE_BUDGET_EXCEEDED' && error.details.reasons.includes('workspace-bytes-budget'));
  await assert.rejects(reserveWorkspaceWrite(f.root, { ...f.scope, taskId: taskB }, { taskRoot: join(f.base, 'outside'), bytes: 1 }), { code: 'STORAGE_INVALID_SCOPE' });
  assert.equal(await lstat(join(f.base, 'outside')).catch(() => null), null);
  const ledger = await f.ledger(); try { const root = ledger.db.prepare('SELECT * FROM roots').get(); const usage = ledger.usage(root, { ...f.scope, taskId: taskA });
    for (const name of ['account', 'workspace', 'task']) assert.equal(usage[name].reservedBytes, 600000);
  } finally { ledger.close(); }
});

test('task limit and account overrides inherit from the common storage policy', async t => {
  const f = await fixture(t, { workspaceMiB: 3, taskMiB: 1 });
  await assert.rejects(reserveWorkspaceWrite(f.root, { ...f.scope, taskId: randomUUID() }, { bytes: 1200000 }), error => error.code === 'STORAGE_BUDGET_EXCEEDED' && error.details.reasons.includes('task-bytes-budget'));
  await writeFile(join(f.root, 'settings.json'), JSON.stringify({ storage: { budget: { accounts: { [f.owner]: { workspaceMiB: 2, taskMiB: 3 } } } } }));
  const account = await reserveWorkspaceWrite(f.root, f.scope, { bytes: 0 });
  try { assert.equal(account.policy.limits.workspaceMiB, 2); assert.equal(account.policy.limitSources.workspaceMiB, 'account'); }
  finally { await account.finish({ actualBytes: 0, actualFiles: 0 }); }
  const another = await reserveWorkspaceWrite(f.root, { ownerId: 'another', workspaceId: randomUUID() }, { bytes: 0 });
  try { assert.equal(another.policy.limits.workspaceMiB, 512); }
  finally { await another.finish({ actualBytes: 0, actualFiles: 0 }); }
});

test('external workspace observation updates remaining allowance and stops growth beyond its reservation',async t=>{
  const f=await fixture(t), scope={...f.scope,taskId:randomUUID()};
  const reservation=await reserveWorkspaceWrite(f.root,scope,{bytes:600000,files:1,writer:'external'});
  f.cleanup.push(()=>reservation.finish({actualBytes:700000,actualFiles:1,outcome:'failed'}));
  await writeFile(join(f.workspaceRoot,'output'),Buffer.alloc(400000));
  assert.equal((await reservation.observe({actualBytes:400000,actualFiles:1})).remainingBytes,200000);
  const ledger=await f.ledger();try{assert.equal(ledger.owned(reservation.token).writer,'external');assert.equal(ledger.status(reservation.rootId).reservedBytes,200000);}finally{ledger.close();}
  await writeFile(join(f.workspaceRoot,'output'),Buffer.alloc(700000));
  await assert.rejects(reservation.observe({actualBytes:700000,actualFiles:1}),{code:'STORAGE_WRITE_LIMIT'});
  assert.equal(reservation.signal.aborted,true);
  assert.equal((await readFile(join(f.workspaceRoot,'output'))).length,700000);
});

test('real workspace import persists files and settles only after catalog commit; rejected or failed imports reclaim new roots', async t => {
  const f = await fixture(t); let failCommit = false, inserts = 0;
  // Only application SQL is a protocol fixture here; production file, budget and catalog orchestration run unchanged.
  const db = { transaction: async fn => fn({ query: async (sql, args) => {
    if (sql.startsWith('SELECT count')) return { rows: [{ n: 0 }] };
    if (sql.includes('INSERT INTO workspace_catalog')) { if (failCommit) throw Error('injected catalog failure'); inserts++; return { rows: [{ id: args[0], owner_id: args[1], name: args[2] }] }; }
    return { rows: [] };
  } }) };
  const catalog = new WorkspaceCatalog(db, { dataDir: f.root }, {});
  const result = await catalog.create(f.owner, 'small', [{ path: 'source.txt', bytes: Buffer.from('preserve imported file') }]);
  const imported = paths.workspace(f.root, f.owner, result.id); assert.equal(await readFile(join(imported, 'source.txt'), 'utf8'), 'preserve imported file');
  await assert.rejects(catalog.create(f.owner, 'too big', [{ path: 'large.bin', bytes: Buffer.alloc(1200000) }]), error => error.code === 'STORAGE_BUDGET_EXCEEDED' && error.details.reasons.includes('workspace-bytes-budget'));
  failCommit = true; await assert.rejects(catalog.create(f.owner, 'rollback', [{ path: 'temporary.txt', bytes: Buffer.from('must be cleaned') }]), /无法导入/);
  assert.equal(inserts, 1);
  const projects = join(f.root, 'accounts', f.owner, 'projects');
  assert.deepEqual(await readdir(projects), [result.id]);
  const ledger = await f.ledger(); try { const rows = ledger.db.prepare('SELECT status,actual_bytes,outcome FROM operations').all();
    assert.equal(rows.length, 2); assert.ok(rows.every(row => row.status === 'settled')); assert.equal(rows.filter(row => row.outcome === 'failed')[0].actual_bytes, 0);
  } finally { ledger.close(); }
});
