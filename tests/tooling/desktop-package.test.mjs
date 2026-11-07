import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, relative } from 'node:path';
import yaml from 'js-yaml';
import { createHash } from 'node:crypto';
import { verifyDesktopPayload, sameGeneratedCommandShim } from '../../scripts/desktop-package.mjs';
import { verifyDesktopFootprint } from '../../scripts/desktop-footprint.mjs';

test('desktop source requires are closed over the packaged application manifest', async () => {
  const root = resolve(import.meta.dirname, '../..');
  const manifest = yaml.load(await readFile(join(root, 'apps/desktop/electron-builder.yml'), 'utf8'));
  const included = new Set(manifest.files);
  for (const file of included) {
    if (!file.endsWith('.cjs')) continue;
    const source = await readFile(join(root, file), 'utf8');
    for (const match of source.matchAll(/require\(['"](\.{1,2}\/[^'"]+)['"]\)/g)) {
      const target = relative(root, resolve(root, dirname(file), match[1])).replaceAll('\\', '/');
      assert.ok(included.has(target), `${file} needs ${target} in electron-builder.yml`);
    }
  }
});

test('desktop size budgets count all shipped paths and preserve runtime TypeScript while rejecting development payload', () => {
  const budget = { schema: 1, maxPayloadMiB: 4, maxPayloadFiles: 4, maxInstallerMiB: 2, maxServiceDependenciesMiB: 2 };
  const payload = [{ path: 'Zelos.exe', bytes: 1024 ** 2 }, { path: 'resources/service/node_modules/plugin/runtime.ts', bytes: 1024 ** 2 }];
  const result = verifyDesktopFootprint(payload, { bytes: 1024 ** 2 }, budget);
  assert.equal(result.payloadBytes, 2 * 1024 ** 2); assert.equal(result.groups.serviceDependencies.bytes, 1024 ** 2);
  assert.throws(() => verifyDesktopFootprint(payload, { bytes: 3 * 1024 ** 2 }, budget), /installer exceeds/);
  assert.throws(() => verifyDesktopFootprint([...payload, payload[0], payload[0], payload[0]], null, budget), /payload exceeds/);
  assert.throws(() => verifyDesktopFootprint(payload, null, { ...budget, maxPayloadFiles: 1 }), /files/);
  assert.throws(() => verifyDesktopFootprint(payload, null, { ...budget, maxServiceDependenciesMiB: 0.5 }), /dependencies exceed/);
  assert.throws(() => verifyDesktopFootprint(payload, null, { ...budget, maxInstallerMiB: NaN }), /Invalid desktop budget/);
  for (const name of ['types.d.ts', 'types.d.mts', 'types.d.cts', 'index.js.map', 'build.tsbuildinfo', 'pi-web-access/pi-web-fetch-demo.mp4'])
    assert.throws(() => verifyDesktopFootprint([...payload, { path: 'resources/service/node_modules/' + name, bytes: 1 }], null, budget), /Unpruned/);
});

test('relocated npm shell shims retain identical executable text', () => {
  const script = '#!/bin/sh\nexec node "$basedir/../tool/index.js" "$@"\n';
  const source = script + '# cmd-shim-target=C:/source/node_modules/tool/index.js\n';
  const packed = script + '# cmd-shim-target=C:/release/node_modules/tool/index.js\n';
  assert.equal(sameGeneratedCommandShim(source, packed), true);
  assert.equal(sameGeneratedCommandShim(source, packed.replace('exec node', 'exec other')), false);
  assert.equal(sameGeneratedCommandShim('binary', 'binary'), false);
});

test('installed package verification detects missing, truncated and same-size corrupted files', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-package-test-'));
  const exe = join(directory, 'Zelos.exe'), manifest = join(directory, 'package.json');
  const content = Buffer.from('verified package bytes');
  try {
    await writeFile(manifest, JSON.stringify({ schema: 1, payload: [{ path: 'Zelos.exe', bytes: content.length, sha256: createHash('sha256').update(content).digest('hex') }] }));
    await writeFile(exe, content);
    await verifyDesktopPayload(exe, manifest);
    await writeFile(exe, Buffer.alloc(content.length, 1));
    await assert.rejects(verifyDesktopPayload(exe, manifest), /checksum mismatch/);
    await writeFile(exe, content.subarray(1));
    await assert.rejects(verifyDesktopPayload(exe, manifest), /size mismatch/);
    await rm(exe);
    await assert.rejects(verifyDesktopPayload(exe, manifest), /ENOENT/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('package verification rejects paths outside the installation before reading files', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-package-test-'));
  const manifest = join(directory, 'package.json');
  try {
    for (const path of ['../outside', '/absolute', 'C:/absolute', 'dir\\outside', 'dir/../outside']) {
      await writeFile(manifest, JSON.stringify({ schema: 1, payload: [{ path, bytes: 1, sha256: 'x' }] }));
      await assert.rejects(verifyDesktopPayload(join(directory, 'Zelos.exe'), manifest), /Invalid manifest path/);
    }
  } finally { await rm(directory, { recursive: true, force: true }); }
});
