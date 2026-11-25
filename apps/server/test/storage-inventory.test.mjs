import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, readFile, readdir, lstat, link, symlink, rm, access } from 'node:fs/promises';
import { resolve, join, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { inspectStorage, classifyStoragePath } from '../src/storage-inventory.mjs';

const repository = fileURLToPath(new URL('../../../', import.meta.url));
const temporary = process.env.ZELOS_TEST_TEMP ? join(process.env.ZELOS_TEST_TEMP, 'inventory') : join(repository, '.Zelos-temp', 'storage-inventory');
async function fixture(t, scope = 'local') {
  await mkdir(temporary, { recursive: true });
  const base = await mkdtemp(join(temporary, 'run-')), home = join(base, 'home');
  await mkdir(join(home, 'state'), { recursive: true });
  await writeFile(join(home, 'state/layout.json'), JSON.stringify({ version: 3, scope }));
  t.after(async () => {
    const path = resolve(base), rel = relative(resolve(temporary), path);
    assert.ok(rel && !rel.startsWith('..') && !isAbsolute(rel));
    await rm(path, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  return { base, home };
}
async function put(root, name, bytes) { const path = join(root, name); await mkdir(resolve(path, '..'), { recursive: true }); await writeFile(path, bytes); }
async function snapshot(root) {
  const values = [];
  async function visit(path) {
    const info = await lstat(path);
    if (info.isDirectory()) { values.push([relative(root, path), 'dir']); for (const name of (await readdir(path)).sort()) await visit(join(path, name)); }
    else if (!info.isSymbolicLink()) values.push([relative(root, path), info.size, info.mtimeMs, createHash('sha256').update(await readFile(path)).digest('hex')]);
  }
  await visit(root); return values;
}

test('inventory preserves bytes, classifies ownership and reports volume facts without writing', async t => {
  const { home } = await fixture(t, 'accounts');
  await put(home, 'accounts/owner-a/projects/project-a/workspace/input.pdf', '12345');
  await put(home, 'accounts/owner-a/projects/project-a/sessions/task-a/session.jsonl', 'abc');
  await put(home, 'accounts/owner-b/objects/xx/hash', '1234567');
  await put(home, 'cache/previews/a/image.png', '123456789');
  await put(home, 'models.json', '{"secret":"must-not-appear-in-inventory"}');
  const before = await snapshot(home), report = await inspectStorage(home);
  assert.equal(report.status, 'complete');
  assert.equal(report.bytes, before.reduce((sum, row) => sum + (typeof row[1] === 'number' ? row[1] : 0), 0));
  assert.equal(report.files, 6);
  assert.equal(report.groups.reduce((n, g) => n + g.bytes, 0), report.bytes);
  assert.equal(report.areas.reduce((n, g) => n + g.bytes, 0), report.bytes);
  assert.equal(report.areas.find(a => a.taskId === 'task-a').bytes, 3);
  const project = report.areas.find(a => a.category === 'project-files');
  assert.equal(project.ownerId, 'owner-a'); assert.equal(project.workspaceId, 'project-a');
  assert.equal(report.areas.find(a => a.category === 'preview-cache').bytes, 9);
  assert.ok(report.volume.availableBytes > 0 && report.volume.availableBytes <= report.volume.totalBytes);
  assert.equal(report.reclaimableBytes, null);
  assert.equal(report.references.status, 'not-inspected');
  assert.equal(report.measurement.deletionAuthority, false);
  assert.ok(!JSON.stringify(report).includes('must-not-appear-in-inventory'));
  assert.deepEqual(await snapshot(home), before);
});

test('hard links have separate logical sizes and one inode contribution', async t => {
  const { home } = await fixture(t);
  await put(home, 'cache/previews/a', '1234567890');
  await link(join(home, 'cache/previews/a'), join(home, 'cache/previews/b'));
  const report = await inspectStorage(home);
  assert.equal(report.hardlinkFiles, 2);
  assert.equal(report.bytes - report.uniqueFileBytes, 10);
  if (process.platform === 'win32') assert.equal(report.allocatedBytes, null);
  else assert.ok(report.allocatedBytes >= 0);
});

test('links, linked roots and linked ancestors do not enumerate external files', async t => {
  const { home, base } = await fixture(t), outside = join(base, 'outside');
  await put(outside, 'secret/sentinel.txt', 'external');
  const before = await snapshot(outside);
  await symlink(outside, join(home, 'escape'), process.platform === 'win32' ? 'junction' : 'dir');
  const report = await inspectStorage(home);
  assert.equal(report.status, 'partial'); assert.equal(report.links, 1); assert.equal(report.files, 1);
  assert.ok(report.skipped.some(item => item.reason === 'link'));
  for (const target of [join(home, 'escape'), join(home, 'escape/secret')]) {
    const linked = await inspectStorage(target);
    assert.equal(linked.files, 0); assert.equal(linked.skipped[0].reason, 'linked-root');
  }
  assert.deepEqual(await snapshot(outside), before);
});

test('entry, depth, area and cancellation limits expose partial coverage', async t => {
  const { home } = await fixture(t);
  for (let i = 0; i < 8; i++) await put(home, `folder${i}/nested/file`, 'x');
  const limited = await inspectStorage(home, { maxEntries: 3 });
  assert.equal(limited.status, 'partial'); assert.equal(limited.entries, 3); assert.equal(limited.stopReason, 'entry-limit');
  const shallow = await inspectStorage(home, { maxDepth: 1 });
  assert.equal(shallow.files, 0); assert.ok(shallow.skipped.every(item => item.reason === 'depth-limit'));
  const areas = await inspectStorage(home, { maxAreas: 1 });
  assert.equal(areas.status, 'partial'); assert.equal(areas.stopReason, 'area-limit');
  const cancelled = await inspectStorage(home, { signal: AbortSignal.abort() });
  assert.equal(cancelled.stopReason, 'cancelled'); assert.equal(cancelled.entries, 0);
  for (const options of [{ timeoutMs: 0 }, { maxDepth: -1 }, { maxEntries: Infinity }, { maxEntries: 2.5 }, { kind: 'unknown' }]) await assert.rejects(inspectStorage(home, options));
});

test('invalid layout is reported without hiding other inventory or echoing its content', async t => {
  const { home, base } = await fixture(t);
  await writeFile(join(home, 'state/layout.json'), '{"secret":"layout-secret",bad}');
  await put(home, 'logs/a.log', 'safe');
  const report = await inspectStorage(home);
  assert.equal(report.status, 'partial'); assert.equal(report.layout, null);
  assert.ok(report.errors.some(e => e.operation === 'layout'));
  assert.equal(report.files, 2); assert.ok(!JSON.stringify(report).includes('layout-secret'));
  const absent = join(base, 'absent'), missing = await inspectStorage(absent);
  assert.equal(missing.status, 'missing'); await assert.rejects(access(absent));
});

test('development directories remain review-only and executor paths expose task identity', async t => {
  const { home } = await fixture(t);
  await put(home, 'state/executors/device-a/projects/project-hash/tasks/child-a/result.json', '{}');
  const report = await inspectStorage(home);
  const task = report.areas.find(a => a.taskId === 'child-a');
  assert.equal(task.bytes, 2); assert.equal(task.deviceId, 'device-a'); assert.equal(task.workspaceId, 'project-hash');
  const development = await inspectStorage(home, { kind: 'development' });
  assert.ok(development.areas.every(a => a.retention === 'review-required'));
  assert.equal(development.layout, null);
  assert.equal(development.budget, null);
});

test('known layout areas distinguish durable state, deliverables and legacy browser downloads', () => {
  for (const [path, category] of [
    ['state/browsers/1/profile/file', 'browser-state'], ['state/connectors/a/file', 'connector-state'],
    ['state/checkpoints/task/file', 'checkpoints'], ['state/uploads/input', 'upload-staging'],
    ['projects/p/workspace/deliverables/t/manifest.json', 'deliverables'], ['local-previews/p/image', 'preview-cache'],
  ]) assert.equal(classifyStoragePath(path, { version: 3, scope: 'local' }).category, category);
  const legacy = classifyStoragePath('browser-downloads/owner-a/document.pdf', null);
  assert.equal(legacy.ownerId, 'owner-a'); assert.equal(legacy.category, 'download-cache');
});

test('inspection resolves budget settings without including private settings', async t => {
  const { home } = await fixture(t);
  await put(home, 'settings.json', JSON.stringify({ privateKey: 'settings-secret', storage: { budget: { limits: { instanceMiB: 80 } } } }));
  const before = await snapshot(home), report = await inspectStorage(home);
  assert.equal(report.status, 'complete'); assert.equal(report.budget.policy.limits.instanceMiB, 80);
  assert.equal(report.budget.admission, 'awaiting-reservation-ledger');
  assert.equal(report.budget.availableToReserveBytes, null);
  assert.ok(!JSON.stringify(report).includes('settings-secret'));
  assert.deepEqual(await snapshot(home), before);
  await put(home, 'settings.json', JSON.stringify({ privateKey: 'settings-secret', storage: { budget: { version: 123 } } }));
  const invalid = await inspectStorage(home);
  assert.equal(invalid.status, 'partial'); assert.equal(invalid.files, 2);
  assert.equal(invalid.budget.state, 'unknown'); assert.equal(invalid.budget.error, 'INVALID_BUDGET_SETTINGS');
  assert.ok(!JSON.stringify(invalid).includes('settings-secret'));
});

test('bounded descriptors reject oversized files and linked parents while preserving inventory', async t => {
  const { home, base } = await fixture(t);
  await put(home, 'settings.json', ' '.repeat(1024 * 1024 + 1));
  const oversized = await inspectStorage(home);
  assert.equal(oversized.files, 2); assert.equal(oversized.budget.state, 'unknown');
  assert.ok(oversized.errors.some(e => e.path === 'settings.json' && e.code === 'INVALID_DESCRIPTOR_FILE'));
  const outside = join(base, 'outside');
  await put(outside, 'layout.json', JSON.stringify({ version: 3, scope: 'accounts', secret: 'external-secret' }));
  const before = await snapshot(outside);
  const state = resolve(home, 'state');
  assert.equal(relative(home, state), 'state');
  await rm(state, { recursive: true });
  await symlink(outside, state, process.platform === 'win32' ? 'junction' : 'dir');
  const linked = await inspectStorage(home);
  assert.equal(linked.layout, null); assert.equal(linked.files, 1);
  assert.ok(linked.errors.some(e => e.code === 'LINKED_DESCRIPTOR'));
  assert.ok(!JSON.stringify(linked).includes('external-secret'));
  assert.deepEqual(await snapshot(outside), before);
});

test('real CLI inspects an explicit home without initializing the default home or requesting cloud credentials', async t => {
  const { home, base } = await fixture(t, 'accounts'), unusedHome = join(base, 'default-must-stay-absent');
  const entry = join(repository, 'apps/server/cli-entry.mjs');
  const env = { ...process.env, ZELOS_HOME: unusedHome, DATABASE_URL: '', DATA_DIR: '' };
  const run = args => spawnSync(process.execPath, [entry, 'storage', ...args], { env, encoding: 'utf8', timeout: 15000, maxBuffer: 1024 * 1024 });
  const before = await snapshot(home);
  const child = run(['inspect', '--home', home, '--cloud', '--max-entries', '100']);
  assert.equal(child.status, 0, child.stderr); assert.equal(JSON.parse(child.stdout).status, 'complete');
  await assert.rejects(access(unusedHome)); assert.deepEqual(await snapshot(home), before);
  const absent = join(base, 'other-absent'), missing = run(['inspect', '--home', absent]);
  assert.equal(missing.status, 2, missing.stderr); assert.equal(JSON.parse(missing.stdout).status, 'missing');
  await assert.rejects(access(absent)); await assert.rejects(access(unusedHome));
  const invalid = run(['inspect', '--home', home, '--max-entries', 'bad']);
  assert.equal(invalid.status, 2); await assert.rejects(access(unusedHome));
});

test('real migration dry-runs retain planned status alongside inventory status without creating default state', async t => {
  const { base } = await fixture(t), legacy = join(base, 'legacy'), unusedHome = join(base, 'default-must-stay-absent');
  await put(legacy, 'logs/sample.log', 'small legacy fixture');
  const before = await snapshot(legacy);
  for (const cloud of [false, true]) {
    const child = spawnSync(process.execPath, [join(repository, 'apps/server/cli-entry.mjs'), 'storage', 'migrate', '--dry-run', '--home', legacy, ...(cloud ? ['--cloud'] : [])], {
      env: { ...process.env, ZELOS_HOME: unusedHome, DATABASE_URL: cloud ? 'postgresql://127.0.0.1:1/unused' : '' },
      encoding: 'utf8', timeout: 15000, maxBuffer: 1024 * 1024,
    });
    assert.equal(child.status, 0, child.stderr);
    const report = JSON.parse(child.stdout);
    assert.equal(report.status, 'planned'); assert.equal(report.inspectionStatus, 'complete');
    assert.equal(report.bytes, 20); assert.deepEqual(await snapshot(legacy), before);
    await assert.rejects(access(unusedHome));
  }
});

test('POSIX Unix domain sockets mark operator inspection partial while keeping quota entry scans complete', { skip: process.platform === 'win32' }, async t => {
  const { createServer } = await import('node:net');
  const { home } = await fixture(t), sock = join(home, 'state/database.sock');
  const server = createServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(sock, resolve); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const operator = await inspectStorage(home);
  assert.equal(operator.status, 'partial');
  assert.equal(operator.specialFiles, 1);
  assert.ok(operator.skipped.some(item => item.reason === 'special-file'));
  const quota = await inspectStorage(home, { kind: 'development', countLinks: true, collectMetadata: true });
  assert.equal(quota.status, 'complete');
  assert.equal(quota.specialFiles, 1);
  assert.equal(quota.skipped.length, 0);
});
