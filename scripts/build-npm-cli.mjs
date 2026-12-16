import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, writeFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cliDependencies, excludedCliPackages } from './cli-dependencies.mjs';
import { copyCliPayload } from './cli-payload.mjs';
import { readDependencyLock } from './workspace-lock.mjs';
import { npmCliPath } from './package-manager.mjs';

const root = fileURLToPath(new URL('../', import.meta.url)), source = join(root, 'apps/server');
const output = join(root, 'release');
const read = async file => JSON.parse(await readFile(file, 'utf8'));
const app = await read(join(root, 'package.json')), server = await read(join(source, 'package.json'));
const template = await read(join(root, 'apps/cli/package.json'));
assert.equal(app.version, server.version);
assert.equal(template.version, app.version, 'Update apps/cli/package.json with the release version');
assert.equal(process.platform + '-' + process.arch, 'win32-x64', 'This npm release targets Windows x64');
await stat(join(source, 'dist/cli/runtime.js'));
await mkdir(join(output, 'npm-build'), { recursive: true });
const directory = await mkdtemp(join(output, 'npm-build/package-'));
// Pin the host SDK and its peer packages explicitly. Transitive packages are
// installed by npm; installation verification records the actual resolved tree.
const original = await readDependencyLock(source);
const names = [...new Set([...cliDependencies, '@modelcontextprotocol/sdk', ...original.entries.map(entry => entry.name).filter(name => name.startsWith('@earendil-works/'))])];
const manifest = { ...template, os: ['win32'], cpu: ['x64'], dependencies: Object.fromEntries(names.map(name => {
  const locked = original.packages['node_modules/' + name];
  assert.ok(locked?.version, 'Missing locked direct dependency ' + name);
  assert.ok(!excludedCliPackages.includes(name), name);
  return [name, locked.version];
})) };
delete manifest.devDependencies;
delete manifest.scripts;
await copyCliPayload(source, directory);
await cp(join(root, 'apps/cli/README.md'), join(directory, 'README.md'));
await writeFile(join(directory, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');
const tools = spawnSync(process.execPath, [join(root, 'scripts/prepare-executor-tools.mjs'), join(directory, 'executor-tools')], { stdio: 'inherit', windowsHide: true });
assert.equal(tools.status, 0);
const npm = npmCliPath();
const result = spawnSync(process.execPath, [npm, 'pack', '--json', '--ignore-scripts', '--pack-destination', output], { cwd: directory, encoding: 'utf8', windowsHide: true, maxBuffer: 8 * 1024 * 1024 });
assert.equal(result.status, 0, result.stderr);
const [packed] = JSON.parse(result.stdout);
const paths = packed.files.map(file => file.path);
assert.ok(paths.includes('dist/cli/main.js'));
assert.ok(paths.includes('dist/scenario-packages/scene-library/scenes.json'));
for(const file of ['storage-layout.cjs','credential-store.cjs','dist/local-database.mjs','dist/local-database-worker.mjs','dist/local-database-wire.mjs','dist/cli/storage.js'])assert.ok(paths.includes(file),'Missing storage runtime: '+file);
assert.ok(!paths.some(path => /(?:^|\/)(?:node_modules|builtin-skills|skill-runtimes|\.cache|\.env|\.encryption-key|settings\.json|desktop-session\.json|node\.exe)(?:\/|$)/.test(path)));
const archive = join(output, packed.filename), sha256 = createHash('sha256').update(await readFile(archive)).digest('hex');
const git = args => spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true }).stdout?.trim();
const report = { schema: 1, name: manifest.name, version: manifest.version, platform: 'win32', arch: 'x64', node: manifest.engines.node,
  protocolVersion: 1, piVersion: manifest.dependencies['@earendil-works/pi-coding-agent'],
  source: { revision: git(['rev-parse', 'HEAD']) || null, dirty: Boolean(git(['status', '--porcelain'])) },
  archive: { file: packed.filename, bytes: packed.size, unpackedBytes: packed.unpackedSize, integrity: packed.integrity, sha256 },
  files: packed.files, dependencies: manifest.dependencies, dependencyCount: names.length, directory };
await writeFile(join(output, 'npm-package.json'), JSON.stringify(report, null, 2) + '\n');
await writeFile(archive + '.sha256', `${sha256}  ${packed.filename}\n`);
console.log(JSON.stringify({ name: report.name, archive: report.archive, files: packed.files.length, dependencies: report.dependencyCount }, null, 2));
