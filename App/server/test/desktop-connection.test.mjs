import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
const { cloudUrl, testConnection, createConnectionSettings } = createRequire(import.meta.url)('../../desktop/main/connection.cjs');

test('desktop service addresses reject credentials and model paths; health probes are bounded and credential-free', async t => {
  for (const value of ['', null, 'not a url', 'https://user:pass@example.com', 'https://example.com/v1', 'https://example.com?key=secret', 'https://example.com/#token', 'file:///tmp', 'http://192.168.1.5:8080']) assert.throws(() => cloudUrl(value));
  assert.equal(cloudUrl(' https://zelos.example.com/ '), 'https://zelos.example.com'); assert.equal(cloudUrl('http://localhost:8080'), 'http://localhost:8080');
  let mode = 'ok', requests = [];
  const server = createServer((req, res) => { requests.push({ path: req.url, cookie: req.headers.cookie, authorization: req.headers.authorization });
    if (mode === 'redirect') { res.writeHead(302, { location: '/private' }).end(); return; }
    if (mode === 'denied') { res.writeHead(403).end(); return; }
    res.end(mode === 'large' ? 'x'.repeat(20000) : JSON.stringify(mode === 'ok' ? { ok: true, service: 'Zelos', version: 'test' } : { ok: true, service: 'unrelated' }));
  }); await new Promise(r => server.listen(0, '127.0.0.1', r)); t.after(() => new Promise(r => { server.close(r); server.closeAllConnections(); }));
  const origin = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await testConnection(origin)).version, 'test');
  mode = 'wrong'; await assert.rejects(testConnection(origin), /不是可用/);
  mode = 'denied'; await assert.rejects(testConnection(origin), /403/);
  mode = 'redirect'; await assert.rejects(testConnection(origin), /重定向/);
  mode = 'large'; await assert.rejects(testConnection(origin), /超出限制/);
  await assert.rejects(testConnection(origin, async () => new Response('null')), /不是可用/);
  assert.ok(requests.every(req => req.path === '/api/health' && !req.cookie && !req.authorization));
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
