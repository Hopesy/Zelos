import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHmac } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve, isAbsolute } from 'node:path';

test('HTTP webhook raw bytes, hidden event inputs and schema compatibility boundaries', { timeout: 60000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'zelos-assistant-boundaries-'));
  Object.assign(process.env, { DATA_DIR: root, DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true', PI_OFFLINE: '1' });
  const { createApp } = await import('../dist/app.js');
  const { Database } = await import('../dist/database.js');
  const { Config } = await import('../dist/config.js');
  const { AssistantStore } = await import('../dist/assistant-store.js');
  const { TasksService } = await import('../dist/tasks.js');
  let app = await createApp(true);
  const db = app.get(Database), http = app.getHttpAdapter().getInstance();
  let reopened;
  try {
    const registration = await http.inject({ method: 'POST', url: '/api/auth/register', payload: { email: 'boundaries@fixture.test', name: 'Boundaries', password: randomUUID() } });
    assert.equal(registration.statusCode, 201);
    const owner = registration.json().id;
    const cookie = registration.cookies.map(c => c.name + '=' + c.value).join('; ');
    const store = app.get(AssistantStore), assistant = await store.initialize(owner);
    const goal = await store.work.save(owner, 'http-goal', { title: 'Release changes', goal: 'Watch the selected repository', criteria: 'Report releases' });

    await t.test('GitHub delivery validates the original HTTP bytes without a login cookie', async () => {
      const created = await http.inject({ method: 'POST', url: '/api/assistant/subscriptions', headers: { cookie }, payload: { name: 'HTTP source', provider: 'github', responsibilityId: goal.id, responsibilityVersion: goal.version, eventTypes: ['release'] } });
      assert.equal(created.statusCode, 201, created.body);
      const source = created.json();
      await db.query("UPDATE assistants SET state='paused' WHERE id=$1", [assistant.id]);
      const raw = '{ "action": "published", "repository": {"full_name":"fixture/repo"}, "release": {"tag_name":"v1", "body":"中文验收"} }';
      const headers = { 'content-type': 'application/json', 'x-github-delivery': randomUUID(), 'x-github-event': 'release', 'x-hub-signature-256': 'sha256=' + createHmac('sha256', source.secret).update(raw).digest('hex') };
      const send = payload => http.inject({ method: 'POST', url: source.path, headers, payload });
      const first = await send(raw);
      assert.equal(first.statusCode, 201, first.body);
      assert.equal(first.json().duplicate, false);
      assert.equal((await send(raw)).json().duplicate, true);
      assert.equal((await send(raw + ' ')).statusCode, 401);
      assert.equal((await db.one("SELECT count(*)::int AS n FROM assistant_events WHERE assistant_id=$1 AND kind='external_event'", [assistant.id])).n, 1);
    });

    await t.test('internal events remain hidden and editing an instruction changes its native payload', async () => {
      const tasks = app.get(TasksService), id = assistant.main_task_id;
      const hiddenKey = randomUUID(), visibleKey = randomUUID();
      const input = (key, display, customType) => ({ key, prompt: 'Original requirement', mode: 'steer', version: 1, native: { kind: 'custom', content: { customType, display, content: 'Original requirement' }, options: { deliverAs: 'steer' } } });
      for (const data of [input(hiddenKey, false, 'assistant-event'), input(visibleKey, true, 'assistant-instruction')])
        await db.query("INSERT INTO events(task_id,type,data) VALUES($1,'agent_input',$2)", [id, JSON.stringify(data)]);
      const response = await http.inject({ method: 'GET', url: `/api/tasks/${id}/inputs`, headers: { cookie } });
      assert.equal(response.statusCode, 200);
      assert.deepEqual(response.json().items.map(i => i.key), [visibleKey]);
      await assert.rejects(tasks.changeInput(owner, id, hiddenKey, 1, { prompt: 'tampered', mode: 'followUp' }), /后台事件/);
      await tasks.changeInput(owner, id, visibleKey, 1, { prompt: 'Corrected requirement', mode: 'followUp' });
      const updated = (await tasks.inputs(owner, id)).items.find(i => i.key === visibleKey);
      assert.equal(updated.prompt, 'Corrected requirement');
      assert.equal(updated.native.content.content, 'Corrected requirement');
      assert.equal(updated.native.options.deliverAs, 'followUp');
      assert.equal(updated.version, 2);
    });

    await t.test('a future schema refuses startup and releases the database lock', async () => {
      await db.query('UPDATE harness_schema SET version=2 WHERE id=1');
      await app.close(); app = undefined;
      const rejected = new Database(new Config());
      await assert.rejects(rejected.onModuleInit(), /更新版本/);
      // Simulate opening the same files with a matching migration utility. The
      // rejected app must not retain its lock or mutate the future schema.
      const { localDatabase } = await import('../dist/local-database.mjs');
      const local = await localDatabase(root);
      try {
        assert.equal((await local.query('SELECT version FROM harness_schema WHERE id=1')).rows[0].version, 2);
        await local.query('UPDATE harness_schema SET version=1 WHERE id=1');
      } finally { await local.close(); }
      reopened = new Database(new Config()); await reopened.onModuleInit();
      assert.equal((await reopened.one('SELECT count(*)::int AS n FROM assistants')).n, 1);
    });
  } finally {
    await app?.close(); await reopened?.onApplicationShutdown();
    const within = relative(resolve(tmpdir()), root);
    assert.ok(within.startsWith('zelos-assistant-boundaries-') && !isAbsolute(within) && !within.startsWith('..'));
    await rm(root, { recursive: true, force: true });
  }
});
