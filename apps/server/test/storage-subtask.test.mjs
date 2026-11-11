import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, readFile, rm, readdir, lstat } from 'node:fs/promises';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { prepareSubtaskWorkspace, subtaskDirectory } from '../dist/subtask-workspace.js';
import { writeImmutableStorageFile } from '../dist/storage-writes.mjs';
import { storageLocation, reserveStorageWrite } from '../dist/storage-governance.mjs';
import { openStorageLedger } from '../dist/storage-ledger.mjs';
import paths from '../storage-layout.cjs';
import lockfile from 'proper-lockfile';

const temporary = process.env.ZELOS_TEST_TEMP || fileURLToPath(new URL('../../../.Zelos-temp/storage-subtask/', import.meta.url));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
async function fixture(t, limits = { accountMiB: 8, workspaceMiB: 4, taskMiB: 1 }) {
  await mkdir(temporary, { recursive: true });
  const base = await mkdtemp(join(temporary, 'run-subtask-')), root = join(base, 'home');
  await mkdir(join(root, 'state'), { recursive: true });
  await writeFile(join(root, 'state', 'layout.json'), JSON.stringify({ version: 3, scope: 'accounts' }));
  await writeFile(join(root, 'settings.json'), JSON.stringify({ storage: { cleanup: { enabled: false }, budget: { limits } } }));
  const ownerId = randomUUID(), workspaceId = randomUUID(), parent = paths.workspace(root, ownerId, workspaceId);
  await mkdir(parent, { recursive: true });
  const saved = process.env.ZELOS_STORAGE_CONTROL_DIR, cleanups = []; delete process.env.ZELOS_STORAGE_CONTROL_DIR;
  t.after(async () => {
    for (const cleanup of cleanups.reverse()) await cleanup();
    if (saved === undefined) delete process.env.ZELOS_STORAGE_CONTROL_DIR; else process.env.ZELOS_STORAGE_CONTROL_DIR = saved;
    const part = relative(resolve(temporary), resolve(base)); assert.ok(part && !part.startsWith('..') && !isAbsolute(part));
    assert.ok(!(await lstat(base)).isSymbolicLink());
    await rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  const operations = async () => {
    const ledger = await openStorageLedger((await storageLocation(root)).directory);
    try { return ledger.db.prepare('SELECT status,actual_bytes,actual_files,outcome FROM operations').all(); }
    finally { ledger.close(); }
  };
  const budget = { dataDir: root, ownerId, workspaceId };
  const prepare = (id, files, options = {}) => prepareSubtaskWorkspace(parent, id, files, options.signal, options.retryOf,
    options.source, 2, undefined, undefined, undefined, budget);
  const clean = async () => assert.deepEqual((await readdir(parent, { recursive: true })).filter(name => /\.tmp$|\.write-lock$|\.inputs.prepare.lock$/.test(name)), []);
  return { root, base, parent, prepare, operations, clean, cleanups, ownerId, workspaceId };
}

test('concurrent preparation commits one immutable task snapshot and exact retained bytes; resume reuses it', async t => {
  const f = await fixture(t), id = randomUUID(), bytes = Buffer.alloc(270000, 21);
  await writeFile(join(f.parent, 'source.pdf'), bytes);
  const roots = await Promise.all(Array.from({ length: 4 }, () => f.prepare(id, ['source.pdf'])));
  assert.equal(new Set(roots).size, 1);
  const root = roots[0], raw = await readFile(join(root, 'subtask-inputs.json'));
  assert.deepEqual(JSON.parse(raw), { version: 1, taskId: id, files: [{ source: 'source.pdf', path: 'input/source.pdf', bytes: bytes.length, sha256: sha256(bytes) }] });
  assert.deepEqual(await readFile(join(root, 'input/source.pdf')), bytes);
  assert.deepEqual((await f.operations()).map(row => ({ ...row })), [{ status: 'settled', actual_bytes: bytes.length + raw.length, actual_files: 2, outcome: 'completed' }]);
  await writeFile(join(f.parent, 'source.pdf'), 'changed original');
  assert.equal(await f.prepare(id, ['source.pdf']), root);
  assert.equal((await f.operations()).length, 1); await f.clean();
});

test('retry copies the verified previous snapshot and rejects changed receipt identity or content', async t => {
  const f = await fixture(t), original = randomUUID(), retry = randomUUID();
  await writeFile(join(f.parent, 'input.pdf'), 'original pages');
  const first = await f.prepare(original, ['input.pdf']);
  await writeFile(join(f.parent, 'input.pdf'), 'later source revision');
  const next = await f.prepare(retry, ['input.pdf'], { retryOf: original });
  assert.equal(await readFile(join(next, 'input/input.pdf'), 'utf8'), 'original pages');
  assert.equal(JSON.parse(await readFile(join(next, 'subtask-inputs.json'), 'utf8')).retryOf, original);
  await writeFile(join(first, 'input/input.pdf'), 'tampered pages');
  await assert.rejects(f.prepare(original, ['input.pdf']), /快照缺失或已变更/);
  await assert.rejects(f.prepare(randomUUID(), ['input.pdf'], { retryOf: original }), /快照已变更/);
  const receipt = JSON.parse(await readFile(join(first, 'subtask-inputs.json'), 'utf8'));
  receipt.taskId = randomUUID(); await writeFile(join(first, 'subtask-inputs.json'), JSON.stringify(receipt));
  await assert.rejects(f.prepare(randomUUID(), ['input.pdf'], { retryOf: original }), /快照身份/);
  assert.equal(await readFile(join(next, 'input/input.pdf'), 'utf8'), 'original pages'); await f.clean();
});

test('task and workspace quotas reject input snapshots before the first copied byte', async t => {
  for (const [limits, reason, size] of [[{ workspaceMiB: 4, taskMiB: 1 }, 'task-bytes-budget', 1100000],
    [{ workspaceMiB: 1, taskMiB: 4 }, 'workspace-bytes-budget', 600000]]) {
    const f = await fixture(t, limits), id = randomUUID(); await writeFile(join(f.parent, 'source.pdf'), Buffer.alloc(size, 1));
    await assert.rejects(f.prepare(id, ['source.pdf']), error => error.code === 'STORAGE_BUDGET_EXCEEDED' && error.details.reasons.includes(reason));
    const child = join(f.parent, subtaskDirectory(id, { workspaceLayout: 2 }));
    assert.equal(await lstat(join(child, 'input/source.pdf')).catch(() => null), null);
    assert.equal(await lstat(join(child, 'subtask-inputs.json')).catch(() => null), null);
    assert.equal((await f.operations()).length, 0); await f.clean();
  }
});

test('a second-input identity failure removes this attempt files, settles zero and preserves originals', async t => {
  const f = await fixture(t), id = randomUUID();
  await writeFile(join(f.parent, 'first.txt'), 'first original'); await writeFile(join(f.parent, 'second.pdf'), 'second original');
  const source = { sourceId: randomUUID(), sha256: sha256('old original'), bytes: 12, references: [{ path: 'second.pdf' }] };
  await assert.rejects(f.prepare(id, ['first.txt', 'second.pdf'], { source }), /原图已变化/);
  const child = join(f.parent, subtaskDirectory(id, { workspaceLayout: 2 }));
  assert.equal(await lstat(join(child, 'input/first.txt')).catch(() => null), null);
  assert.equal(await lstat(join(child, 'subtask-inputs.json')).catch(() => null), null);
  assert.equal(await readFile(join(f.parent, 'first.txt'), 'utf8'), 'first original');
  assert.deepEqual((await f.operations()).map(row => ({ ...row })), [{ status: 'settled', actual_bytes: 0, actual_files: 0, outcome: 'failed' }]);
  await f.prepare(id, ['first.txt', 'second.pdf']); await f.clean();
});

test('conflicting partial snapshots stay intact and duplicate input paths fail before admission', async t => {
  const f = await fixture(t), id = randomUUID(); await writeFile(join(f.parent, 'file.txt'), 'new input');
  const target = join(f.parent, subtaskDirectory(id, { workspaceLayout: 2 }), 'input');
  await mkdir(target, { recursive: true }); await writeFile(join(target, 'file.txt'), 'old input');
  await assert.rejects(f.prepare(id, ['file.txt']), { code: 'STORAGE_CONTENT_CHANGED' });
  assert.equal(await readFile(join(target, 'file.txt'), 'utf8'), 'old input');
  await assert.rejects(f.prepare(randomUUID(), ['file.txt', 'file.txt']), /输入路径重复/);
  assert.equal((await f.operations()).length, 1); assert.equal((await f.operations())[0].actual_bytes, 0); await f.clean();
});

test('recovering a partial snapshot reserves only missing files and receipt, retaining verified existing bytes', async t => {
  const f = await fixture(t), id = randomUUID(), bytes = Buffer.alloc(700000, 9);
  await writeFile(join(f.parent, 'file.pdf'), bytes);
  const child = join(f.parent, subtaskDirectory(id, { workspaceLayout: 2 })), input = join(child, 'input/file.pdf');
  await mkdir(join(child, 'input'), { recursive: true }); await writeFile(input, bytes);
  const before = await lstat(input);
  assert.equal(await f.prepare(id, ['file.pdf']), child);
  assert.equal((await lstat(input)).mtimeMs, before.mtimeMs); assert.deepEqual(await readFile(input), bytes);
  const receipt = await readFile(join(child, 'subtask-inputs.json'));
  assert.deepEqual((await f.operations()).map(row => ({ ...row })), [{ status: 'settled', actual_bytes: receipt.length, actual_files: 1, outcome: 'completed' }]);
  await f.clean();
});

test('publication finalization failure retains reservation for the already published snapshot bytes', async t => {
  const f = await fixture(t), id = randomUUID(), bytes = Buffer.from('published before finalization failure');
  await writeFile(join(f.parent, 'file.txt'), bytes);
  const target = join(f.parent, subtaskDirectory(id, { workspaceLayout: 2 }), 'input/file.txt');
  const original = lockfile.lock;
  const mock = t.mock.method(lockfile, 'lock', async (path, options) => {
    const release = await original(path, options);
    return async () => { await release(); if (path === target + '.write-lock') throw Error('injected release failure after publication'); };
  });
  try { await assert.rejects(f.prepare(id, ['file.txt']), error => error.message.includes('injected release failure') && error.storageCleanupRequired === true); }
  finally { mock.mock.restore(); }
  assert.deepEqual(await readFile(target), bytes);
  const operations = await f.operations(); assert.equal(operations.length, 1); assert.equal(operations[0].status, 'held');
  await f.clean();
});

test('a settlement acknowledgement failure reports retained publication for caller reconciliation', async t => {
  const f = await fixture(t), bytes = Buffer.from('retained publication'), target = join(f.parent, 'retained');
  await assert.rejects(writeImmutableStorageFile(f.parent, target, bytes, { admit: async () => {
    const reservation = await reserveStorageWrite(f.root, { bytes: bytes.length, files: 1 });
    return { ...reservation, finish: async value => { await reservation.finish(value); throw Error('injected settlement acknowledgement failure'); } };
  } }), error => error.message.includes('settlement acknowledgement failure') && error.storageCleanupRequired === true);
  assert.deepEqual(await readFile(target), bytes);
  assert.equal((await f.operations())[0].actual_bytes, bytes.length); await f.clean();
});

test('desktop private destination and legacy call signatures keep snapshot and retry behavior', async t => {
  const f = await fixture(t), id = randomUUID(), second = randomUUID(); await writeFile(join(f.parent, 'file.txt'), 'desktop source');
  const privateRoot = join(f.base, 'desktop-private', id), retryRoot = join(f.base, 'desktop-private', second);
  assert.equal(await prepareSubtaskWorkspace(f.parent, id, ['file.txt'], undefined, undefined, undefined, 3, privateRoot, undefined, source => Promise.resolve(join(f.parent, source))), privateRoot);
  await writeFile(join(f.parent, 'file.txt'), 'changed');
  await prepareSubtaskWorkspace(f.parent, second, ['file.txt'], undefined, id, undefined, 3, retryRoot, privateRoot);
  assert.equal(await readFile(join(retryRoot, 'input/file.txt'), 'utf8'), 'desktop source');
  const legacy = await prepareSubtaskWorkspace(f.parent, randomUUID(), ['file.txt']);
  assert.equal(await readFile(join(legacy, 'input/file.txt'), 'utf8'), 'changed'); await f.clean();
});

test('stream publication checks length/hash and cancellation, closes files and settles failed writes', async t => {
  const f = await fixture(t, {}), bytes = Buffer.from('streamed payload');
  for (const kind of ['success', 'long', 'short', 'hash', 'cancel', 'invalid']) {
    const target = join(f.parent, kind), controller = new AbortController();
    const stream = async function* () {
      yield bytes.subarray(0, 5);
      if (kind === 'cancel') controller.abort();
      if (kind === 'short') return;
      if (kind === 'long') yield Buffer.alloc(bytes.length + 1);
      else if (kind === 'invalid') yield 'text is not binary';
      else yield bytes.subarray(5);
    };
    const publish = () => writeImmutableStorageFile(f.parent, target, stream, { sourceBytes: bytes.length,
      expectedHash: kind === 'hash' ? sha256('different') : sha256(bytes), signal: controller.signal,
      admit: () => reserveStorageWrite(f.root, { bytes: bytes.length, files: 1, signal: controller.signal }) });
    if (kind === 'success') {
      assert.equal((await publish()).created, true); assert.deepEqual(await readFile(target), bytes);
      assert.equal((await publish()).created, false);
    } else {
      await assert.rejects(publish(), error => kind === 'cancel' ? error.name === 'AbortError' :
        error.code === ({ long: 'STORAGE_WRITE_LIMIT', short: 'STORAGE_CONTENT_CHANGED', hash: 'STORAGE_CONTENT_CHANGED', invalid: 'STORAGE_WRITE_SIZE' })[kind]);
      assert.equal(await lstat(target).catch(() => null), null);
    }
  }
  await assert.rejects(writeImmutableStorageFile(f.parent, join(f.parent, 'unsized'), async function* () { yield bytes; }, { expectedHash: sha256(bytes) }), { code: 'STORAGE_WRITE_SIZE' });
  const rows = await f.operations(); assert.equal(rows.length, 6); assert.ok(rows.every(row => row.status === 'settled'));
  assert.equal(rows.reduce((sum, row) => sum + row.actual_bytes, 0), bytes.length);
  assert.equal(rows.filter(row => row.outcome === 'cancelled').length, 1); await f.clean();
});

test('production Agent.run admits an isolated subtask before model startup and surfaces task quota refusal', { timeout: 60000 }, async t => {
  const f = await fixture(t), values = { ZELOS_HOME: join(f.base, 'runtime'), DATA_DIR: f.root, DATABASE_URL: '', NODE_ENV: 'test',
    ALLOW_REGISTRATION: 'true', PI_OFFLINE: '1', AGENT_MODEL: 'fixture', AGENT_API_KEY: 'fixture', AGENT_BASE_URL: 'http://127.0.0.1:1/v1' };
  const saved = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]])); Object.assign(process.env, values);
  f.cleanups.push(() => { for (const [key, value] of Object.entries(saved)) if (value === undefined) delete process.env[key]; else process.env[key] = value; });
  await import('./helpers/no-container-bootstrap.mjs');
  const { createApp } = await import('../dist/app.js'), { Database } = await import('../dist/database.js');
  const { AgentService } = await import('../dist/agent.js'), { TasksService } = await import('../dist/tasks.js');
  const { ModelsService } = await import('../dist/models.js');
  const app = await createApp(true, { headless: true }); f.cleanups.push(() => app.close());
  const db = app.get(Database), agent = app.get(AgentService); clearInterval(app.get(TasksService).timer);
  await db.query('INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,$3,$4)', [f.ownerId, 'snapshot@test.example', 'Snapshot fixture', 'unused']);
  await db.query("INSERT INTO workspace_catalog(id,owner_id,name,execution_target) VALUES($1,$2,'Snapshot workspace','cloud')", [f.workspaceId, f.ownerId]);
  const parentId = randomUUID();
  await db.query("INSERT INTO tasks(id,owner_id,workspace_id,title,prompt,status) VALUES($1,$2,$3,'Parent','Originals','completed')", [parentId, f.ownerId, f.workspaceId]);
  let modelCalls = 0;
  // Model/network startup is the next boundary; everything through the input snapshot uses real host services and SQLite.
  app.get(ModelsService).require = async () => { modelCalls++; throw Error('fixture model boundary reached'); };
  const run = async name => {
    const id = randomUUID();
    await db.query("INSERT INTO tasks(id,owner_id,workspace_id,parent_task_id,subtask_spec,title,prompt,status) VALUES($1,$2,$3,$4,$5,'Child','Read input','completed')",
      [id, f.ownerId, f.workspaceId, parentId, JSON.stringify({ workspace: 'isolated', workspaceLayout: 2, inputFiles: [name] })]);
    return { id, promise: agent.run(await db.one('SELECT * FROM tasks WHERE id=$1', [id]), new AbortController().signal, async () => {}) };
  };
  await writeFile(join(f.parent, 'large.pdf'), Buffer.alloc(1100000));
  const refused = await run('large.pdf');
  await assert.rejects(refused.promise, error => error.code === 'STORAGE_BUDGET_EXCEEDED' && error.details.reasons.includes('task-bytes-budget'));
  assert.equal(modelCalls, 0);
  assert.equal(await lstat(join(f.parent, subtaskDirectory(refused.id, { workspaceLayout: 2 }), 'input/large.pdf')).catch(() => null), null);
  await writeFile(join(f.parent, 'small.pdf'), 'production snapshot');
  const accepted = await run('small.pdf'); await assert.rejects(accepted.promise, /fixture model boundary reached/);
  assert.equal(modelCalls, 1);
  const child = join(f.parent, subtaskDirectory(accepted.id, { workspaceLayout: 2 }));
  assert.equal(await readFile(join(child, 'input/small.pdf'), 'utf8'), 'production snapshot');
  assert.equal(JSON.parse(await readFile(join(child, 'subtask-inputs.json'), 'utf8')).taskId, accepted.id);
  assert.equal((await f.operations()).filter(row => row.status === 'settled').length, 1); await f.clean();
});
