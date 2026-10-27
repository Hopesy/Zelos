import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import { prepareDesktopShell } from '../../scripts/prepare-desktop-shell.mjs';

test('Windows desktop shell boots outside checkout and repairs a corrupt ICU runtime', { skip: process.platform !== 'win32', timeout: 60000 }, async () => {
  const runtimeRoot = await mkdtemp(join(tmpdir(), 'zelos-shell-test-'));
  const version = createRequire(new URL('../../apps/desktop/package.json', import.meta.url))('electron/package.json').version;
  try {
    const exe = await prepareDesktopShell({ runtimeRoot });
    assert.ok(relative(resolve(runtimeRoot), exe).endsWith('Zelos.exe'));
    const run = () => promisify(execFile)(exe, ['--version'], { windowsHide: true, timeout: 10000,
      env: Object.fromEntries(Object.entries(process.env).filter(([name]) => !['ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS'].includes(name))) });
    assert.equal((await run()).stdout.trim(), 'v' + version);
    assert.equal(await prepareDesktopShell({ runtimeRoot }), exe);
    await writeFile(join(dirname(exe), 'icudtl.dat'), 'corrupt runtime');
    assert.equal(await prepareDesktopShell({ runtimeRoot }), exe);
    assert.equal((await run()).stdout.trim(), 'v' + version);
  } finally {
    assert.ok(relative(resolve(tmpdir()), runtimeRoot).startsWith('zelos-shell-test-'));
    await rm(runtimeRoot, { recursive: true, force: true, maxRetries: 3 });
  }
});
