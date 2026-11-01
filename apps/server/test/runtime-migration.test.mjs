import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import runtime from '../runtime-home.cjs';

test('relocating a real database retains accounts, encrypted model credentials, history and file paths', { timeout: 60000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'zelos-migrate-db-')), home = join(root, 'home'), source = join(root, 'legacy');
  t.after(() => rm(root, { recursive: true, force: true }));
  Object.assign(process.env, { ZELOS_HOME: home, DATA_DIR: source, NODE_ENV: 'test', DATABASE_URL: '' });
  const { Config } = await import('../dist/config.js'), { Database } = await import('../dist/database.js');
  const { LocalSnapshots } = await import('../dist/executor/snapshots.js');
  // This fixture exercises the v1 relocation reader; fresh homes now use SQLite.
  await mkdir(join(source,'postgres'),{recursive:true});
  const oldConfig = new Config(), old = new Database(oldConfig); await old.onModuleInit();
  const user = randomUUID(), task = randomUUID(), file = randomUUID();
  const session = join(source, 'runtime', 'history.jsonl'), artifact = join(source, 'uploads', 'example.txt');
  await mkdir(join(source, 'runtime'), { recursive: true }); await mkdir(join(source, 'uploads'), { recursive: true });
  await writeFile(artifact, 'original artifact');
  const body = JSON.stringify({ type: 'message', message: { content: 'Keep text ' + source } });
  const previewHash = await new LocalSnapshots(join(source, 'project-preview-cache')).put(task, join(source, 'workspaces', user, task), 'site/index.html', Buffer.from('<h1>Historical preview</h1>'));
  await writeFile(session, JSON.stringify({ type: 'session', cwd: join(source, 'workspaces', task) }) + '\n' + body + '\n');
  try {
    await old.query('INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,$3,$4)', [user, 'migration@example.test', 'User', 'hash']);
    await old.query('INSERT INTO models(user_id,provider,model,base_url,api_key) VALUES($1,$2,$3,$4,$5)', [user, 'openai-completions', 'fixture', 'https://example.test', oldConfig.encrypt('fixture-secret')]);
    await old.query('INSERT INTO tasks(id,owner_id,title,prompt,status,session_path) VALUES($1,$2,$3,$4,$5,$6)', [task, user, 'Task', 'Prompt', 'completed', session]);
    await old.query('INSERT INTO files(id,owner_id,name,path,size) VALUES($1,$2,$3,$4,$5)', [file, user, 'example.txt', artifact, 17]);
  } finally { await old.onApplicationShutdown(); }
  delete process.env.DATA_DIR;
  process.env.ZELOS_MIGRATE_FROM = source;
  const effective = runtime.loadEnvironment(); runtime.migrateData(effective);
  const config = new Config(), db = new Database(config); await db.onModuleInit();
  try {
    assert.equal((await db.one('SELECT count(*) AS count FROM users')).count, 1);
    assert.equal(config.decrypt((await db.one('SELECT api_key FROM models')).api_key), 'fixture-secret');
    assert.equal((await db.one('SELECT session_path FROM tasks')).session_path, join(effective.dataDir, 'runtime', 'history.jsonl'));
    const stored = await db.one('SELECT path FROM files'); assert.equal(await readFile(stored.path, 'utf8'), 'original artifact');
    const transcript = await readFile(join(effective.dataDir, 'runtime', 'history.jsonl'), 'utf8');
    assert.equal(JSON.parse(transcript.split('\n')[0]).cwd, join(effective.dataDir, 'workspaces', task));
    assert.equal(transcript.split('\n')[1], body);
    assert.ok((await readFile(session, 'utf8')).includes(source.replaceAll('\\', '\\\\')));
    assert.equal(runtime.json(join(home, 'migration.json')).completed, true);
    const preview = await new LocalSnapshots(join(effective.dataDir, 'project-preview-cache')).get(task, join(effective.dataDir, 'workspaces', user, task), 'site/index.html', previewHash);
    assert.equal(preview.toString(), '<h1>Historical preview</h1>');
  } finally { await db.onApplicationShutdown(); }
});
