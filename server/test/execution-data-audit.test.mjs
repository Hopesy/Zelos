import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, chmod, symlink, link, unlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve, isAbsolute } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { auditExecutionData } from '../dist/execution-data-audit.mjs';

test('offline execution audit rejects unsafe existing data without modifying it', { skip: process.platform !== 'linux' }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'zelos-data-audit-'));
  try {
    await mkdir(join(root, 'workspaces', 'account', 'task'), { recursive: true });
    await writeFile(join(root, 'database-secret'), 'private-data');
    const task = join(root, 'workspaces', 'account', 'task'), file = join(task, 'plain.txt');
    await writeFile(file, 'hello');
    assert.deepEqual(await auditExecutionData(root), { directories: 3, files: 1, bytes: 5 });
    const unsafe = join(task, 'unsafe');
    await symlink(join(root, 'database-secret'), unsafe);
    await assert.rejects(auditExecutionData(root), /Unsafe execution data entry/); await unlink(unsafe);
    await link(join(root, 'database-secret'), unsafe);
    await assert.rejects(auditExecutionData(root), /Unsafe execution data entry/); await unlink(unsafe);
    await promisify(execFile)('mkfifo', [unsafe]);
    await assert.rejects(auditExecutionData(root), /Unsafe execution data entry/); await unlink(unsafe);
    await symlink(task, join(root, 'plugins'));
    await assert.rejects(auditExecutionData(root), /Unsafe execution data entry/); await unlink(join(root, 'plugins'));
    await chmod(root, 0o750); await assert.rejects(auditExecutionData(root), /0700/); await chmod(root, 0o700);
    assert.equal((await auditExecutionData(root)).files, 1);
    assert.equal(await readFile(join(root, 'database-secret'), 'utf8'), 'private-data');
    assert.equal(await readFile(file, 'utf8'), 'hello');
  } finally {
    const scoped = relative(resolve(tmpdir()), resolve(root));
    assert.ok(scoped.startsWith('zelos-data-audit-') && !isAbsolute(scoped) && !scoped.startsWith('..'));
    await rm(root, { recursive: true, force: true });
  }
});
