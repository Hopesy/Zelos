import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { readFile, writeFile, readdir, stat, copyFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = join(root, 'release');
const manifestPath = join(output, 'desktop-package.json');
const require = createRequire(new URL('../apps/desktop/package.json', import.meta.url));

export async function sha256(path) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(path)) hash.update(bytes);
  return hash.digest('hex');
}
export async function inventory(directory, prefix = '') {
  const files = [];
  for (const entry of await readdir(join(directory, prefix), { withFileTypes: true })) {
    const path = prefix + entry.name;
    if (entry.isDirectory()) files.push(...await inventory(directory, path + '/'));
    else {
      assert.ok(entry.isFile(), `Unexpected package link: ${path}`);
      const full = join(directory, path);
      files.push({ path, bytes: (await stat(full)).size, sha256: await sha256(full) });
    }
  }
  return files.sort((a, b) => a.path.localeCompare(b.path, 'en'));
}
function signature(path) {
  // Paths travel through an environment variable, never PowerShell source interpolation.
  // PowerShell 7's module search path cannot be inherited by Windows PowerShell 5.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toUpperCase() !== 'PSMODULEPATH'));
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    "$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false); $s = Get-AuthenticodeSignature -FilePath ([WildcardPattern]::Escape($env:ZELOS_SIGNATURE_FILE)); [pscustomobject]@{status=[string]$s.Status;subject=$s.SignerCertificate.Subject;thumbprint=$s.SignerCertificate.Thumbprint} | ConvertTo-Json -Compress"],
  { encoding: 'utf8', windowsHide: true, env: { ...env, ZELOS_SIGNATURE_FILE: path } });
  assert.equal(result.status, 0, result.stderr);
  const value = JSON.parse(result.stdout.replace(/^\uFEFF/, ''));
  assert.ok(['Valid', 'NotSigned'].includes(value.status), `Invalid signature: ${value.status}`);
  if (process.env.ZELOS_REQUIRE_CODE_SIGNING === '1') assert.equal(value.status, 'Valid', 'A trusted code signature is required for this release');
  return value;
}
export function sameGeneratedCommandShim(expected, actual) {
  const normalize = value => value.replace(/\n# cmd-shim-target=[^\r\n]+\r?\n?$/, '\n');
  return expected.startsWith('#!/bin/sh\n') && actual.startsWith('#!/bin/sh\n') && normalize(expected) === normalize(actual);
}
async function matchesBuild(directory, prefix, payload, unpacked, allowAdditional = false) {
  const expected = (await inventory(directory)).filter(file => !file.path.endsWith('.map') &&
    !/(?:^|\/)\.env[^/]*$|(?:^|\/)\.encryption-key$|(?:^|\/)node_modules\/.*\/(?:test|tests|__tests__|example|examples)\//.test(file.path));
  const actual = payload.filter(file => file.path.startsWith(prefix)).map(file => ({ ...file, path: file.path.slice(prefix.length) }));
  const actualMap = new Map(actual.map(file => [file.path, file]));
  const differences = [];
  for (const file of expected) {
    const packed = actualMap.get(file.path);
    if (packed?.sha256 === file.sha256 && packed?.bytes === file.bytes) continue;
    // Package-manager shims may rebase their trailing source-location comment
    // when the runtime moves. Compare executable text; the release inventory
    // still records the exact bytes and SHA256 of every shipped file.
    if (packed && /(?:^|\/)node_modules\/\.bin\/[^/]+$/.test(file.path) && sameGeneratedCommandShim(
      await readFile(join(directory, file.path), 'utf8'),
      await readFile(join(unpacked, prefix, file.path), 'utf8'))) continue;
    differences.push(file.path);
  }
  if (!allowAdditional) { const paths = new Set(expected.map(file => file.path)); differences.push(...actual.filter(file => !paths.has(file.path)).map(file => '+' + file.path)); }
  assert.equal(differences.length, 0, `Packaged ${prefix} differs from the current build (${differences.length}): ${differences.slice(0, 20).join(', ')}`);
}

export async function recordDesktopPackage({ installerRequired = true, installerFormat = null, payloadDirectory = join(output, 'win-unpacked') } = {}) {
  assert.equal(process.platform, 'win32', 'Record the Windows package on Windows');
  const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  const unpacked = resolve(payloadDirectory);
  const asar = require('@electron/asar');
  const archive = join(unpacked, 'resources', 'app.asar');
  const packaged = JSON.parse(asar.extractFile(archive, 'package.json').toString());
  assert.equal(packaged.main, 'apps/desktop/main.cjs');
  assert.equal(packaged.version, pkg.version);
  const config = require('js-yaml').load(await readFile(join(root, 'apps/desktop/electron-builder.yml'), 'utf8'));
  for (const file of config.files.filter(file => file !== 'package.json'))
    assert.ok(asar.extractFile(archive, join(...file.split('/'))).equals(await readFile(join(root, file))), `Stale or missing desktop resource: ${file}`);
  const payload = await inventory(unpacked);
  await matchesBuild(join(root, 'apps/server/dist'), 'resources/service/dist/', payload, unpacked, true);
  await matchesBuild(join(root, 'apps/desktop/.stage/service/dist'), 'resources/service/dist/', payload, unpacked);
  await matchesBuild(join(root, 'apps/web/dist'), 'resources/web/', payload, unpacked);
  const workingPayload = resolve(output, 'win-unpacked');
  if (unpacked !== workingPayload) {
    for (const file of payload.filter(file => /(?:^|\/)node_modules\/\.bin\/[^/]+$/.test(file.path))) {
      const source = join(unpacked, file.path), target = join(workingPayload, file.path);
      if (await sha256(target) === file.sha256) continue;
      assert.ok(sameGeneratedCommandShim(await readFile(source, 'utf8'), await readFile(target, 'utf8')), `Changed command shim: ${file.path}`);
      // Keep desktop:verify's working copy byte-identical to the installer.
      await copyFile(source, target);
    }
  }
  for (const file of ['bin/zelos.cmd', 'resources/service/cli-entry.mjs', 'resources/service/cli-registration.cjs', 'resources/runtime/node.exe', 'resources/service/desktop-entry.mjs', 'resources/service/pi-runtime.json', 'resources/service/executor-tools/cad/zelos-cad.exe', 'resources/web/index.html'])
    assert.ok(payload.some(item => item.path === file && item.bytes > 0), `Missing runtime resource: ${file}`);
  for (const file of ['cli-entry.mjs', 'cli-registration.cjs'])
    assert.equal(await sha256(join(unpacked, 'resources/service', file)), await sha256(join(root, 'apps/server', file)), `Stale CLI entry: ${file}`);
  assert.equal(await sha256(join(unpacked, 'bin/zelos.cmd')), await sha256(join(root, 'apps/desktop/.stage/bin/zelos.cmd')));
  assert.ok(!payload.some(file => /(?:^|\/)\.env(?:\.|$)|(?:^|\/)\.encryption-key$/.test(file.path)), 'Credentials found in the package');
  const installerName = `Zelos-${pkg.version}-win-x64-setup.exe`;
  let installer = null;
  if (installerRequired) {
    const path = join(output, installerName);
    installer = { file: installerName, format: installerFormat, bytes: (await stat(path)).size, sha256: await sha256(path), signature: signature(path) };
    assert.ok(installer.bytes > 1_000_000, 'Installer is incomplete or still contains only the uninstaller helper');
    await writeFile(path + '.sha256', `${installer.sha256}  ${installerName}\n`);
  }
  const git = args => spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true }).stdout?.trim();
  const desktop = JSON.parse(await readFile(join(root, 'apps/desktop/package.json'), 'utf8'));
  const report = { schema: 1, version: pkg.version, electron: desktop.devDependencies.electron, builder: desktop.devDependencies['electron-builder'], createdAt: new Date().toISOString(),
    source: { revision: git(['rev-parse', 'HEAD']) || null, dirty: Boolean(git(['status', '--porcelain'])) },
    executable: { file: 'Zelos.exe', signature: signature(join(unpacked, 'Zelos.exe')) }, installer, payload };
  await writeFile(manifestPath, JSON.stringify(report, null, 2) + '\n');
  console.log(`Package recorded: ${payload.length} files; ${installer ? installerName : 'unpacked'}; executable signature ${report.executable.signature.status}`);
  return report;
}

export async function verifyDesktopPayload(exe, file = manifestPath) {
  const manifest = JSON.parse(await readFile(file, 'utf8'));
  assert.equal(manifest.schema, 1);
  assert.ok(Array.isArray(manifest.payload) && manifest.payload.length > 0);
  const directory = dirname(resolve(exe));
  async function verifyFile(item) {
    assert.ok(typeof item.path === 'string' && item.path.split('/').every(part => part && part !== '.' && part !== '..' && !/[\\:]/.test(part)), 'Invalid manifest path');
    const path = join(directory, item.path);
    assert.equal((await stat(path)).size, item.bytes, `Package file size mismatch: ${item.path}`);
    assert.equal(await sha256(path), item.sha256, `Package file checksum mismatch: ${item.path}`);
  }
  for (let index = 0; index < manifest.payload.length; index += 8)
    await Promise.all(manifest.payload.slice(index, index + 8).map(verifyFile));
  console.log(`Package integrity passed: ${manifest.payload.length} files match desktop-package.json`);
  return manifest;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === '--verify') await verifyDesktopPayload(process.argv[3]);
  else await recordDesktopPackage({ installerRequired: process.argv[2] !== '--unpacked' });
}
