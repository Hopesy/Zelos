import { cp, copyFile, mkdir, readFile, writeFile, rm, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, join, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import {verifyPi} from '../server/scripts/verify-pi.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const stage = join(root, 'desktop', '.stage');
const service = join(stage, 'service');
const runtime = join(stage, 'runtime');
const assets = join(root, 'desktop', 'assets');
if (process.platform !== 'win32' || process.arch !== 'x64' || Number(process.versions.node.split('.')[0]) < 24)
  throw new Error('Use Windows x64 and Node >= 24 to prepare the desktop runtime.');
await Promise.all([mkdir(service, { recursive: true }), mkdir(runtime, { recursive: true }), mkdir(assets, { recursive: true })]);
// Only ever remove generated directories inside the known staging directory.
async function clean(target) {
  const path = resolve(target);
  if (relative(stage, path).startsWith('..') || path === stage) throw new Error('Unsafe staging path');
  await rm(path, { recursive: true, force: true });
}
const lock = await readFile(join(root, 'server', 'package-lock.json'));
const hash = createHash('sha256').update(lock).update(process.version).digest('hex');
let previous;
try { previous = await readFile(join(stage, 'dependencies.sha256'), 'utf8'); } catch {}
await copyFile(join(root, 'server', 'package.json'), join(service, 'package.json'));
await writeFile(join(service, 'package-lock.json'), lock);
if (previous !== hash || !await stat(join(service, 'node_modules')).catch(() => false)) {
  const npm = join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  const result = spawnSync(process.execPath, [npm, 'ci', '--omit=dev', '--no-audit', '--no-fund'], { cwd: service, stdio: 'inherit', windowsHide: true });
  if (result.status !== 0) throw new Error('Failed to install production server dependencies');
  await writeFile(join(stage, 'dependencies.sha256'), hash);
}
await clean(join(service, 'dist'));
await cp(join(root, 'server', 'dist'), join(service, 'dist'), { recursive: true, filter: path => !path.endsWith('.map') });
await copyFile(join(root, 'desktop', 'server-entry.mjs'), join(service, 'desktop-entry.mjs'));
await copyFile(join(root, 'server', 'runtime-home.cjs'), join(service, 'runtime-home.cjs'));
await copyFile(join(root, 'server', 'local-resources.cjs'), join(service, 'local-resources.cjs'));
await copyFile(process.execPath, join(runtime, 'node.exe'));
// Package installation must also work on computers without Node/npm installed.
await clean(join(runtime,'node_modules','npm'));
await cp(join(dirname(process.execPath),'node_modules','npm'),join(runtime,'node_modules','npm'),{recursive:true});
await copyFile(join(dirname(process.execPath),'npm.cmd'),join(runtime,'npm.cmd'));
await writeFile(join(service,'pi-runtime.json'),JSON.stringify(await verifyPi(service),null,2));
await import('./prepare-executor-tools.mjs');
await writeFile(join(runtime, 'version.txt'), `${process.version} (${process.platform}-${process.arch})\n`);
// Ship the exact Node release's third-party license notices beside its binary.
if (!await stat(join(runtime, 'LICENSE.txt')).catch(() => false) || previous !== hash) {
  const response = await fetch(`https://raw.githubusercontent.com/nodejs/node/${process.version}/LICENSE`, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`Cannot obtain Node license: ${response.status}`);
  await writeFile(join(runtime, 'LICENSE.txt'), await response.text());
}
const requireServer = createRequire(join(root, 'server', 'package.json'));
const { createCanvas, loadImage } = requireServer('@napi-rs/canvas');
const svg = await readFile(join(root, 'web', 'public', 'brand', 'zelos-mark.svg'));
const mark = await loadImage(Buffer.from(svg.toString().replace('<svg ', '<svg width="512" height="512" ')));
const sizes = [16, 24, 32, 48, 64, 128, 256];
const pngs = sizes.map(size => {
  const canvas = createCanvas(size, size);
  canvas.getContext('2d').drawImage(mark, 0, 0, size, size);
  return canvas.toBuffer('image/png');
});
// ICO permits PNG-compressed images, avoiding a second graphics dependency.
const header = Buffer.alloc(6 + sizes.length * 16);
header.writeUInt16LE(1, 2); header.writeUInt16LE(sizes.length, 4);
let offset = header.length;
sizes.forEach((size, index) => {
  const at = 6 + index * 16;
  header[at] = size === 256 ? 0 : size; header[at + 1] = header[at];
  header.writeUInt16LE(1, at + 4); header.writeUInt16LE(32, at + 6);
  header.writeUInt32LE(pngs[index].length, at + 8); header.writeUInt32LE(offset, at + 12);
  offset += pngs[index].length;
});
await writeFile(join(assets, 'icon.ico'), Buffer.concat([header, ...pngs]));
await writeFile(join(assets, 'icon.png'), pngs.at(-1));
console.log(`Desktop staging prepared with ${process.version}. No source .env or user data is included.`);
