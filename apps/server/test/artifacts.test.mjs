import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

test('artifact paths, immutable versions, authenticated workspace access and revocable public snapshots', { timeout: 60000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'zelos-artifacts-'));
  Object.assign(process.env, { DATA_DIR: dir, DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true', AGENT_MODEL: '', AGENT_API_KEY: '', PUBLIC_APP_URL: 'https://zelos.example.test' });
  const { createApp } = await import('../dist/app.js'), { Database } = await import('../dist/database.js'), { FilesService } = await import('../dist/files.js');
  const app = await createApp(true), api = app.getHttpAdapter().getInstance(), db = app.get(Database), files = app.get(FilesService);
  let closed = false;
  const req = async (url, cookie = '', method = 'GET', payload) => { const r = await api.inject({ url: '/api' + url, method, payload, headers: cookie ? { cookie } : {} }); return { status: r.statusCode, data: (() => { try { return r.json(); } catch { return r.body; } })(), headers: r.headers }; };
  try {
    const owner = await req('/auth/register', '', 'POST', { email: 'owner@artifacts.test', password: randomUUID(), name: 'Owner' });
    const other = await req('/auth/register', '', 'POST', { email: 'other@artifacts.test', password: randomUUID(), name: 'Other' });
    const cookie = owner.headers['set-cookie'].split(';')[0], otherCookie = other.headers['set-cookie'].split(';')[0], taskId = randomUUID();
    await db.query("INSERT INTO tasks(id,owner_id,title,prompt,status) VALUES($1,$2,'成果验收','fixture','completed')", [taskId, owner.data.id]);
    let first, latest;
    await t.test('relative paths distinguish same names and concurrent versions retain all snapshots', async () => {
      first = await files.put(owner.data.id, 'src/Button.cs', Buffer.from('public class Before {}'), { taskId, kind: 'artifact' });
      latest = await files.put(owner.data.id, 'src/Button.cs', Buffer.from('public class After {}'), { taskId, kind: 'artifact' });
      const another = await files.put(owner.data.id, 'tests/Button.cs', Buffer.from('public class Test {}'), { taskId, kind: 'artifact' });
      assert.equal(first.relative_path, 'src/Button.cs'); assert.equal(first.version, 1); assert.equal(latest.version, 2);
      assert.equal(first.artifact_key, latest.artifact_key); assert.notEqual(first.artifact_key, another.artifact_key);
      assert.equal((await req(`/files/${first.id}/content`, cookie)).data.content, 'public class Before {}');
      assert.equal((await req(`/tasks/${taskId}`, cookie)).data.files[0].relative_path, 'src/Button.cs');
      const versions = await Promise.all([3, 4].map(n => files.put(owner.data.id, 'src/Button.cs', Buffer.from(String(n)), { taskId, kind: 'artifact' })));
      assert.deepEqual(versions.map(f => f.version).sort(), [3, 4]);
    });
    await t.test('opening share settings has no publication side effects; explicit publish is required', async () => {
      assert.equal((await req(`/files/${first.id}/shares`, cookie)).data.shares.length, 0);
      assert.equal((await req(`/files/${first.id}/shares`, cookie, 'POST', { days: 7 })).status, 400);
      assert.equal((await req(`/files/${first.id}/shares`, otherCookie, 'POST', { days: 7, publish: true })).status, 404);
      assert.equal((await req(`/files/${first.id}/location`, otherCookie)).status, 404);
      assert.equal((await req(`/files/${first.id}/location`)).status, 401);
    });
    await t.test('anonymous reader receives only the selected snapshot; revocation and expiry apply to every endpoint', async () => {
      const shared = await req(`/files/${first.id}/shares`, cookie, 'POST', { days: 7, publish: true }); assert.equal(shared.status, 201);
      const token = shared.data.url.split('/').pop(), meta = await req(`/shared/${token}`);
      assert.equal(meta.status, 200); assert.equal(meta.data.name, 'Button.cs'); assert.equal(meta.data.version, 1);
      for (const key of ['owner_id', 'task_id', 'path', 'token_hash', 'file_id']) assert.equal(key in meta.data, false);
      assert.equal((await req(`/shared/${token}/content`)).data.content, 'public class Before {}');
      assert.equal((await req(`/shared/${token}/download`)).data, 'public class Before {}');
      assert.equal((await req(`/artifact-shares/${shared.data.id}`, otherCookie, 'DELETE')).status, 404);
      assert.equal((await req(`/artifact-shares/${shared.data.id}`, cookie, 'DELETE')).status, 200);
      for (const action of ['', '/content', '/download', '/preview']) assert.equal((await req(`/shared/${token}${action}`)).status, 410);
      const expiring = await req(`/files/${latest.id}/shares`, cookie, 'POST', { days: 1, publish: true });
      await db.query("UPDATE artifact_shares SET expires=now()-interval '1 second' WHERE id=$1", [expiring.data.id]);
      assert.equal((await req('/shared/' + expiring.data.url.split('/').pop())).status, 410);
      assert.equal((await req('/shared/not-a-real-token')).status, 404);
    });
    await t.test('local-only sharing stays unavailable instead of returning localhost links', async () => {
      process.env.PUBLIC_APP_URL = 'http://127.0.0.1:3100';
      assert.equal((await req(`/files/${first.id}/shares`, cookie)).data.available, false);
      assert.equal((await req(`/files/${first.id}/shares`, cookie, 'POST', { days: 7, publish: true })).status, 400);
    });
    await t.test('workspace tree and snapshots are authenticated, bounded, read-only to files and reject traversal', async () => {
      const {taskWorkspaceRoot}=await import('../dist/workspace-catalog.js');
      const root = taskWorkspaceRoot(dir,{id:taskId,owner_id:owner.data.id});
      await mkdir(join(root, 'src'), { recursive: true }); await writeFile(join(root, 'src', 'MainWindow.xaml'), '<Window Title="Zelos"/>');
      const tree = await req(`/tasks/${taskId}/workspace-files`, cookie); assert.equal(tree.status, 200); assert.ok(tree.data.entries.some(e => e.path === 'src/MainWindow.xaml'));
      assert.equal((await req(`/tasks/${taskId}/workspace-files`, otherCookie)).status, 404);
      const snap = await req(`/tasks/${taskId}/workspace-files`, cookie, 'POST', { path: 'src/MainWindow.xaml' }); assert.equal(snap.status, 201);
      assert.equal((await req(`/files/${snap.data.id}/content`, cookie)).data.content, '<Window Title="Zelos"/>');
      const again = await req(`/tasks/${taskId}/workspace-files`, cookie, 'POST', { path: 'src/MainWindow.xaml' }); assert.equal(again.data.id, snap.data.id);
      await writeFile(join(root,'src','MainWindow.xaml'),'revision B');
      const second = await req(`/tasks/${taskId}/workspace-files`,cookie,'POST',{path:'src/MainWindow.xaml'});
      await writeFile(join(root,'src','MainWindow.xaml'),'<Window Title="Zelos"/>');
      const restored = await req(`/tasks/${taskId}/workspace-files`,cookie,'POST',{path:'src/MainWindow.xaml'});
      assert.deepEqual([snap.data.version,second.data.version,restored.data.version],[1,2,3]);
      assert.notEqual(restored.data.id,snap.data.id);
      assert.ok((await req(`/tasks/${taskId}/workspace-files`, cookie, 'POST', { path: '../outside.txt' })).status >= 400);
      process.env.NODE_ENV = 'desktop';
      const location = await req(`/files/${snap.data.id}/location`, cookie); assert.ok(location.data.workspacePath.endsWith('src/MainWindow.xaml'));
      await writeFile(join(root, 'src', 'MainWindow.xaml'), 'changed'); assert.equal((await req(`/files/${snap.data.id}/location`, cookie)).data.workspacePath, null);
      process.env.NODE_ENV = 'test';
    });
    await t.test('offline backup restores active share snapshots and revoked records under the new data root', async () => {
      process.env.PUBLIC_APP_URL = 'https://zelos.example.test';
      const shared = await req(`/files/${first.id}/shares`, cookie, 'POST', { days: 7, publish: true });
      assert.equal(shared.status, 201);
      const { DeviceExecution } = await import('../dist/device-execution.js');
      const devices = app.get(DeviceExecution), localWorkspace = randomUUID();
      const device = await devices.register(owner.data.id, { name: 'backup-device', platform: 'win32' });
      await devices.bind(owner.data.id, device.id, { id: localWorkspace, name: 'local metadata only' });
      const localTask = { id: taskId, owner_id: owner.data.id, workspace_id: localWorkspace };
      const metadata = { path: 'private.txt', name: 'private.txt', size: 9, hash: 'a'.repeat(64) };
      const firstLocal = await files.registerLocal(localTask, metadata);
      const secondLocal = await files.registerLocal(localTask, { ...metadata, hash: 'b'.repeat(64) });
      const local = await files.registerLocal(localTask, metadata);
      assert.deepEqual([firstLocal.version, secondLocal.version, local.version], [1, 2, 3]);
      assert.equal((await files.registerLocal(localTask, metadata)).id, local.id);
      await app.close(); closed = true;
      const { createBackup, restoreBackup } = await import('../dist/backup.js');
      const passphrase = 'Artifact-backup-test-passphrase', backup = await createBackup(dir, '', passphrase);
      const restored = await mkdtemp(join(tmpdir(), 'zelos-artifact-restore-'));
      process.env.DATA_DIR = restored;
      try {
        await restoreBackup(backup, passphrase, restored, '');
        const second = await createApp(true);
        try {
          const response = await second.getHttpAdapter().getInstance().inject({ url: '/api/shared/' + shared.data.url.split('/').pop() + '/content' });
          assert.equal(response.statusCode, 200); assert.equal(response.json().content, 'public class Before {}');
          const row = await second.get(Database).one('SELECT path FROM artifact_shares WHERE id=$1', [shared.data.id]); assert.ok(row.path.startsWith(restored));
          const restoredLocal = await second.get(Database).one('SELECT path,device_id,execution_workspace_id FROM files WHERE id=$1', [local.id]);
          assert.equal(restoredLocal.path, ''); assert.equal(restoredLocal.device_id, device.id); assert.equal(restoredLocal.execution_workspace_id, localWorkspace);
        } finally { await second.close(); }
      } finally { await rm(restored, { recursive: true, force: true }); }
    });
  } finally { if (!closed) await app.close(); await rm(dir, { recursive: true, force: true }); }
});
