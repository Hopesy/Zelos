import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { createRequire } from 'node:module';
const { prepareFile, performFileAction, cleanName } = createRequire(import.meta.url)('../../desktop/main/file-actions.cjs');
test('desktop resolves exact local revisions and downloads cloud revisions before reveal', async () => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'zelos-file-bridge-')), id = randomUUID(), owner = randomUUID(), task = randomUUID(), bytes = Buffer.from('Snapshot version one');
  const contentHash = createHash('sha256').update(bytes).digest('hex'), path = join(dataRoot, 'data', 'workspaces', owner, task, 'report.txt');
  await mkdir(join(path, '..'), { recursive: true }); await writeFile(path, bytes);
  const meta = { name: 'report.txt', size: bytes.length, contentHash, workspacePath: `workspaces/${owner}/${task}/report.txt` };
  let downloads = 0;
  const fetch = async url => url.endsWith('/location') ? Response.json(meta) : (downloads++, new Response(bytes));
  try {
    const options = { id, dataRoot, origin: 'https://zelos.test', fetch, local: true };
    const local = await prepareFile(options); assert.equal(local.path, path); assert.equal(downloads, 0);
    await writeFile(path, 'a newer workspace revision');
    const historical = await prepareFile(options); assert.notEqual(historical.path, path); assert.equal(await readFile(historical.path, 'utf8'), bytes.toString());
    const cloud = await prepareFile({ ...options, local: false }); assert.equal(cloud.path, historical.path); assert.equal(downloads, 1);
    let revealed; await performFileAction({ action: 'reveal', prepared: cloud, shell: { showItemInFolder: p => { revealed = p; } } }); assert.equal(revealed, cloud.path);
    const target = join(dataRoot, 'saved.txt'); await performFileAction({ action: 'save', prepared: cloud, downloads: dataRoot, dialog: { showSaveDialog: async () => ({ canceled: false, filePath: target }) } }); assert.equal(await readFile(target, 'utf8'), bytes.toString());
    const cancelled = await performFileAction({ action: 'save', prepared: cloud, downloads: dataRoot, dialog: { showSaveDialog: async () => ({ canceled: true }) } }); assert.equal(cancelled.cancelled, true);
    await assert.rejects(prepareFile({ ...options, id: '../../unsafe' }));
    assert.equal(cleanName('../CON.txt').includes('/'), false); assert.equal(cleanName('CON.txt'), '_CON.txt');
    meta.contentHash = 'bad'; await assert.rejects(prepareFile({ ...options, id: randomUUID(), local: false }), /校验失败/);
  } finally { await rm(dataRoot, { recursive: true, force: true }); }
});
