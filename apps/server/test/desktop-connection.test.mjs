import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
const { cloudUrl, testConnection, createConnectionSettings, createConnectionRecovery } = createRequire(import.meta.url)('../../desktop/main/connection.cjs');

test('desktop service addresses reject credentials and model paths; health probes are bounded and credential-free', async t => {
  for (const value of ['', null, 'not a url', 'https://user:pass@example.com', 'https://example.com/v1', 'https://example.com?key=secret', 'https://example.com/#token', 'file:///tmp', 'http://example.com','http://192.168.example.com']) assert.throws(() => cloudUrl(value));
  assert.equal(cloudUrl(' https://zelos.example.com/ '), 'https://zelos.example.com'); assert.equal(cloudUrl('http://localhost:8080'), 'http://localhost:8080');
  for (const origin of ['http://192.168.1.5:8080','http://zelos:3100','http://172.20.0.3:3100']) assert.equal(cloudUrl(origin),origin);
  let mode = 'ok', requests = [];
  const server = createServer((req, res) => { requests.push({ path: req.url, cookie: req.headers.cookie, authorization: req.headers.authorization });
    if (mode === 'redirect') { res.writeHead(302, { location: '/private' }).end(); return; }
    if (mode === 'denied') { res.writeHead(403).end(); return; }
    res.end(mode === 'large' ? 'x'.repeat(20000) : JSON.stringify(mode === 'ok' ? { ok: true, service: 'Zelos', version: 'test' } : { ok: true, service: 'unrelated' }));
  }); await new Promise(r => server.listen(0, '127.0.0.1', r)); t.after(() => new Promise(r => { server.close(r); server.closeAllConnections(); }));
  const origin = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await testConnection(origin)).version, 'test');
  mode = 'wrong'; await assert.rejects(testConnection(origin), /服务标识/);
  mode = 'denied'; await assert.rejects(testConnection(origin), /403/);
  mode = 'redirect'; await assert.rejects(testConnection(origin), /重定向/);
  mode = 'large'; await assert.rejects(testConnection(origin), /超出限制/);
  await assert.rejects(testConnection(origin, async () => new Response('null')), /服务标识/);
  assert.ok(requests.every(req => req.path === '/api/health' && !req.cookie && !req.authorization));
});

test('connection errors identify transport failures and retry only recoverable responses', async () => {
  const origin = 'http://127.0.0.1:3100';
  for (const [code, message, retryable] of [
    ['ECONNREFUSED', /暂未响应/, true], ['ETIMEDOUT', /响应超时/, true],
    ['ENOTFOUND', /地址解析/, true], ['ERR_CERT_AUTHORITY_INVALID', /证书验证/, false],
  ]) {
    await assert.rejects(testConnection(origin, async () => { throw new Error('fetch failed', { cause: { code } }); }), error => message.test(error.message) && error.retryable === retryable);
  }
  for (const [status, retryable] of [[503, true], [429, true], [404, false], [302, false]])
    await assert.rejects(testConnection(origin, async () => new Response('', { status })), error => error.retryable === retryable);
});

test('late service readiness opens the workspace once; manual retries share an active attempt', async () => {
  let ready = false, opened = 0, probes = 0, resolveProbe;
  const scheduled = new Map(); let nextId = 0;
  const recovery = createConnectionRecovery({
    connect: async () => { probes++; if (!ready) throw Error('offline'); await new Promise(resolve => { resolveProbe = resolve; }); opened++; },
    failed: () => {}, now: () => 1000,
    schedule: (callback, delay) => { scheduled.set(++nextId, { callback, delay }); return nextId; },
    cancel: id => scheduled.delete(id),
  });
  assert.equal((await recovery.retry()).phase, 'waiting');
  assert.equal(recovery.status().nextRetryAt, 2000);
  ready = true;
  const first = recovery.retry(), second = recovery.retry();
  assert.equal(first, second);
  assert.equal(scheduled.size, 0, 'manual retry cancels the old scheduled attempt');
  await Promise.resolve(); resolveProbe();
  assert.equal((await first).phase, 'connected');
  assert.equal(opened, 1); assert.equal(probes, 2); assert.equal(recovery.status().error, '');
  recovery.stop(); await recovery.retry(); assert.equal(probes, 2);
});

test('automatic retries recover after successive failures and stop safely during an attempt', async () => {
  const callbacks = []; let attempts = 0, opened = 0;
  const recovery = createConnectionRecovery({ connect: async () => { if (++attempts < 3) throw Error('starting'); opened++; }, failed: () => {},
    schedule: (callback, delay) => { callbacks.push({ callback, delay }); return callbacks.length; }, cancel: () => {} });
  await recovery.retry(); assert.equal(callbacks[0].delay, 1000);
  callbacks[0].callback(); await recovery.retry(); assert.equal(callbacks[1].delay, 2000);
  callbacks[1].callback(); await recovery.retry();
  assert.equal(recovery.status().phase, 'connected'); assert.equal(opened, 1);
  let reject; const stale = createConnectionRecovery({ connect: () => new Promise((_, failure) => { reject = failure; }), failed: () => assert.fail('late failure after quit'), schedule: () => assert.fail('retry after quit') });
  const pending = stale.retry(); await Promise.resolve(); stale.stop(); reject(Error('late')); await pending;
});

test('configuration and certificate errors wait for an explicit retry', async () => {
  const recovery = createConnectionRecovery({ connect: async () => { throw Object.assign(Error('certificate'), { retryable: false }); }, failed: () => {}, schedule: () => assert.fail('automatic retry of configuration error') });
  assert.equal((await recovery.retry()).phase, 'blocked');
  assert.equal(recovery.status().nextRetryAt, null);
});

test('connection configuration requires native consent, preserves settings and only changes the next launch', async () => {
  const settings = { window: { width: 1234 }, serverUrl: 'https://old.example' }, writes = [], prompts = []; let allow = false, restarts = 0;
  const options = { settings, save: next => writes.push(structuredClone(next)), currentUrl: () => 'https://old.example', localMode: false, confirm: change => { prompts.push(change); return allow; }, restart: () => { restarts++; } };
  const connection = createConnectionSettings(options);
  assert.equal((await connection.save({ mode: 'cloud', url: 'https://new.example' })).cancelled, true); assert.equal(writes.length, 0);
  allow = true; const saved = await connection.save({ mode: 'cloud', url: 'https://new.example/' });
  assert.equal(saved.pendingRestart, true); assert.equal(saved.origin, 'https://old.example'); assert.equal(settings.serverUrl, 'https://new.example'); assert.equal(writes[0].window.width, 1234); assert.equal(restarts, 0);
  assert.equal(prompts.at(-1).target, 'https://new.example');
  await connection.save({ mode: 'cloud', url: 'https://old.example' }); assert.equal(connection.status().pendingRestart, false);
  await connection.save({ mode: 'embedded' }); assert.equal(settings.serverUrl, undefined); assert.equal(connection.status().configuredMode, 'embedded');
  allow = false; await connection.restart(); assert.equal(restarts, 0); allow = true; await connection.restart(); assert.equal(restarts, 1);
  const locked = createConnectionSettings({ ...options, environmentUrl: 'https://env.example' }); assert.equal(locked.status().environmentUrl, 'https://env.example');
  await assert.rejects(locked.save({ mode: 'embedded' }), /环境变量/);
  const failed = createConnectionSettings({ ...options, save: () => { throw Error('disk full'); } }); await assert.rejects(failed.save({ mode: 'cloud', url: 'https://next.example' }), /disk full/); assert.equal(settings.serverUrl, undefined);
});
