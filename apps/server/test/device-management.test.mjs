import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
const { createExecution } = createRequire(import.meta.url)('../../desktop/runtime/execution.cjs');

test('device management isolates owners, retains names and reconciles actual desktop grants and reconnects', { timeout: 60000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'zelos-device-management-')), root = join(dir, 'authorized'), resources = join(dir, 'resources'), profile = join(dir, 'desktop');
  await Promise.all([mkdir(root), mkdir(join(resources, 'runtime'), { recursive: true }), mkdir(profile)]); await copyFile(process.execPath, join(resources, 'runtime/node.exe'));
  Object.assign(process.env, { DATA_DIR: join(dir, 'cloud'), DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true', AGENT_API_KEY: '', AGENT_MODEL: '' });
  const { createApp } = await import('../dist/app.js'), { Database } = await import('../dist/database.js'), { DeviceExecution } = await import('../dist/device-execution.js');
  const app = await createApp(true); await app.listen(0, '127.0.0.1'); const server = app.getHttpAdapter().getInstance(), db = app.get(Database), devices = app.get(DeviceExecution), origin = `http://127.0.0.1:${server.server.address().port}`;
  let cookie = '', holdAuth, releaseAuth, authHeld = false, execution, confirmations = 0, afterApproval;
  const api = async (method, path, payload, auth = cookie) => { const response = await server.inject({ method, url: '/api' + path, payload, headers: auth ? { cookie: auth } : {} }); return { status: response.statusCode, data: response.json(), cookie: response.headers['set-cookie']?.split(';')[0] }; };
  const wait = async predicate => { for (let n = 0; n < 300; n++) { const value = await predicate(); if (value) return value; await delay(25); } throw Error('State did not settle'); };
  try {
    const owner = await api('POST', '/auth/register', { email: 'device-owner@example.test', name: 'Owner', password: randomUUID() }); cookie = owner.cookie;
    const other = await api('POST', '/auth/register', { email: 'device-other@example.test', name: 'Other', password: randomUUID() }, '');
    execution = createExecution({ dataRoot: profile, resources, origin: () => origin, log: () => {}, win: () => ({ isDestroyed: () => false, webContents: { session: { fetch: async (url, options) => { if (url.endsWith('/auth/me') && holdAuth) { authHeld = true; await holdAuth; } return fetch(url, { ...options, headers: { ...options.headers, cookie } }); } } } }),
      dialog: { showOpenDialog: async () => { confirmations++; afterApproval?.(); return { canceled: false, filePaths: [root] }; } },
    });
    await t.test('sign-in alone does not register a machine; explicit connection creates an empty grant set', async () => {
      assert.equal((await execution.connect()).phase, 'unconfigured'); assert.deepEqual((await api('GET', '/devices')).data, []);
      await execution.reconnect(); assert.equal(execution.status().online, true); assert.deepEqual(execution.status().workspaceIds, []);
      assert.equal((await api('GET', '/devices', undefined, other.cookie)).data.length, 0);
    });
    const deviceId = execution.status().deviceId;
    let workspace;
    await t.test('native directory selection authorizes only the selected folder; names survive credential refresh', async () => {
      workspace = await execution.chooseWorkspace(); assert.equal(confirmations, 1);
      const list = (await api('GET', '/devices')).data; assert.equal(list[0].workspaces[0].id, workspace.id); assert.equal(list[0].online, true); assert.equal(list[0].workspaces[0].active_tasks, 0);
      assert.ok(!JSON.stringify(list).includes(root) && !JSON.stringify(list).includes('token_hash'));
      assert.equal((await api('PATCH', `/devices/${deviceId}`, { name: '办公室主机' }, other.cookie)).status, 404);
      for (const name of ['', ' '.repeat(3), 'x'.repeat(81)]) assert.equal((await api('PATCH', `/devices/${deviceId}`, { name })).status, 400);
      assert.equal((await api('PATCH', `/devices/${deviceId}`, { name: '办公室主机' })).status, 200);
      await execution.stop(); await execution.connect(); assert.equal((await api('GET', '/devices')).data[0].name, '办公室主机'); assert.deepEqual(execution.status().workspaceIds, [workspace.id]);
      await execution.connect(); assert.equal(execution.status().phase, 'online');
      const lastSeen = (await devices.list(owner.data.id))[0].last_seen; devices.sockets.get(deviceId).ping();
      await wait(async () => new Date((await devices.list(owner.data.id))[0].last_seen).getTime() > new Date(lastSeen).getTime());
    });
    await t.test('remote directory revocation reaches the worker and private desktop config; restart cannot restore it', async () => {
      assert.equal((await api('POST', `/devices/${deviceId}/workspaces/${workspace.id}/revoke`, {}, other.cookie)).status, 404);
      assert.equal((await api('POST', `/devices/${deviceId}/workspaces/${workspace.id}/revoke`)).status, 201);
      await wait(() => execution.status().workspaceIds.length === 0);
      await wait(async () => !Object.values(JSON.parse(await readFile(join(profile, 'executor.json'), 'utf8'))).some(account => account.grants.length));
      await execution.stop(); await execution.connect(); assert.deepEqual(execution.status().workspaceIds, []);
      assert.equal((await api('GET', '/workspaces')).data.find(space => space.id === workspace.id).device_id, null);
    });
    await t.test('device revoke disconnects tools, clears directory bindings and requires fresh native authorization', async () => {
      const next = await execution.chooseWorkspace(); assert.equal(confirmations, 2);
      await db.query("INSERT INTO tasks(id,owner_id,workspace_id,title,prompt,status) VALUES($1,$2,$3,'Queued','test','queued')", [randomUUID(), owner.data.id, next.id]);
      assert.equal((await api('GET', '/devices')).data[0].workspaces[0].active_tasks, 1);
      assert.equal((await api('DELETE', `/devices/${deviceId}`, undefined, other.cookie)).status, 404);
      assert.equal((await api('DELETE', `/devices/${deviceId}`)).status, 200);
      await wait(() => execution.status().phase === 'revoked'); assert.equal(execution.status().online, false);
      assert.equal((await api('GET', '/workspaces')).data.find(space => space.id === next.id).device_id, null);
      await delay(1600); await execution.reconnect(); assert.notEqual(execution.status().deviceId, deviceId); assert.deepEqual(execution.status().workspaceIds, []); assert.equal(confirmations, 2);
      const list = (await api('GET', '/devices')).data; assert.ok(list.find(device => device.id === deviceId).revoked); assert.equal(list.find(device => device.id === deviceId).online, false);
    });
    await t.test('disconnect during worker replacement cancels the pending reconnect', async () => {
      authHeld = false; holdAuth = new Promise(resolve => { releaseAuth = resolve; });
      const pending = execution.reconnect(); const rejected = assert.rejects(pending, /取消/);
      await wait(() => authHeld);
      await execution.stop(); releaseAuth(); holdAuth = undefined; await rejected;
      assert.equal(execution.status().phase, 'disconnected'); assert.equal(execution.status().deviceId, undefined);
    });
    await t.test('disconnect invalidates an in-flight connection before it can launch another worker', async () => {
      await execution.stop(); holdAuth = new Promise(resolve => { releaseAuth = resolve; });
      const pending = execution.connect(); const rejected = assert.rejects(pending, /取消/);
      await delay(20); await execution.stop(); releaseAuth(); holdAuth = undefined; await rejected;
      assert.equal(execution.status().phase, 'disconnected'); assert.equal(execution.status().online, false);
    });
    await t.test('account switch while the native folder dialog is open never grants the directory to the new account', async () => {
      afterApproval = () => { cookie = other.cookie; };
      try {
        await assert.rejects(execution.chooseWorkspace(), /账号或连接已变化/);
        assert.deepEqual((await api('GET', '/devices')).data, []);
        assert.equal(execution.status().deviceId, undefined);
      } finally { afterApproval = undefined; cookie = owner.cookie; }
    });
  } finally { releaseAuth?.(); await execution?.stop(); await app.close(); await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});
