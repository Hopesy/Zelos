import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { createBackend, backendEnvironment } from '../../desktop/main/backend.cjs';
import home from '../runtime-home.cjs';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'zelos-backend-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  return root;
}

test('embedded environment chooses one home and excludes inherited databases and migration targets', async t => {
  const root = await fixture(t);
  home.initializeHome({ env: { ZELOS_HOME: root } });
  const env = backendEnvironment({ home: root, webRoot: 'web', environment: {
    DATA_DIR: 'external-data', DATABASE_URL: 'postgres://production', ZELOS_MIGRATE_FROM: 'old-data',
    ZELOS_USER_DATA: 'old-profile', AGENT_API_KEY: 'inherited-secret', NODE_OPTIONS: '--bad-option', DOTENV_CONFIG_PATH: 'other-env',
  } });
  assert.equal(env.DATA_DIR, root); assert.equal(env.ZELOS_HOME, root);
  assert.equal(env.DATABASE_URL, ''); assert.equal(env.PORT, '0');
  for (const name of ['ZELOS_USER_DATA', 'ZELOS_MIGRATE_FROM', 'NODE_OPTIONS', 'DOTENV_CONFIG_PATH', 'AGENT_API_KEY']) assert.equal(env[name], undefined);
});

test('source backend uses a free port, survives restart and releases data on shutdown/disconnect', { timeout: 60000 }, async t => {
  const root = await fixture(t), blocker = createServer();
  await new Promise((accept, fail) => { blocker.once('error', fail); blocker.listen(0, '127.0.0.1', accept); });
  t.after(() => blocker.close());
  const options = { runtime: process.execPath, service: fileURLToPath(new URL('../', import.meta.url)), home: root, webRoot: fileURLToPath(new URL('../../web/dist', import.meta.url)),
    environment: { ...process.env, PORT: String(blocker.address().port), DATA_DIR: 'bad-inherited-path' } };
  const first = createBackend(options); t.after(() => first.stop());
  const origin = await first.ready;
  assert.notEqual(Number(new URL(origin).port), blocker.address().port);
  const health = await (await fetch(origin + '/api/health')).json(); assert.equal(health.ok, true);
  assert.equal((await fetch(origin + '/api/desktop/activity')).status, 401);
  assert.deepEqual(await first.exitActivity(), { active: 0, scheduled: 0 });
  const create = (path, body, cookie) => fetch(origin + '/api/' + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
  const account = await create('auth/register', { name: '退出验证', email: 'exit@fixture.test', password: 'desktop-exit-fixture' });
  assert.equal(account.status, 201);
  const cookie = account.headers.get('set-cookie').split(';')[0];
  const saved = await create('schedules', { name:'退出验证', prompt:'fixture', frequency:'单次', date:'2099-12-31', time:'12:00' }, cookie);
  assert.equal(saved.status, 201);
  assert.equal((await create('auth/logout', {}, cookie)).ok, true);
  assert.equal((await fetch(origin + '/api/desktop/activity', { headers: { cookie } })).status, 401);
  assert.deepEqual(await first.exitActivity(), { active: 0, scheduled: 1 });
  await Promise.all([first.stop(), first.stop()]);
  assert.equal(first.child.exitCode, 0);
  await assert.rejects(fetch(origin + '/api/health'));
  const next = createBackend(options); t.after(() => next.stop());
  assert.equal((await fetch(await next.ready + '/api/health')).status, 200);
  const exited = once(next.child, 'exit'); next.child.disconnect(); await exited;
  assert.equal(next.child.exitCode, 0);
});

test('startup timeout reclaims the child before rejecting, and failed imports report the real error', { timeout: 10000 }, async t => {
  const root = await fixture(t), service = join(root, 'service'); await mkdir(service);
  await writeFile(join(service, 'desktop-entry.mjs'), "process.on('message', () => {}); setInterval(() => {}, 1000);");
  const stalled = createBackend({ runtime: process.execPath, service, home: root, webRoot: root, startupTimeout: 100, shutdownTimeout: 100 });
  t.after(() => stalled.stop());
  await assert.rejects(stalled.ready, /超时/);
  assert.ok(stalled.child.exitCode !== null || stalled.child.signalCode !== null);
  await writeFile(join(service, 'desktop-entry.mjs'), "process.send({type:'startup-error', message:'fixture import failed'}); process.on('message', () => process.exit(1));");
  const failed = createBackend({ runtime: process.execPath, service, home: root, webRoot: root });
  t.after(() => failed.stop());
  await assert.rejects(failed.ready, /fixture import failed/);
  assert.equal(failed.child.exitCode, 1);
});
