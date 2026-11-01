import { cp, copyFile, mkdir, readFile, writeFile, rm, stat, rename } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, join, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import {verifyPi} from '../apps/server/scripts/verify-pi.mjs';
import { prepareDesktopIcons } from './prepare-desktop-icons.mjs';
import release from '../apps/server/release-runtime.cjs';
import { pnpmCommand, npmCliPath } from './package-manager.mjs';
import { copyInstalledDependencies } from './cli-dependencies.mjs';
import { normalizeDeployment } from './normalize-deployment.mjs';
import { pruneContainer as pruneRuntimePayload } from './prune-container.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const stage = join(root, 'apps/desktop', '.stage');
const service = join(stage, 'service');
const runtime = join(stage, 'runtime');
const assets = join(root, 'apps/desktop', 'assets');
if (process.platform !== 'win32' || process.arch !== 'x64' || Number(process.versions.node.split('.')[0]) < 24)
  throw new Error('Use Windows x64 and Node >= 24 to prepare the desktop runtime.');
await Promise.all([mkdir(service, { recursive: true }), mkdir(runtime, { recursive: true }), mkdir(assets, { recursive: true })]);
// Only ever remove generated directories inside the known staging directory.
async function clean(target) {
  const path = resolve(target);
  if (relative(stage, path).startsWith('..') || path === stage) throw new Error('Unsafe staging path');
  await rm(path, { recursive: true, force: true });
}
const lock = await readFile(join(root, 'pnpm-lock.yaml'));
const dependencyHash = createHash('sha256').update(lock).update(await readFile(join(root, 'pnpm-workspace.yaml'))).update(process.version);
// Invalidate the pruned cache when the copy/pruning policy changes, so newly
// retained resources can be restored from the installed dependency closure.
for (const script of ['cli-dependencies.mjs', 'prune-container.mjs', 'prepare-desktop.mjs'])
  dependencyHash.update(await readFile(join(root, 'scripts', script)));
