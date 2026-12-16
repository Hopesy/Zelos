import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { sha256, verifyDesktopPayload } from './desktop-package.mjs';
import { excludedCliPackages } from './cli-dependencies.mjs';

const root = fileURLToPath(new URL('../', import.meta.url)), output = join(root, 'release');
const manifest = JSON.parse(await readFile(join(output, 'cli-package.json'), 'utf8'));
const reportFile = join(output, 'cli-verification.json'), checks = [];
await writeFile(reportFile, JSON.stringify({ ok: false, startedAt: new Date().toISOString() }));
const qa = join(root, '.qa/cli-package'); await mkdir(qa, { recursive: true });
const directory = await mkdtemp(join(qa, '发行验收 空格-')), installed = process.argv[2] ? resolve(process.argv[2]) : join(directory, 'Zelos CLI');
function run(exe, args, options = {}) {
  return new Promise((accept, reject) => {
    const { input = '', timeout = 360000, ...rest } = options;
    const child = spawn(exe, args, { cwd: directory, windowsHide: true, ...rest });
    let stdout = '', stderr = '';
    child.stdout.setEncoding('utf8').on('data', chunk => stdout += chunk); child.stderr.setEncoding('utf8').on('data', chunk => stderr += chunk);
    child.stdin.on('error', () => {}); child.stdin.end(input);
    const timer = setTimeout(() => child.kill(), timeout);
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', (code, signal) => { clearTimeout(timer); accept({ code, signal, stdout, stderr }); });
  });
}
const pass = text => { checks.push(text); console.log('PASS', text); };
const archive = join(output, manifest.archive.file);
assert.equal(await sha256(archive), manifest.archive.sha256);
const desktopRequire = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const { getPath7za } = createRequire(desktopRequire.resolve('electron-builder'))('app-builder-lib/out/toolsets/7zip.js');
let result;
if (!process.argv[2]) {
  result = await run(await getPath7za(), ['x', '-y', archive, '-o' + installed]);
  assert.equal(result.code, 0, result.stderr);
}
await verifyDesktopPayload(join(installed, 'package-root'), join(output, 'cli-package.json'));
pass('ZIP extracted under a Chinese/spaced path and every payload SHA256 matches');
const node = join(installed, 'resources/runtime/node.exe'), entry = join(installed, 'resources/service/cli-entry.mjs');
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:PATH|PSMODULEPATH|NODE_OPTIONS|NODE_PATH|DATABASE_URL|DATA_DIR|AGENT_.*|ZELOS_.*|ELECTRON_.*)$/i.test(name)));
env.PATH = ['System32', 'System32/WindowsPowerShell/v1.0', 'System32/Wbem'].map(dir => join(process.env.SystemRoot || 'C:/Windows', dir)).join(';');
env.ZELOS_HOME = join(directory, '共享用户');
result = await run(node, [entry, '--version'], { env }); assert.equal(result.code, 0, result.stderr); assert.equal(result.stdout.trim(), 'zelos ' + manifest.version);
result = await run(process.env.ComSpec || 'C:/Windows/System32/cmd.exe', ['/d', '/s', '/c', '""' + join(installed, 'bin/zelos.cmd') + '" --version"'], { env, windowsVerbatimArguments: true });
assert.equal(result.code, 0, result.stderr); assert.equal(result.stdout.trim(), 'zelos ' + manifest.version);
pass('Packaged Node and command shim run with global Node/npm removed from PATH');
for (const command of ['npm', 'npx']) {
  result = await run(node, [join(installed, `resources/runtime/node_modules/npm/bin/${command}-cli.js`), '--version'], { env });
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout.trim(), /^\d+\.\d+\.\d+$/);
}
result = await run(node, ['--test', '--test-concurrency=1', join(root, 'apps/server/test/cli-setup.test.mjs'), join(root, 'apps/server/test/cli.test.mjs'), join(root, 'apps/server/test/cli-acp.test.mjs'), join(root, 'apps/server/test/cli-project-tools.test.mjs')], {
  env: { ...env, ZELOS_TEST_CLI_ENTRY: entry, ZELOS_TEST_CLI_NODE: node }, timeout: 420000,
});
await writeFile(join(directory, 'cli-tests.log'), result.stdout + result.stderr);
assert.equal(result.code, 0, 'Packaged CLI tests failed: ' + result.stdout.slice(-5000) + result.stderr);
pass('Packaged CLI: shared configuration, login, original skills, project MCP/hooks/scripts, images, subagents, waiting/resume, timeout and cancellation');
assert.equal(manifest.distribution, 'cli');
assert.ok(!manifest.payload.some(file => file.path.split('/').includes('.cache')), 'Build cache entered CLI archive');
for (const name of excludedCliPackages) assert.ok(!manifest.dependencyInventory.some(pkg => pkg.name === name), name);
assert.ok(!manifest.payload.some(file => /(?:^|\/)(?:builtin-skills|skill-runtimes|web|cad)(?:\/|$)/.test(file.path) && !file.path.includes('/node_modules/')), 'Business resource leaked into CLI');
result = await run(node, [entry, 'serve'], { env });
assert.equal(result.code, 2); assert.match(result.stderr, /已有 Zelos 服务/);
pass('Generic execution distribution: no bundled business skills, Python/Recad, web application or PDF/CAD/OCR servers');
await writeFile(reportFile, JSON.stringify({ ok: true, verifiedAt: new Date().toISOString(), version: manifest.version,
  archiveSha256: manifest.archive.sha256, directory: resolve(directory), checks, realModelRequests: 0 }, null, 2) + '\n');
console.log('CLI package verification passed. Report: release/cli-verification.json');
