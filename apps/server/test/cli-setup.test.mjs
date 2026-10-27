import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
const entry = process.env.ZELOS_TEST_CLI_ENTRY || fileURLToPath(new URL('../../../scripts/zelos.mjs', import.meta.url));
const node = process.env.ZELOS_TEST_CLI_NODE || process.execPath;

test('CLI first-run configuration and login share desktop settings and preserve the previous login on failure', { timeout: 30000 }, async t => {
  const home = await mkdtemp(join(tmpdir(), 'zelos-setup-')), id = randomUUID();
  let fail = false, register = false;
  const requests = [];
  const server = createServer(async (req, res) => {
    let body = ''; for await (const chunk of req) body += chunk;
    requests.push({ url: req.url, body: JSON.parse(body) });
    if (fail) { res.writeHead(401); res.end('fixture secret should remain hidden'); return; }
    register = req.url.endsWith('/register');
    res.writeHead(200, { 'content-type': 'application/json', 'set-cookie': 'zelos_session=login-fixture; HttpOnly; Path=/; Expires=Wed, 01 Jan 2031 00:00:00 GMT' });
    res.end(JSON.stringify({ id }));
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  t.after(async () => { server.closeAllConnections(); await new Promise(done => server.close(done)); await rm(home, { recursive: true, force: true }); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const run = (args, password = '') => new Promise((resolve, reject) => {
    const child = spawn(node, [entry, ...args], { cwd: home, env: { ...process.env, ZELOS_HOME: home }, windowsHide: true });
    let stdout = '', stderr = '';
    child.stdout.setEncoding('utf8').on('data', data => stdout += data); child.stderr.setEncoding('utf8').on('data', data => stderr += data);
    child.stdin.on('error', () => {}); child.stdin.end(password);
    child.on('error', reject); child.on('close', code => resolve({ code, stdout, stderr }));
  });
  await writeFile(join(home, 'settings.json'), JSON.stringify({ version: 1, server: { port: 9999 }, desktop: { theme: 'dark' } }));
  let result = await run(['configure', '--server', origin]); assert.equal(result.code, 0, result.stderr);
  const settings = JSON.parse(await readFile(join(home, 'settings.json'), 'utf8'));
  assert.equal(settings.desktop.theme, 'dark'); assert.equal(settings.server.port, 9999); assert.equal(settings.desktop.serverUrl, origin);
  result = await run(['configure', '--server', 'http://public.example.test']); assert.equal(result.code, 2);
  assert.equal(JSON.parse(await readFile(join(home, 'settings.json'), 'utf8')).desktop.serverUrl, origin);
  result = await run(['login', '--email', 'test@example.test', '--password-stdin', '--register', '--name', '测试'], '中文 password\n');
  assert.equal(result.code, 0, result.stderr); assert.equal(register, true);
  assert.equal(requests[0].body.password, '中文 password'); assert.equal(requests[0].body.name, '测试');
  assert.doesNotMatch(result.stdout + result.stderr, /login-fixture|password/);
  const login = await readFile(join(home, 'runtime/desktop-session.json'), 'utf8');
  assert.deepEqual(JSON.parse(login), { version: 1, origin, ownerId: id, token: 'login-fixture', expiresAt: Date.parse('2031-01-01T00:00:00Z') });
  fail = true;
  result = await run(['login', '--email', 'test@example.test', '--password-stdin'], 'different-password');
  assert.equal(result.code, 2); assert.doesNotMatch(result.stdout + result.stderr, /fixture secret|different-password/);
  assert.equal(await readFile(join(home, 'runtime/desktop-session.json'), 'utf8'), login);
  result = await run(['configure', '--show']); assert.equal(JSON.parse(result.stdout).sharedWithDesktop, true);
});