const hash = dependencyHash.digest('hex');
let previous;
try { previous = await readFile(join(stage, 'dependencies.sha256'), 'utf8'); } catch {}
if (previous !== hash || !await stat(join(service, 'node_modules')).catch(() => false)) {
  await clean(service);
  const [command, args] = pnpmCommand(['--filter', '@zelos/server', '--prod', 'deploy', service]);
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', windowsHide: true });
  if (result.status !== 0) throw new Error('Failed to install production server dependencies');
  // Windows installers contain ordinary files, with each pnpm dependency link
  // resolved inside the verified deployment before creating the release image.
  const flat = join(stage, 'service-dependencies');
  await clean(flat);
  await mkdir(flat, { recursive: true });
  const manifest = JSON.parse(await readFile(join(service, 'package.json'), 'utf8'));
  await copyInstalledDependencies(service, flat, Object.keys(manifest.dependencies));
  await clean(join(service, 'node_modules'));
  await rename(join(flat, 'node_modules'), join(service, 'node_modules'));
  await clean(flat);
  await writeFile(join(stage, 'dependencies.sha256'), hash);
}
await clean(join(service, 'dist'));
await normalizeDeployment(service);
const buildIdentity = JSON.parse(await readFile(join(stage, 'build-info.json'), 'utf8'));
const webIdentity = JSON.parse(await readFile(join(root, 'apps/web/dist/build-info.json'), 'utf8'));
if (buildIdentity.buildId !== webIdentity.buildId) throw Error('Desktop and frontend build identities differ; run pnpm run build');
await copyFile(join(stage, 'build-info.json'), join(service, 'build-info.json'));
await cp(join(root, 'apps/server', 'dist'), join(service, 'dist'), { recursive: true, filter: path => !path.endsWith('.map') });
const skillRuntimes=spawnSync(process.execPath,[join(root,'scripts/prepare-skill-runtimes.mjs'),join(service,'dist')],{cwd:root,stdio:'inherit',windowsHide:true});
if(skillRuntimes.status!==0)throw Error('Failed to prepare private skill runtimes');
await (await import('./compress-skill-runtimes.mjs')).compressSkillRuntimes(join(service,'dist'));
const capabilities=await (await import('./prepare-skill-capabilities.mjs')).prepareSkillCapabilities(join(service,'dist'),join(root,'release'));
console.log(`Independent skill resources: ${capabilities.map(value=>`${value.name} ${(value.bytes/1048576).toFixed(2)} MiB`).join(', ')}`);
await copyFile(join(root, 'apps/desktop', 'runtime', 'server-entry.mjs'), join(service, 'desktop-entry.mjs'));
await copyFile(join(root, 'apps/server', 'runtime-home.cjs'), join(service, 'runtime-home.cjs'));
await copyFile(join(root, 'apps/server', 'model-configuration.cjs'), join(service, 'model-configuration.cjs'));
for (const name of ['storage-layout.cjs','credential-store.cjs']) await copyFile(join(root,'apps/server',name),join(service,name));
await copyFile(join(root, 'apps/server', 'local-resources.cjs'), join(service, 'local-resources.cjs'));
await copyFile(join(root, 'apps/server', 'release-runtime.cjs'), join(service, 'release-runtime.cjs'));
await copyFile(join(root, 'apps/server', 'cli-entry.mjs'), join(service, 'cli-entry.mjs'));
await copyFile(join(root, 'apps/server', 'cli-registration.cjs'), join(service, 'cli-registration.cjs'));
await mkdir(join(stage, 'bin'), { recursive: true });
await writeFile(join(stage, 'bin', 'zelos.cmd'), '@echo off\r\nsetlocal\r\n"%~dp0..\\resources\\runtime\\node.exe" "%~dp0..\\resources\\service\\cli-entry.mjs" %*\r\nexit /b %errorlevel%\r\n');
const releaseFile = process.env.ZELOS_RELEASE_MANIFEST;
if (releaseFile) {
  const version = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version;
  const manifest = release.validateRelease(JSON.parse(await readFile(resolve(releaseFile), 'utf8')), version);
  const piVersion = JSON.parse(await readFile(join(service, 'package.json'), 'utf8')).dependencies['@earendil-works/pi-coding-agent'];
  if (manifest.piVersion !== piVersion) throw Error('Release Pi SDK does not match the desktop');
  await writeFile(join(service, 'release-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
} else await rm(join(service, 'release-manifest.json'), { force: true });
await copyFile(process.execPath, join(runtime, 'node.exe'));
const documentMcp = spawnSync(process.execPath, [join(root, 'scripts/prepare-document-mcp.mjs'), service], { stdio: 'inherit', windowsHide: true });
if (documentMcp.status !== 0) throw Error('Failed to prepare document connectors');
// Package installation must also work on computers without Node/npm installed.
await clean(join(runtime,'node_modules','npm'));
await cp(dirname(dirname(npmCliPath())),join(runtime,'node_modules','npm'),{recursive:true});
await writeFile(join(runtime,'npm.cmd'),'@echo off\r\n"%~dp0node.exe" "%~dp0node_modules\\npm\\bin\\npm-cli.js" %*\r\n');
await writeFile(join(service,'pi-runtime.json'),JSON.stringify(await verifyPi(service),null,2));
await import('./prepare-executor-tools.mjs');
// Remove the retired converter from a previously prepared staging directory.
await clean(join(service, 'executor-tools', 'cad'));
await writeFile(join(runtime, 'version.txt'), `${process.version} (${process.platform}-${process.arch})\n`);
// Ship the exact Node release's third-party license notices beside its binary.
if (!await stat(join(runtime, 'LICENSE.txt')).catch(() => false) || previous !== hash) {
  const response = await fetch(`https://raw.githubusercontent.com/nodejs/node/${process.version}/LICENSE`, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`Cannot obtain Node license: ${response.status}`);
  await writeFile(join(runtime, 'LICENSE.txt'), await response.text());
}
await prepareDesktopIcons();
const pruning = await pruneRuntimePayload(service);
await (await import('./prepare-document-capabilities.mjs')).prepareDocumentCapabilities(service,join(root,'release'));
await writeFile(join(stage, 'pruning-report.json'), JSON.stringify({ createdAt: new Date().toISOString(), ...pruning }, null, 2) + '\n');
console.log(`Desktop runtime pruning: ${pruning.removedFiles} files / ${(pruning.removedBytes / 1024 ** 2).toFixed(2)} MiB removed; identical files share staging storage.`);
console.log(`Desktop staging prepared with ${process.version}. No source .env or user data is included.`);
