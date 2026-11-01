import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, stat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { pruneContainer } from '../../scripts/prune-container.mjs';

test('container dedup preserves distinct peer resolution, executable modes and runtime TS resources', async t => {
  const root = await mkdtemp(join(tmpdir(), 'zelos-prune-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const write = async (name, data, mode) => { const path = join(root, name); await mkdir(join(path, '..'), { recursive: true }); await writeFile(path, data, { mode }); };
  await write('package.json', JSON.stringify({ name: '@zelos/prune-test' }));
  for (const [parent, version] of [['first', '1'], ['second', '2']]) {
    await write(`node_modules/${parent}/index.cjs`, "module.exports = require('peer')");
    await write(`node_modules/${parent}/node_modules/peer/index.js`, `module.exports = '${version}'`);
    await write(`node_modules/${parent}/index.d.ts`, 'export declare const value: string;');
    await write(`node_modules/${parent}/runtime.ts`, 'export const run = () => 42;');
    await write(`node_modules/${parent}/LICENSE`, 'License retained');
  }
  await write('node_modules/demo/bin', 'same bytes', 0o755);
  await write('node_modules/demo/data', 'same bytes', 0o644);
  await write('node_modules/pi-web-access/pi-web-fetch-demo.mp4', 'demo only');
  const result = await pruneContainer(root), require = createRequire(join(root, 'package.json'));
  assert.equal(require('first/index.cjs'), '1'); assert.equal(require('second/index.cjs'), '2');
  const first = await stat(join(root, 'node_modules/first/index.cjs')), second = await stat(join(root, 'node_modules/second/index.cjs'));
  assert.equal(first.ino, second.ino);
  assert.notEqual(await import(pathToFileURL(join(root, 'node_modules/first/index.cjs')).href), await import(pathToFileURL(join(root, 'node_modules/second/index.cjs')).href));
  if (process.platform !== 'win32') assert.notEqual((await stat(join(root, 'node_modules/demo/bin'))).ino, (await stat(join(root, 'node_modules/demo/data'))).ino);
  await assert.rejects(readFile(join(root, 'node_modules/first/index.d.ts')), { code: 'ENOENT' });
  await assert.rejects(readFile(join(root, 'node_modules/pi-web-access/pi-web-fetch-demo.mp4')), { code: 'ENOENT' });
  assert.match(await readFile(join(root, 'node_modules/second/runtime.ts'), 'utf8'), /run/);
  assert.equal(await readFile(join(root, 'node_modules/first/LICENSE'), 'utf8'), 'License retained');
  assert.equal(result.removedFiles, 3); assert.ok(result.sharedBytes > 0);
});
