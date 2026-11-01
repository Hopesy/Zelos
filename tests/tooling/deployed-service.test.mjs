import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { checkDeployedService } from '../../scripts/check-deployed-service.mjs';

async function fixture(t, overrides = {}) {
  const server = createServer((request, response) => {
    const routes = {
      '/api/health': { ok: true, service: 'Zelos', version: '0.1.0', imageProfile: 'core' },
      '/': '<title>Zelos</title><script type="module" src="/assets/app.js"></script>',
      '/assets/app.js': 'console.log("Zelos application loaded");',
      '/api/auth/status': { setupRequired: false, registrationAllowed: false },
      '/.well-known/agent-card.json': { name: 'Zelos', supportedInterfaces: [{ protocolBinding: 'JSONRPC', protocolVersion: '1.0', url: 'http://localhost/api/a2a' }], skills: [{ id: 'task' }] },
      ...overrides,
    };
    if (request.url === '/api/a2a') { response.writeHead(401); response.end('{}'); return; }
    const value = routes[request.url];
    if (value === undefined) { response.writeHead(404); response.end(); return; }
    response.end(typeof value === 'string' ? value : JSON.stringify(value));
  });
  await new Promise(accept => server.listen(0, '127.0.0.1', accept));
  t.after(() => { server.closeAllConnections(); return new Promise(accept => server.close(accept)); });
  return `http://127.0.0.1:${server.address().port}`;
}

test('HTTP check validates service/database response, static asset and A2A route', async t => {
  const result = await checkDeployedService({ url: await fixture(t) });
  assert.equal(result.ok, true);
  assert.equal(result.scope, 'http-service');
  assert.equal(result.checks.length, 4);
  assert.equal(result.checks[0].detail.imageProfile, 'core');
});

test('HTTP 200 with unhealthy API, absent asset or incomplete Agent Card fails independently', async t => {
  const result = await checkDeployedService({ url: await fixture(t, {
    '/api/health': { ok: false, service: 'Zelos' },
    '/assets/app.js': undefined,
    '/.well-known/agent-card.json': { name: 'Zelos' },
  }) });
  assert.equal(result.ok, false);
  assert.deepEqual(result.checks.map(check => check.ok), [false, false, true, false]);
});

test('unreachable service returns a failed report rather than a false positive', async () => {
  const result = await checkDeployedService({ url: 'http://127.0.0.1:0', timeout: 100 });
  assert.equal(result.ok, false);
  assert.ok(result.checks.every(check => !check.ok));
});
