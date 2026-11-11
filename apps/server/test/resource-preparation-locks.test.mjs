import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, lstat, rm } from 'node:fs/promises';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { preparationLock } from '../src/resource-preparation.mjs';

test('independent resources in the same cache retain independent lock ownership', async () => {
  const temporary = process.env.ZELOS_TEST_TEMP ? join(process.env.ZELOS_TEST_TEMP, 'locks') : fileURLToPath(new URL('../../../.Zelos-temp/resource-locks/', import.meta.url));
  await mkdir(temporary, { recursive: true });
  const root = await mkdtemp(join(temporary, 'run-')), first = join(root, 'first.lock'), second = join(root, 'second.lock');
  let unlockFirst, unlockSecond;
  try {
    unlockFirst = await preparationLock(root, first);
    unlockSecond = await preparationLock(root, second);
    await unlockFirst(); unlockFirst = null;
    assert.equal(await lstat(first).catch(error => { if (error.code === 'ENOENT') return null; throw error; }), null);
    assert.ok((await lstat(second)).isDirectory());
    await unlockSecond(); unlockSecond = null;
    assert.equal(await lstat(second).catch(error => { if (error.code === 'ENOENT') return null; throw error; }), null);
  } finally {
    await Promise.allSettled([unlockFirst?.(), unlockSecond?.()]);
    const rel = relative(resolve(temporary), resolve(root)); assert.ok(rel && !rel.startsWith('..') && !isAbsolute(rel));
    await rm(root, { recursive: true, force: true });
  }
});
