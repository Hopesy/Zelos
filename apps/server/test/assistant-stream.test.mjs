import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, isAbsolute } from 'node:path';

test('assistant activity resumes over real HTTP and closes when its login is revoked', { timeout: 45000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'zelos-assistant-stream-'));
  Object.assign(process.env, { DATA_DIR: root, DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true', PI_OFFLINE: '1' });
  const { createApp } = await import('../dist/app.js');
  const { Database } = await import('../dist/database.js');
  const { AssistantStore } = await import('../dist/assistant-store.js');
  const app = await createApp(true), db = app.get(Database), store = app.get(AssistantStore);
  const connections = new Set();
  try {
    await app.listen(0, '127.0.0.1');
    const http = app.getHttpAdapter().getInstance(), origin = await app.getUrl();
    const register = async email => {
      const response = await http.inject({ method: 'POST', url: '/api/auth/register', payload: { email, name: 'Stream fixture', password: randomUUID() } });
      assert.equal(response.statusCode, 201, response.body);
      const assistant = await store.initialize(response.json().id);
      await db.query("UPDATE assistants SET state='paused' WHERE id=$1", [assistant.id]);
      return { assistant, cookie: response.cookies.map(c => `${c.name}=${c.value}`).join('; ') };
    };
    const owner = await register('stream-owner@fixture.test'), stranger = await register('stream-stranger@fixture.test');
    const append = async (account, count) => {
      const rows = [];
      await db.transaction(async tx => {
        for (let i = 0; i < count; i++) rows.push((await tx.query(`INSERT INTO assistant_events
          (id,assistant_id,source_key,kind,payload,authorization_version) VALUES($1,$2,$1,'stream_fixture','{}',1) RETURNING sequence`,
          [randomUUID(), account.assistant.id])).rows[0]);
      });
      return rows.map(row => Number(row.sequence));
    };
    const open = async (account, cursor, header = false) => {
      const controller = new AbortController(); connections.add(controller);
      const response = await fetch(`${origin}/api/assistant/events${header ? '' : `?after=${cursor}`}`, {
        headers: { cookie: account.cookie, ...(header ? { 'last-event-id': String(cursor) } : {}) },
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]),
      });
      assert.equal(response.status, 200);
      assert.match(response.headers.get('content-type'), /text\/event-stream/);
      const reader = response.body.getReader(), decoder = new TextDecoder();
      let pending = '';
      const read = async () => {
        while (true) {
          const boundary = pending.indexOf('\n\n');
          if (boundary >= 0) {
            const frame = pending.slice(0, boundary); pending = pending.slice(boundary + 2);
            if (!frame.includes('event: activity')) continue;
            return Number(frame.match(/^id: (\d+)$/m)[1]);
          }
          const chunk = await reader.read(); if (chunk.done) return null;
          pending += decoder.decode(chunk.value, { stream: true });
        }
      };
      return { read, close() { controller.abort(); connections.delete(controller); } };
    };
    const expected = await append(owner, 105);
    await append(stranger, 4);
    await t.test('a disconnect resumes past the saved cursor through more than one server batch', async () => {
      let stream = await open(owner, 0);
      const first = [];
      for (let i = 0; i < 37; i++) first.push(await stream.read());
      stream.close(); assert.deepEqual(first, expected.slice(0, 37));
      stream = await open(owner, first.at(-1), true);
      const rest = [];
      for (let i = 37; i < expected.length; i++) rest.push(await stream.read());
      assert.deepEqual(rest, expected.slice(37));
      const [next] = await append(owner, 1);
      assert.equal(await stream.read(), next, 'foreign events are never returned between owned events');
      stream.close();
    });
    await t.test('invalid cursors and anonymous requests are rejected before opening a stream', async () => {
      for (const cursor of ['-1', '1.5', 'NaN', '9007199254740992']) {
        const response = await fetch(`${origin}/api/assistant/events?after=${cursor}`, { headers: { cookie: owner.cookie } });
        assert.equal(response.status, 400); await response.arrayBuffer();
      }
      const response = await fetch(`${origin}/api/assistant/events`);
      assert.equal(response.status, 401); await response.arrayBuffer();
    });
    await t.test('logout closes an already open stream while keeping the assistant identity', async () => {
      const last = Number((await db.one('SELECT max(sequence) AS last FROM assistant_events')).last);
      const stream = await open(owner, last);
      const logout = await http.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie: owner.cookie } });
      assert.equal(logout.statusCode, 201, logout.body);
      assert.equal(await stream.read(), null);
      assert.equal((await store.get(owner.assistant.owner_id)).id, owner.assistant.id);
      stream.close();
    });
  } finally {
    for (const controller of connections) controller.abort();
    await app.close();
    const within = relative(tmpdir(), root);
    assert.ok(within.startsWith('zelos-assistant-stream-') && !isAbsolute(within) && !within.startsWith('..'));
    await rm(root, { recursive: true, force: true });
  }
});
