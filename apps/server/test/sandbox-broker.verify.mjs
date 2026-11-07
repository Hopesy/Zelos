import test from 'node:test';
import assert from 'node:assert/strict';
import { fork, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve, isAbsolute } from 'node:path';
import { randomUUID, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer, request } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { SandboxService } from '../dist/sandbox.js';
import { SandboxBrokerClient } from '../dist/sandbox-broker-client.mjs';
import { WorkspacesService } from '../dist/workspaces.js';
import { OfficeService } from '../dist/office.js';
const exec = promisify(execFile);

test('independent broker: real Docker execution with no Docker access in the client', { timeout: 180000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-broker-check-'));
  const socket = process.platform === 'win32' ? `\\\\.\\pipe\\zelos-broker-${randomUUID()}` : join(directory, 'broker.sock');
  const token = randomBytes(32).toString('hex'), previous = { ...process.env };
  const docker = args => exec('docker', args, { env: previous, windowsHide: true, timeout: 15000 });
  const child = fork(new URL('./helpers/sandbox-broker-fixture.mjs', import.meta.url), [], {
    env: { ...process.env, ZELOS_SANDBOX_BROKER_SOCKET: socket, ZELOS_SANDBOX_BROKER_TOKEN: token }, silent: true,
  });
  let errors = ''; child.stderr.on('data', bytes => { errors += bytes.toString(); }); child.stdout.resume();
  let sandbox;
  try {
    const ready = await new Promise((done, reject) => {
      const timer = setTimeout(() => reject(Error('Broker startup timed out: ' + errors)), 20000);
      child.once('message', value => { clearTimeout(timer); done(value); });
      child.once('exit', code => { clearTimeout(timer); reject(Error(`Broker exited ${code}: ${errors}`)); });
    });
    const list = async () => (await docker(['ps', '-aq', '--filter', `label=zelos.broker=${ready.namespace}`])).stdout.trim();
    process.env.ZELOS_SANDBOX_BROKER_SOCKET = socket; process.env.ZELOS_SANDBOX_BROKER_TOKEN = token;
    // The application process cannot use Docker. Only the independent service
    // received the original environment and socket permissions.
    process.env.DOCKER_HOST = process.platform === 'win32' ? 'npipe:////./pipe/zelos-docker-unavailable' : 'unix:///not-present/zelos-docker.sock';
    sandbox = new SandboxService(); await sandbox.onApplicationBootstrap();
    await t.test('authenticated status and no Docker API endpoint', async () => {
      assert.equal((await sandbox.status()).available, true);
      await assert.rejects(new SandboxBrokerClient(socket, 'wrong-token-12345678901234567890123456789').status(), /拒绝/);
      const code = await new Promise((done, reject) => {
        const req = request({ socketPath: socket, path: '/containers/json', headers: { authorization: `Bearer ${token}` } }, res => { res.resume(); res.on('end', () => done(res.statusCode)); }); req.on('error', reject); req.end();
      });
      assert.equal(code, 404);
    });
    await t.test('Node, Unicode inputs, live output and artifact bytes are preserved', async () => {
      const content = '图纸识别：端子排 42\n'.repeat(4000), progress = [];
      const result = await sandbox.run({ kind: 'code', language: 'javascript',
        files: [{ name: 'input/图纸.txt', data: Buffer.from(content).toString('base64') }],
        code: "const fs=require('fs'),assert=require('assert/strict');assert.equal(process.getuid(),1000);assert.equal(fs.existsSync('/var/run/docker.sock'),false);assert.deepEqual(fs.readdirSync('/app/data'),[]);assert.equal(process.env.DATABASE_URL,undefined);assert.equal(process.env.AGENT_API_KEY,undefined);console.log('checkpoint');setTimeout(()=>{fs.copyFileSync('/work/input/图纸.txt','/work/成果.txt');console.log('done');},500)" }, undefined, p => progress.push(p));
      assert.equal(result.result.exitCode, 0);
      assert.ok(progress.some(p => p.stdout.includes('checkpoint') && !p.stdout.includes('done')));
      assert.equal(Buffer.from(result.files.find(f => f.name === '成果.txt').data, 'base64').toString(), content);
      assert.equal(await list(), '');
    });
    await t.test('unsafe execution options fail instead of using the legacy Docker path', async () => {
      await assert.rejects(sandbox.run({ kind: 'code', code: 'print(1)', persistent: true }), /不支持/);
      assert.equal(await list(), '');
    });
    await t.test('Caller-provided Office runtime retains the file exchange format', {skip:process.env.ZELOS_TEST_TOOL_RUNTIME!=='1'}, async () => {
      const bytes = await new OfficeService().generate('docx', { path: 'document.docx', title: 'Broker conversion', sections: [{ paragraphs: ['Transient isolation conversion test'] }] });
      const output = await sandbox.run({ kind: 'convert', path: 'input/document.docx', format: 'pdf', files: [{ name: 'input/document.docx', data: bytes.toString('base64') }] });
      assert.equal(output.result.exitCode, 0);
      assert.equal(Buffer.from(output.files.find(f => f.name.endsWith('.pdf')).data, 'base64').subarray(0, 5).toString(), '%PDF-');
    });
    await t.test('Caller-provided browser runtime uses application authorization', {skip:process.env.ZELOS_TEST_TOOL_RUNTIME!=='1'}, async () => {
      process.env.NODE_ENV = 'test'; process.env.ZELOS_TEST_ALLOW_LOOPBACK = 'true';
      const page = createServer((_req, res) => { res.setHeader('content-type', 'text/html'); res.end('<title>Broker browser</title><h1>Drawing review</h1>'); });
      await new Promise(done => page.listen(0, '127.0.0.1', done));
      try {
        const output = await sandbox.run({ kind: 'browser', url: `http://127.0.0.1:${page.address().port}` });
        assert.equal(output.result.title, 'Broker browser');
        assert.equal(Buffer.from(output.files[0].data, 'base64').subarray(1, 4).toString(), 'PNG');
      } finally { await new Promise(done => page.close(done)); delete process.env.ZELOS_TEST_ALLOW_LOOPBACK; }
    });
    await t.test('cancellation waits for actual removal and releases capacity', async () => {
      const controller = new AbortController(); let started;
      const running = new Promise(done => { started = done; });
      const work = sandbox.run({ kind: 'code', language: 'javascript', code: "console.log('ready');setTimeout(()=>{},120000)" }, controller.signal, p => { if (p.stdout.includes('ready')) started(); });
      const rejection = assert.rejects(work, /取消/);
      await Promise.race([running, delay(20000).then(() => { throw Error('No live output'); })]);
      assert.notEqual(await list(), ''); controller.abort(); await rejection; assert.equal(await list(), '');
      assert.equal((await sandbox.run({ kind: 'code', language: 'javascript', code: 'console.log(42)' })).result.exitCode, 0);
    });
    await t.test('capacity is enforced by the service across independent clients', async () => {
      const held = [];
      try {
        for (let i = 0; i < 2; i++) {
          const run = new SandboxBrokerClient(socket, token).spawn(); held.push(run);
          run.on('error', () => {}); run.stdin.on('error', () => {}); run.stderr.resume();
          const ready = once(run.stdout, 'data');
          run.stdin.write(JSON.stringify({ kind: 'code', language: 'javascript', code: "console.log('slot');setTimeout(()=>{},120000)" }) + '\n');
          await ready; run.stdout.resume();
        }
        await assert.rejects(sandbox.run({ kind: 'code', language: 'javascript', code: 'console.log(42)' }), /正忙/);
      } finally { await Promise.all(held.map(run => run.dispose())); }
      assert.equal(await list(), '');
    });
    await t.test('explicit tool deadlines still cancel remote work without replay', async () => {
      await assert.rejects(sandbox.run({ kind: 'code', language: 'javascript', code: 'setTimeout(()=>{},120000)', timeoutSeconds: 0.3 }), /超过指定/);
      assert.equal(await list(), '');
    });
    await t.test('transport disconnect and immediate cancellation also reclaim containers', async () => {
      const client = new SandboxBrokerClient(socket, token), run = client.spawn();
      run.on('error', () => {}); run.stdin.on('error', () => {}); run.stdout.resume(); run.stderr.resume();
      run.stdin.write(JSON.stringify({ kind: 'code', language: 'javascript', code: 'setTimeout(()=>{},120000)' }) + '\n');
      await run.dispose(); assert.equal(await list(), '');
      await new Promise((done, reject) => {
        const req = request(client.options('POST', '/v1/run'), res => { res.on('error', () => {}); res.once('data', () => { req.destroy(); done(); }); });
        req.on('error', () => {}); req.write(JSON.stringify({ kind: 'code', language: 'javascript', code: "console.log('disconnect');setTimeout(()=>{},120000)" }) + '\n');
        const timer = setTimeout(() => { req.destroy(); reject(Error('Disconnect fixture stalled')); }, 20000); timer.unref(); req.on('close', () => clearTimeout(timer));
      });
      const deadline = Date.now() + 15000; while (await list()) { if (Date.now() > deadline) throw Error('Orphan container after disconnect'); await delay(50); }
    });
    await t.test('unavailable broker reports an error without local Docker fallback', async () => {
      await sandbox.onApplicationShutdown();
      const exited = once(child, 'exit'); child.send('close'); await exited;
      assert.equal((await sandbox.status()).reason, 'broker-unavailable');
      await assert.rejects(sandbox.run({ kind: 'code', language: 'javascript', code: 'console.log(42)' }), /独立执行服务/);
    });
    await t.test('an offline opt-in broker does not disable persistent workspaces', async () => {
      if (previous.DOCKER_HOST === undefined) delete process.env.DOCKER_HOST; else process.env.DOCKER_HOST = previous.DOCKER_HOST;
      const workspaces = new WorkspacesService({ dataDir: directory }, sandbox);
      // Synthetic fixture only: Linux CI's host UID need not equal UID 1000.
      const mount = workspaces.mount.bind(workspaces);
      workspaces.mount = async (root, target, readOnly) => { await chmod(root, 0o777); return mount(root, target, readOnly); };
      try {
        assert.equal((await sandbox.status()).available, false);
        const result = await workspaces.run({ id: randomUUID(), owner_id: randomUUID() }, { kind: 'code', language: 'shell', code: 'printf workspace-still-available' });
        assert.equal(result.result.exitCode, 0); assert.match(result.result.stdout, /workspace-still-available/);
      } finally { await workspaces.onApplicationShutdown(); }
    });
  } finally {
    await sandbox?.onApplicationShutdown();
    for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key];
    Object.assign(process.env, previous);
    if (child.exitCode === null && child.connected) { const exited = once(child, 'exit'); child.send('close'); await exited; }
    if (child.exitCode === null) child.kill();
    const scoped = relative(resolve(tmpdir()), resolve(directory)); assert.ok(scoped.startsWith('zelos-broker-check-') && !isAbsolute(scoped) && !scoped.startsWith('..'));
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
});
