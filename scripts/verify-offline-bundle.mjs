// Opt-in end-to-end verification, using fresh Compose resources and a temporary
// extracted package. Never reads the repository .env or existing application data.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { sha256 } from './create-offline-bundle.mjs';
import { extractOfflineArchive } from './offline-archive.mjs';
import { trustedHttpsFetch } from './check-deployed-service.mjs';
const { WebSocket } = createRequire(new URL('../apps/server/package.json', import.meta.url))('ws');

if (process.argv.length !== 3) throw Error('Usage: node scripts/verify-offline-bundle.mjs <offline.zip|offline.tar.gz>');
const archive = resolve(process.argv[2]);
assert.equal(await sha256(archive), (await readFile(`${archive}.sha256`, 'utf8')).split(/\s+/)[0]);
const directory = await mkdtemp(join(tmpdir(), 'zelos offline 验证-'));
let bundle = directory, runtime = directory;
const project = `zelos-offline-verify-${randomUUID().slice(0, 8)}`;
function run(command, args, { cwd = bundle, input } = {}) {
  return new Promise((accept, reject) => {
    const child = spawn(command, args, { cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let output = '', error = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { error += chunk; });
    child.on('error', reject);
    child.on('close', code => code === 0 ? accept(output.trim()) : reject(Error(`${command} ${args[0]} failed (${code}): ${error.slice(-2500)}\n${output.slice(-1000)}`)));
    child.stdin.end(input);
  });
}
const docker = args => run('docker', args);
const launch = action => process.platform === 'win32'
  ? runtime !== bundle ? run('cmd.exe', ['/d', '/c', 'install.cmd', action])
    : run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(runtime, 'deploy.ps1'), action])
  : run('bash', [join(runtime, 'deploy.sh'), action]);
