import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readdir, stat, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

test('fresh desktop installs through Pi without a workspace; failed publication cleans only the new generation', { timeout: 60000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'zelos-desktop-plugins-'));
  Object.assign(process.env, { ZELOS_HOME: root, DATA_DIR: root, NODE_ENV: 'desktop', DATABASE_URL: '', ALLOW_REGISTRATION: 'true', PI_OFFLINE: '1' });
  const { createApp } = await import('../dist/app.js');
  const { Database } = await import('../dist/database.js');
  const { PluginPackages } = await import('../dist/plugin-packages.js');
  const { AccountPackageStore } = await import('../dist/plugin-account-store.js');
  t.mock.method(PluginPackages.prototype, 'cloud', () => { throw Error('Unexpected container installation'); });
  const app = await createApp(true);
  t.after(async () => { await app.close(); await rm(root, { recursive: true, force: true, maxRetries: 4 }); });
  const http = app.getHttpAdapter().getInstance(), db = app.get(Database);
  const registration = await http.inject({ method: 'POST', url: '/api/auth/register', payload: { name: 'Desktop', email: 'desktop@fixture.test', password: randomUUID() } });
  assert.equal(registration.statusCode, 201, registration.body);
  const cookie = registration.headers['set-cookie'].split(';')[0], owner = registration.json().id;
  await db.query('DELETE FROM workspace_catalog WHERE owner_id=$1', [owner]);
  const api = async (method, url, payload) => {
    const response = await http.inject({ method, url: '/api' + url, headers: { cookie }, payload });
    assert.ok(response.statusCode < 300, response.body); return response.json();
  };
  const change = async (input, status = 'completed') => {
    await api('POST', '/plugins', { ...input, idempotencyKey: randomUUID() });
    for (let i = 0; i < 1000; i++) {
      const value = await api('GET', '/plugins');
      if (value.operation.status !== 'running') { assert.equal(value.operation.status, status, value.operation.error); return value; }
      await delay(20);
    }
    throw Error('Plugin operation timed out');
  };
  const bundle = version => ({ entry: '.', files: Object.entries({
    'package.json': JSON.stringify({ name: 'desktop-lifecycle', version: version + '.0.0', pi: { skills: ['skills'] } }),
    'skills/example/SKILL.md': '---\nname: example\ndescription: lifecycle fixture\n---\nVersion ' + version,
  }).map(([path, content]) => ({ path, data: Buffer.from(content).toString('base64') })) });
  const input = { action: 'install', source: 'local:desktop-lifecycle', bundle: bundle(1) };
  const first = (await change(input)).packages[0];
  assert.equal((await db.one('SELECT environment FROM pi_package_deployments WHERE package_id=$1', [first.id])).environment, 'host');
  const base = join(root, 'plugins', 'packages'), generations = join(base, first.id);
  const remember = t.mock.method(AccountPackageStore.prototype, 'remember', async () => { throw Error('fixture publication failure'); });
  const failed = await change({ ...input, bundle: bundle(2) }, 'failed');
  remember.mock.restore();
  assert.match(failed.operation.error, /fixture publication failure/);
  assert.equal(failed.operation.cleanupError, undefined);
  assert.equal(failed.packages[0].revision, first.revision);
  assert.deepEqual(await readdir(generations), [first.revision]);
  const updated = (await change({ ...input, bundle: bundle(2) })).packages[0];
  assert.notEqual(updated.revision, first.revision);
  await change({ action: 'enable', id: first.id, enabled: false });
  assert.deepEqual(await app.get(PluginPackages).enabled({ owner_id: owner }), []);
  await change({ action: 'remove', id: first.id });
  assert.equal((await api('GET', '/plugins')).packages.length, 0);
  for (const path of [generations, join(base, '.revisions', first.id)]) assert.equal(await stat(path).then(() => true, () => false), false);
});

test('desktop cancellation cleanup removes exactly the failed package revision', async t => {
  const { LocalPlugins } = await import('../dist/executor/plugins.js');
  const root = await mkdtemp(join(tmpdir(), 'zelos-plugin-cleanup-')), owner = randomUUID(), id = randomUUID();
  const plugins = new LocalPlugins(root); t.after(async () => { await plugins.close(); await rm(root, { recursive: true, force: true }); });
  const base = join(root, 'plugins', 'accounts', createHash('sha256').update(owner).digest('hex').slice(0, 24));
  const revision = randomUUID(), prior = randomUUID();
  const path = rev => join(base, createHash('sha256').update(id + '\0' + rev).digest('hex').slice(0, 32));
  for (const rev of [prior, revision]) { await mkdir(path(rev), { recursive: true }); await writeFile(join(path(rev), 'zelos-install.json'), JSON.stringify({ packageId: id, revision: rev })); }
  await plugins.execute({ authorized: true, tool: 'plugin_remove', workspaceId: randomUUID(), args: { scope: 'account', ownerId: owner, id, revision } }, root, new AbortController().signal, () => {});
  assert.equal(await stat(path(revision)).then(() => true, () => false), false);
  assert.ok((await stat(path(prior))).isDirectory());
});
