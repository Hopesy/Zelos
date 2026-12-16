import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile, readdir, stat, access } from 'node:fs/promises';
import { join, dirname, delimiter, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { excludedCliPackages } from './cli-dependencies.mjs';
import { npmCliPath } from './package-manager.mjs';

const root = fileURLToPath(new URL('../', import.meta.url)), output = join(root, 'release');
const metadata = JSON.parse(await readFile(join(output, 'npm-package.json'), 'utf8'));
const reportFile = join(output, 'npm-verification.json'), checks = [];
const npm = npmCliPath();
await writeFile(reportFile, JSON.stringify({ ok: false, startedAt: new Date().toISOString() }));
const directory = await mkdtemp(join(tmpdir(), 'zelos-npm-')), prefix = join(directory, '全局 安装');
const installed = join(prefix, 'node_modules', metadata.name), entry = join(installed, 'cli-entry.mjs');
const archive = join(output, metadata.archive.file);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
assert.equal(digest(await readFile(archive)), metadata.archive.sha256);
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(?:PATH|PSMODULEPATH|NODE_OPTIONS|NODE_PATH|DATABASE_URL|DATA_DIR|AGENT_.*|ZELOS_.*|PI_.*|ELECTRON_.*)$/i.test(key)));
env.PATH = [prefix, dirname(process.execPath), ...['System32', 'System32/WindowsPowerShell/v1.0', 'System32/Wbem'].map(dir => join(process.env.SystemRoot || 'C:/Windows', dir))].join(delimiter);
env.ZELOS_HOME = join(directory, '共享 配置'); env.PI_OFFLINE = '1';
function run(exe, args, options = {}) {
  return new Promise((accept, reject) => {
    const { input = '', timeout = 480000, ...rest } = options;
    const child = spawn(exe, args, { cwd: directory, env, windowsHide: true, ...rest });
    let stdout = '', stderr = '';
    child.stdout.setEncoding('utf8').on('data', data => stdout += data);
    child.stderr.setEncoding('utf8').on('data', data => stderr += data);
    child.stdin.on('error', () => {}); child.stdin.end(input);
    const timer = setTimeout(() => child.kill(), timeout);
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', (code, signal) => { clearTimeout(timer); accept({ code, signal, stdout, stderr }); });
  });
}
async function succeed(exe, args, options) {
  const result = await run(exe, args, options);
  assert.equal(result.code, 0, result.stdout.slice(-7000) + result.stderr.slice(-7000));
  return result;
}
const pass = value => { checks.push(value); console.log('PASS', value); };
console.log('Installing actual npm tarball into', prefix);
const installArgs = [npm, 'install', '--global', '--prefix', prefix, '--prefer-offline', '--ignore-scripts', '--no-audit', '--no-fund', archive];
let result = await run(process.execPath, installArgs);
await writeFile(join(directory, 'install.log'), result.stdout + result.stderr);
assert.equal(result.code, 0, result.stdout.slice(-7000) + result.stderr.slice(-7000));
pass('npm installs tarball and runtime dependencies with install scripts disabled');
const exists = file => access(file).then(() => true, () => false);
const installedManifest = JSON.parse(await readFile(join(installed, 'package.json'), 'utf8'));
for (const [name, version] of Object.entries(installedManifest.dependencies)) {
  const pkg = JSON.parse(await readFile(join(installed, 'node_modules', name, 'package.json'), 'utf8'));
  assert.equal(pkg.version, version, name);
}
const dependencyInventory = [];
async function scanDependencies(directory) {
  for (const item of await readdir(directory, { withFileTypes: true })) {
    if (!item.isDirectory() || item.name.startsWith('.')) continue;
    const path = join(directory, item.name);
    if (item.name.startsWith('@')) { await scanDependencies(path); continue; }
    const pkg = JSON.parse(await readFile(join(path, 'package.json'), 'utf8'));
    assert.ok(!excludedCliPackages.includes(pkg.name), pkg.name);
    if (pkg.name.startsWith('@earendil-works/')) assert.equal(pkg.version, metadata.piVersion, pkg.name);
    dependencyInventory.push({ name: pkg.name, version: pkg.version });
    if (await exists(join(path, 'node_modules'))) await scanDependencies(join(path, 'node_modules'));
  }
}
await scanDependencies(join(installed, 'node_modules'));
const installedDependencies = dependencyInventory.length;
for (const file of metadata.files) {
  assert.equal((await stat(join(installed, file.path))).size, file.size, file.path);
}
async function footprint(path) {
  let bytes = 0, files = 0;
  for (const item of await readdir(path, { withFileTypes: true })) {
    const child = join(path, item.name);
    if (item.isDirectory()) { const sub = await footprint(child); bytes += sub.bytes; files += sub.files; }
    else if (item.isFile()) { bytes += (await stat(child)).size; files++; }
  }
  return { bytes, files };
}
const installedFootprint = await footprint(prefix);
pass('Direct dependencies and every Pi SDK copy match the pinned versions; business bundles are absent');
result = await succeed(process.env.ComSpec || 'C:/Windows/System32/cmd.exe', ['/d', '/s', '/c', '""' + join(prefix, 'zelos.cmd') + '" --version"'], { windowsVerbatimArguments: true });
assert.equal(result.stdout.trim(), 'zelos ' + metadata.version);
result = await succeed(process.execPath, [entry, '--help']); assert.match(result.stdout, /zelos exec/);
result = await succeed(process.execPath, [entry, 'configure', '--show']); assert.equal(JSON.parse(result.stdout).sharedWithDesktop, true);
pass('npm-created zelos command works under a Chinese/spaced prefix using host Node and shared configuration');
const search = join(directory, 'search-probe.mjs');
await writeFile(search, `import assert from 'node:assert/strict';
process.env.NODE_ENV = 'cli';
process.env.PI_CODING_AGENT_DIR = ${JSON.stringify(join(installed, 'executor-tools'))};
const { LocalExecutor } = await import(${JSON.stringify(new URL('dist/executor/local.js', 'file:///' + installed.replaceAll('\\', '/') + '/').href)});
const executor = new LocalExecutor(${JSON.stringify(join(directory, 'executor'))}, [{ id: '72fd756d-22db-4608-a608-0be62bfb15b9', name: 'search', root: ${JSON.stringify(directory)} }], async () => false);
for (const [tool, args] of [['find', { pattern: 'needle.txt' }], ['grep', { pattern: 'NPM_SEARCH_VALUE', glob: '*.txt' }]]) {
 const result = await executor.execute({ version:1, id:crypto.randomUUID(), taskId:crypto.randomUUID(), runId:'npm-test', workspaceId:'72fd756d-22db-4608-a608-0be62bfb15b9', tool, args, deadline:Date.now()+20000 });
 assert.equal(result.error, undefined, JSON.stringify(result)); assert.match(JSON.stringify(result.result), /needle.txt/);
}
`);
await writeFile(join(directory, 'needle.txt'), 'NPM_SEARCH_VALUE');
await succeed(process.execPath, [search]);
pass('Installed find/grep run offline without global rg/fd');
result = await run(process.execPath, ['--test', '--test-concurrency=1', ...['cli-setup.test.mjs', 'cli.test.mjs', 'cli-acp.test.mjs', 'cli-project-tools.test.mjs', 'local-model-configuration.test.mjs'].map(file => join(root, 'apps/server/test', file))], {
  env: { ...env, ZELOS_TEST_CLI_ENTRY: entry, ZELOS_TEST_CLI_NODE: process.execPath }, timeout: 480000,
});
await writeFile(join(directory, 'cli-tests.log'), result.stdout + result.stderr);
assert.equal(result.code, 0, result.stdout.slice(-7000) + result.stderr.slice(-7000));
pass('Installed CLI passes project skills, images, subagents, permissions, resume, MCP, hooks and shared-login tests');
const fixture = createServer(async (req, res) => {
  let raw = ''; for await (const part of req) raw += part;
  const body = JSON.parse(raw);
  if (!body.stream) { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'npm lifecycle' } }] })); return; }
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  res.end('data: ' + JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', created: 1, model: body.model, choices: [{ index: 0, delta: { role: 'assistant', content: 'NPM_LIFECYCLE_OK' }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }) + '\n\ndata: [DONE]\n\n');
});
await new Promise(done => fixture.listen(0, '127.0.0.1', done));
try {
  const taskEnv = { ...env, AGENT_PROVIDER: 'openai-completions', AGENT_MODEL: 'fixture', AGENT_API_KEY: 'local-fixture', AGENT_BASE_URL: `http://127.0.0.1:${fixture.address().port}/v1` };
  const home = join(directory, '保留 会话');
  result = await succeed(process.execPath, [entry, 'exec', '--cwd', directory, '--home', home, '--no-user-resources', '--json', 'NPM_LIFECYCLE'], { env: taskEnv });
  const session = JSON.parse(result.stdout.trim().split('\n').at(-1)).session_id; assert.ok(session);
  const settings = await readFile(join(env.ZELOS_HOME, 'settings.json'));
  await succeed(process.execPath, [...installArgs, '--force']);
  result = await succeed(process.execPath, [entry, 'resume', session, '--home', home, '--json', 'CONTINUE_LIFECYCLE'], { env: taskEnv });
  assert.match(result.stdout, /NPM_LIFECYCLE_OK/);
  // Wait for the shared store to flush and release its transient process records.
  // npm lifecycle checks compare a quiescent data directory on both sides.
  for (let attempt = 0; attempt < 100 && (await exists(join(home, 'state', 'database-broker.json')) || await exists(join(home, 'state', '.zelos.lock'))); attempt++) await delay(100);
  assert.equal(await exists(join(home, 'state', '.zelos.lock')), false, 'Local store is still active');
  const before = await footprint(home);
  await succeed(process.execPath, [npm, 'uninstall', '--global', '--prefix', prefix, '--ignore-scripts', '--no-audit', '--no-fund', metadata.name]);
  assert.deepEqual(await readFile(join(env.ZELOS_HOME, 'settings.json')), settings);
  assert.deepEqual(await footprint(home), before);
  assert.equal(await exists(join(prefix, 'zelos.cmd')), false);
  pass('Reinstall resumes a real session; npm uninstall preserves shared settings and session data');
} finally { fixture.closeAllConnections(); await new Promise(done => fixture.close(done)); }
// Leave an isolated verified installation for cross-project adapter checks.
await succeed(process.execPath, installArgs);
await writeFile(reportFile, JSON.stringify({ ok: true, verifiedAt: new Date().toISOString(), name: metadata.name, version: metadata.version,
  archiveSha256: metadata.archive.sha256, directory, prefix, entry, installedFootprint, installedDependencies, dependencyInventory, checks, realModelRequests: 0 }, null, 2) + '\n');
console.log(JSON.stringify({ archiveBytes: metadata.archive.bytes, installedFootprint, report: resolve(reportFile) }, null, 2));
