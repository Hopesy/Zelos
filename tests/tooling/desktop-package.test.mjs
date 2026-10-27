import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { verifyDesktopPayload, sameGeneratedCommandShim } from '../../scripts/desktop-package.mjs';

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