const compose = args => docker(['compose', '--project-directory', bundle, '--env-file', join(bundle, '.env'), '--env-file', join(runtime, '.images.env'), '-f', join(runtime, 'deploy/compose.offline.yml'), ...args]);
let configured = false;
let fetch = globalThis.fetch;
async function availablePort() {
  return new Promise((accept, reject) => {
    const server = createServer(); server.on('error', reject);
    server.listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(() => accept(port)); });
  });
}
async function verifyTransports(base, ca, cookie, owner) {
  const deviceResponse = await fetch(base + '/api/devices/register', { method: 'POST', headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Offline HTTPS verification', platform: 'win32' }) });
  assert.ok(deviceResponse.ok, await deviceResponse.clone().text());
  const device = await deviceResponse.json();
  const connect = async () => {
    const socket = new WebSocket(base.replace('https:', 'wss:') + '/api/devices/connect', { ca, handshakeTimeout: 10000,
      headers: { Authorization: `Bearer ${device.token}`, 'X-Zelos-Execution-Protocol': '2' } });
    try {
      const ready = once(socket, 'message', { signal: AbortSignal.timeout(10000) });
      const [bytes] = await ready;
      assert.equal(JSON.parse(bytes).deviceId, device.id);
      const pong = once(socket, 'pong', { signal: AbortSignal.timeout(10000) });
      socket.ping('offline-proxy-roundtrip');
      assert.equal((await pong)[0].toString(), 'offline-proxy-roundtrip');
    } finally {
      if (socket.readyState === WebSocket.OPEN) { const closed = once(socket, 'close', { signal: AbortSignal.timeout(5000) }); socket.close(); await closed; }
      else socket.terminate();
    }
  };
  await connect();
  await connect();
  console.log('Authenticated WSS device handshake, bidirectional ping/pong and reconnection passed.');
  assert.match(owner, /^[a-f0-9-]{36}$/);
  const task = randomUUID();
  await compose(['exec', '-T', 'db', 'psql', '-U', 'zelos', '-d', 'zelos', '-v', 'ON_ERROR_STOP=1', '-c',
    `INSERT INTO tasks(id,owner_id,title,prompt,status) VALUES('${task}','${owner}','HTTPS stream verification','fixture','completed')`]);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  let reader;
  try {
    const stream = await fetch(base + `/api/tasks/${task}/events`, { headers: { cookie }, signal: controller.signal });
    assert.ok(stream.ok);
    assert.match(stream.headers.get('content-type'), /text\/event-stream/);
    reader = stream.body.getReader();
    let text = '';
    async function until(marker) {
      while (!text.includes(marker)) {
        const next = await reader.read(); assert.equal(next.done, false, 'SSE ended before the next event');
        text += Buffer.from(next.value).toString('utf8');
      }
      return Date.now();
    }
    await until(': connected');
    const insert = marker => compose(['exec', '-T', 'db', 'psql', '-U', 'zelos', '-d', 'zelos', '-v', 'ON_ERROR_STOP=1', '-c',
      `INSERT INTO events(task_id,type,data) VALUES('${task}','message','{"marker":"${marker}"}')`]);
    const sent = Date.now();
    await insert('offline-stream-first');
    const first = await until('offline-stream-first');
    await delay(800);
    await insert('offline-stream-second');
    const second = await until('offline-stream-second');
    assert.ok(first - sent < 5000, 'First event was buffered');
    assert.ok(second - first >= 700, 'Separate writes arrived together');
    assert.equal(controller.signal.aborted, false);
    console.log(`Real task SSE delivered while connection stayed open: first ${first - sent} ms, second ${second - first} ms later.`);
  } finally { clearTimeout(timeout); controller.abort(); await reader?.cancel().catch(() => {}); }
}
try {
  await extractOfflineArchive(archive, directory);
  // Previously delivered archives contained an extra enclosing directory.
  const exists = path => access(path).then(() => true, () => false);
  if (await exists(join(bundle, 'runtime/offline-manifest.json'))) runtime = join(bundle, 'runtime');
  else { if (!await exists(join(bundle, 'offline-manifest.json'))) bundle = join(directory, 'zelos-offline'); runtime = bundle; }
  if (runtime !== bundle) await launch('verify-files');
  console.log('Outer archive SHA256 and extraction passed.');
  const manifest = JSON.parse(await readFile(join(runtime, 'offline-manifest.json'), 'utf8'));
  await launch('load');
  await launch('verify');
  await launch('init');
  const initial = await readFile(join(bundle, '.env'), 'utf8');
  assert.match(initial, /POSTGRES_PASSWORD=[a-f0-9]{48}/);
  assert.equal(Buffer.from(initial.match(/ENCRYPTION_KEY=(.+)/)[1], 'base64').length, 32);
  await launch('init');
  assert.equal(await readFile(join(bundle, '.env'), 'utf8'), initial);
  console.log('Import, image ID checks, secret generation and repeated init passed.');

  // Exercise Bash against the same real daemon on Windows, including package
  // verification and initialization; this helper needs only Bash + Docker CLI.
  if (process.platform === 'win32') {
    const helper = ['run', '--rm', '--pull', 'never', '--network', 'none', '--user', '0',
      '--mount', `type=bind,src=${bundle},dst=/bundle`, '-v', '/var/run/docker.sock:/var/run/docker.sock',
      '--entrypoint', 'bash', manifest.images.app.ref, runtime === bundle ? '/bundle/deploy.sh' : '/bundle/runtime/deploy.sh'];
    await docker([...helper, 'verify']);
    await rm(join(bundle, '.env'));
    await docker([...helper, 'init']);
    const shellConfig = await readFile(join(bundle, '.env'), 'utf8');
    assert.match(shellConfig, /POSTGRES_PASSWORD=[a-f0-9]{48}/);
    assert.equal(Buffer.from(shellConfig.match(/ENCRYPTION_KEY=(.+)/)[1], 'base64').length, 32);
    await docker([...helper, 'init']);
    assert.equal(await readFile(join(bundle, '.env'), 'utf8'), shellConfig);
    console.log('Linux Bash integrity checks and first/repeated init passed.');
  }
  const port = await availablePort();
  let httpsPort = await availablePort();
  while (httpsPort === port) httpsPort = await availablePort();
  const base = `https://localhost:${httpsPort}`;
  assert.match(initial, /^COMPOSE_PROJECT_NAME=.+$/m);
  await writeFile(join(bundle, '.env'), initial.replace(/^COMPOSE_PROJECT_NAME=.+$/m, `COMPOSE_PROJECT_NAME=${project}`)
    .replace('ZELOS_PORT=3100', `ZELOS_PORT=${port}`).replace('ZELOS_HTTPS_PORT=443', `ZELOS_HTTPS_PORT=${httpsPort}`)
    .replace('ZELOS_PUBLIC_URL=https://localhost', `ZELOS_PUBLIC_URL=${base}`));
  configured = true;
  const config = JSON.parse(await compose(['config', '--format', 'json']));
  assert.equal(config.name, project);
  assert.equal(config.services.app.image, manifest.executionImage);
  assert.equal(config.services.app.environment.SANDBOX_IMAGE, manifest.executionImage);
  for (const service of Object.values(config.services)) { assert.equal(service.pull_policy, 'never'); assert.equal(service.build, undefined); }
  await launch('up');
  const caFile = join(runtime, 'certs/zelos-root.crt');
  const ca = await readFile(caFile, 'utf8');
  assert.match(ca, /BEGIN CERTIFICATE/);
  // Verify both CA trust and hostname validation, without changing host trust stores.
  await assert.rejects(trustedHttpsFetch()(base + '/api/health'), /certificate|issuer|self.signed/i);
  await assert.rejects(trustedHttpsFetch({ ca, connectHost: '127.0.0.1', connectPort: httpsPort })('https://wrong-host.invalid/api/health'), /certificate|altname|tls|alert/i);
  fetch = trustedHttpsFetch({ ca });
  console.log('HTTPS succeeds with the deployment CA; untrusted CA and wrong hostname are rejected.');
  const deployedChecks = await launch('check');
  assert.match(deployedChecks, /Zelos service check: PASSED \(6\/6\)/);
  console.log(deployedChecks);
  const remoteChecks = JSON.parse(await run(process.execPath, [fileURLToPath(new URL('./check-deployed-service.mjs', import.meta.url)), '--url', base, '--ca', caFile, '--json']));
  assert.equal(remoteChecks.ok, true);
  assert.equal(remoteChecks.scope, 'http-service');
  console.log('Deployment service check passed all six checks, including HTTPS and transient execution.');
  assert.equal((await fetch(base + '/api/health').then(r => r.json())).imageProfile, 'core');
  assert.match(await fetch(base).then(r => r.text()), /Zelos/);
  const card = await fetch(base + '/.well-known/agent-card.json');
  assert.ok(card.ok, await card.clone().text());
  assert.equal((await card.json()).supportedInterfaces[0].url, base + '/api/a2a');
  const registered = await fetch(base + '/api/auth/register', { method: 'POST', headers: { 'content-type': 'application/json', origin: base },
    body: JSON.stringify({ email: 'offline@verify.test', password: 'Disposable-offline-test-2026', name: 'Offline QA' }) });
  assert.ok(registered.ok, await registered.clone().text());
  const cookie = registered.headers.get('set-cookie').split(';')[0];
  assert.match(registered.headers.get('set-cookie'), /Secure/i);
  await verifyTransports(base, ca, cookie, (await registered.json()).id);
  const upload = new FormData();
  upload.append('file', new Blob(['离线部署数据持久化验收'], { type: 'text/plain' }), 'offline-check.txt');
  const uploaded = await fetch(base + '/api/files', { method: 'POST', headers: { cookie }, body: upload });
  assert.ok(uploaded.ok, await uploaded.clone().text());
  const fileId = (await uploaded.json()).id;
  const app = await compose(['ps', '-q', 'app']);
  const execution = await docker(['exec', app, 'node', '--input-type=module', '-e', `
    import {WorkspacesService} from './dist/workspaces.js'; import {Config} from './dist/config.js'; import {SandboxService} from './dist/sandbox.js';
    import {randomUUID} from 'node:crypto';
    import {execFileSync} from 'node:child_process';
    const task={id:randomUUID(),owner_id:randomUUID()}, service=new WorkspacesService(new Config(),new SandboxService());
    try {
      const first=await service.run(task,{kind:'code',language:'shell',code:'echo offline-execution > marker.txt'});
      if(first.result.exitCode!==0)throw Error('shell execution failed');
      await service.stopTask(task);
      const second=await service.run(task,{kind:'code',language:'shell',code:'cat marker.txt'});
      if(!second.result.stdout.includes('offline-execution'))throw Error('workspace persistence failed');
      const ids=execFileSync('docker',['ps','-q','--filter','label=zelos.workspace','--filter','label=com.docker.compose.project='+process.env.ZELOS_COMPOSE_PROJECT],{encoding:'utf8'}).trim().split(/\\s+/).filter(Boolean);
      if(!ids.length)throw Error('Execution container is outside its Compose group');
      const containers=JSON.parse(execFileSync('docker',['inspect',...ids],{encoding:'utf8'}));
      if(containers.some(c=>c.Config.Labels['com.docker.compose.oneoff']!=='True'||c.Config.Labels['com.docker.compose.service']!=='app'))throw Error('Execution container has incorrect Compose ownership');
      console.log('grouped-execution-passed');
      console.log('offline-execution-passed');
    } finally { await service.onApplicationShutdown(); }
  `]);
  assert.match(execution, /offline-execution-passed/);
  assert.match(execution, /grouped-execution-passed/);
  console.log('Compose startup, PostgreSQL, Web, A2A card and same-image isolated execution passed.');
  await launch('down');
  await assert.rejects(launch('check'));
  await launch('up');
  assert.equal(await readFile(caFile, 'utf8'), ca, 'Deployment CA must survive container recreation');
  const login = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'offline@verify.test', password: 'Disposable-offline-test-2026' }) });
  assert.ok(login.ok, await login.clone().text());
  const restoredCookie = login.headers.get('set-cookie').split(';')[0];
  const content = await fetch(base + `/api/files/${fileId}/content`, { headers: { cookie: restoredCookie } }).then(r => r.json());
  assert.match(content.content, /离线部署数据持久化验收/);
  console.log('Container recreation preserved CA identity, account, database and application files.');
  // Corruption is rejected before Docker is contacted or configuration is touched.
  const imageEnvironment = await readFile(join(runtime, '.images.env'), 'utf8');
  try {
    await writeFile(join(runtime, '.images.env'), 'corrupted\n');
    await assert.rejects(launch('verify'), /SHA256 mismatch|FAILED/);
  } finally { await writeFile(join(runtime, '.images.env'), imageEnvironment); }
  console.log('Corrupted package rejected. Offline bundle verification passed.');
} finally {
  if (configured) {
    // The verification project uses unique names; remove only its test containers
    // and volumes, including on failure. User deployments are never selected.
    await docker(['compose', '--project-directory', bundle, '-p', project, '--env-file', join(bundle, '.env'),
      '--env-file', join(runtime, '.images.env'), '-f', join(runtime, 'deploy/compose.offline.yml'), 'down', '--volumes'])
      .catch(async () => {
        const containers = (await docker(['ps', '-aq', '--filter', `label=com.docker.compose.project=${project}`])).split(/\s+/).filter(Boolean);
        if (containers.length) await docker(['rm', '-f', ...containers]);
        const networks = (await docker(['network', 'ls', '-q', '--filter', `label=com.docker.compose.project=${project}`])).split(/\s+/).filter(Boolean);
        if (networks.length) await docker(['network', 'rm', ...networks]);
        const volumes = (await docker(['volume', 'ls', '-q', '--filter', `label=com.docker.compose.project=${project}`])).split(/\s+/).filter(Boolean);
        if (volumes.length) await docker(['volume', 'rm', ...volumes]);
      });
  }
  await rm(directory, { recursive: true, force: true });
}
