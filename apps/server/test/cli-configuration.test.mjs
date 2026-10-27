import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { loadSharedEnvironment, readDesktopConfiguration, importDesktopConfiguration } from '../dist/cli/configuration.js';
import sharedSession from '../../desktop/runtime/shared-session.cjs';

test('CLI and desktop use the same home, environment and account source', async t => {
  const home = await mkdtemp(join(tmpdir(), 'zelos-shared-config-'));
  const previous = { ...process.env }, ownerId = randomUUID(); let requests = 0;
  const server = createServer((req, res) => {
    requests++; assert.equal(req.headers.cookie, 'zelos_session=shared-login-test');
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ ownerId, model: { provider: 'openai-responses', baseUrl: 'https://example.invalid', model: 'current-model', apiKey: 'shared-key-test' }, subtaskModel: null }));
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const origin = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key];
    Object.assign(process.env, previous);
    server.closeAllConnections(); await new Promise(done => server.close(done));
    await rm(home, { recursive: true, force: true });
  });
  for (const key of Object.keys(process.env)) if (/^(AGENT_|ZELOS_|DOTENV_|DATA_DIR$)/.test(key)) delete process.env[key];
  process.env.ZELOS_HOME = home;
  await writeFile(join(home, '.env'), 'AGENT_MODEL=shared-env-model\nAGENT_API_KEY=shared-env-key\n');
  const runtime = loadSharedEnvironment();
  assert.equal(runtime.home, home); assert.equal(runtime.modelOverride, false);
  assert.equal(process.env.AGENT_MODEL, 'shared-env-model');
  assert.equal(await readDesktopConfiguration(runtime), undefined);
  const sessionFile = join(home, 'runtime', 'desktop-session.json');
  await t.test('desktop shares only its existing login, and CLI reads live settings', async () => {
    await sharedSession.publishDesktopSession(home, { cookies: { get: async query => {
      assert.equal(query.name, 'zelos_session'); return [{ value: 'shared-login-test', expirationDate: Date.now() / 1000 + 600 }];
    } } }, origin, ownerId);
    const stored = JSON.parse(await readFile(sessionFile, 'utf8'));
    assert.equal(stored.ownerId, ownerId); assert.equal(stored.model, undefined); assert.equal(stored.apiKey, undefined);
    const configuration = await importDesktopConfiguration({ ...runtime, settings: { desktop: { serverUrl: origin } } });
    assert.equal(configuration.model.model, 'current-model'); assert.equal(requests, 1);
  });
  await t.test('changed origin and expired login stop before credentials are sent', async () => {
    await assert.rejects(importDesktopConfiguration({ ...runtime, settings: { desktop: { serverUrl: 'https://different.invalid' } } }), /地址已变更/);
    const stored = JSON.parse(await readFile(sessionFile, 'utf8'));
    await writeFile(sessionFile, JSON.stringify({ ...stored, expiresAt: Date.now() - 1 }));
    await assert.rejects(importDesktopConfiguration(runtime), /登录已过期/); assert.equal(requests, 1);
    assert.equal((await readDesktopConfiguration(runtime)).model.model, 'current-model'); assert.equal(requests, 1);
  });
});
