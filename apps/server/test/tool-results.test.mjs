import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { createCanvas } from '@napi-rs/canvas';
import { Type } from 'typebox';
import { prepareToolResult } from '../dist/tool-results.js';
import { answerTitleRequest } from './helpers/model-title-fixture.mjs';

test('portable tool results preserve order and all JSON fields, remove credentials, and separate binaries', () => {
  const result = { content: [
    { type: 'text', text: 'before password=never-show\nprovider-secret' },
    { type: 'image', mimeType: 'image/png', data: 'aGVsbG8=' },
    { type: 'text', text: 'after' },
    { type: 'resource_link', uri: 'javascript:alert(1)' },
    { type: 'resource_link', uri: 'https://example.test/source', name: 'Source' },
    { type: 'resource', resource: { uri: 'test://binary', blob: 'aGVsbG8=', mimeType: 'application/octet-stream' } },
  ], structuredContent: { authorization: 'never-show', rows: Array.from({ length: 750 }, (_, index) => ({ index })) } };
  const stored = prepareToolResult(result, ['provider-secret']);
  assert.deepEqual(stored.parts.map(part => part.type), ['text', 'image', 'text', 'text', 'link', 'file']);
  assert.doesNotMatch(stored.raw, /never-show|provider-secret|aGVsbG8=/); assert.equal(stored.assets.length, 2);
  assert.equal(JSON.parse(stored.structured).rows.length, 750); assert.equal(result.structuredContent.authorization, 'never-show');
});

test('actual Pi tool results survive pagination, restart and access checks without enlarging SSE', { timeout: process.env.TOOL_RESULTS_UI ? 300000 : 90000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-tool-results-'));
  const canvas = createCanvas(400, 180), ctx = canvas.getContext('2d'); ctx.fillStyle = '#184edb'; ctx.fillRect(0, 0, 400, 180); ctx.fillStyle = '#fff'; ctx.font = '30px sans-serif'; ctx.fillText('Tool result', 30, 90);
  const png = canvas.toBuffer('image/png'), long = 'OUTPUT_START\n' + '0123456789 abcdefghijklmnopqrstuvwxyz\n'.repeat(5500) + '\nOUTPUT_END';
  const values = [
    { content: [{ type: 'text', text: '图片之前的说明' }, { type: 'image', mimeType: 'image/png', data: png.toString('base64') }, { type: 'text', text: '图片之后的说明' }], details: {}, structuredContent: { rows: Array.from({ length: 750 }, (_, index) => ({ index, text: '结构数据' })), apiKey: 'private-key' } },
    { content: [{ type: 'text', text: long + '\nfixture-result-secret' }], details: { fullOutputPath: '/never-open-untrusted-path' } },
    { content: [{ type: 'text', text: '工具返回明确错误，保留诊断内容\0' }], details: {}, isError: true },
  ];
  let calls = 0, control;
  const model = createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    if (answerTitleRequest(JSON.parse(raw), res)) return;
    const index = calls++, delta = index < values.length ? { role: 'assistant', tool_calls: [{ index: 0, id: 'result_' + index, type: 'function', function: { name: 'fetch_content', arguments: JSON.stringify({ mode: index }) } }] } : { role: 'assistant', content: '已核对工具返回的图片、文本和错误。' };
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end(`data: ${JSON.stringify({ id: randomUUID(), object: 'chat.completion.chunk', created: 1, model: 'fixture', choices: [{ index: 0, delta, finish_reason: delta.tool_calls ? 'tool_calls' : 'stop' }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise(done => model.listen(0, '127.0.0.1', done));
  Object.assign(process.env, { DATA_DIR: join(directory, 'data'), DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true', PI_OFFLINE: '1',
    AGENT_MODEL: 'fixture', AGENT_API_KEY: 'fixture-result-secret', AGENT_BASE_URL: `http://127.0.0.1:${model.address().port}/v1` });
  const { createApp } = await import('../dist/app.js'), { Database } = await import('../dist/database.js'), { ExtensionTools } = await import('../dist/extension-tools.js'), { ToolResults } = await import('../dist/tool-results.js');
  let app = await createApp(true), server = app.getHttpAdapter().getInstance(), db = app.get(Database), cookie;
  const api = async (method, path, payload, expected = 200, auth = cookie) => {
    const response = await server.inject({ method, url: '/api' + path, payload, headers: auth ? { cookie: auth } : {} });
    assert.equal(response.statusCode, expected, response.body.slice(0, 500)); return response;
  };
  const wait = async predicate => { for (let n = 0; n < 1000; n++) { const value = await predicate(); if (value) return value; await delay(20); } throw Error('Timed out'); };
  try {
    app.get(ExtensionTools).create = () => [{ name: 'fetch_content', label: '获取工具结果', description: 'fixture', parameters: Type.Object({ mode: Type.Integer() }), execute: async (_id, args, _signal, update) => { update?.({ content: [{ type: 'text', text: '正在读取结果' }], details: {} }); return values[args.mode]; } }];
    const registered = await api('POST', '/auth/register', { email: 'results@test.example', password: 'Result-test-2026', name: '工具结果' }, 201); cookie = registered.headers['set-cookie'].split(';')[0];
    const other = await api('POST', '/auth/register', { email: 'results-other@test.example', password: 'Result-test-2026', name: '其他用户' }, 201, ''), otherCookie = other.headers['set-cookie'].split(';')[0];
    const task = (await api('POST', '/tasks', { prompt: '读取工具结果' }, 201)).json();
    const done = await wait(async () => { const value = (await api('GET', '/tasks/' + task.id)).json(); return !['queued', 'running'].includes(value.status) && value; });
    assert.equal(done.status, 'completed', done.error);
    const ends = done.events.filter(event => event.type === 'tool_end'); assert.equal(ends.length, 3); assert.equal(ends[2].data.error, true);
    assert.match((await api('GET', ends[2].data.result.url)).json().parts[0].text, /\\u0000$/);
    const url = ends[0].data.result.url, textUrl = ends[1].data.result.url;
    await t.test('ordered text and images are separately authorized; structured data is not lost', async () => {
      const page = (await api('GET', url)).json(); assert.deepEqual(page.parts.map(part => part.type), ['text', 'image', 'text']); assert.equal(page.hasStructured, true);
      const image = await server.inject({ method: 'GET', url: page.parts[1].url, headers: { cookie } }); assert.equal(image.statusCode, 200); assert.deepEqual(image.rawPayload, png);
      await api('GET', url, undefined, 404, otherCookie); await api('GET', page.parts[1].url.slice(4), undefined, 404, otherCookie);
      const unauthenticated = await server.inject({ method: 'GET', url: page.parts[1].url }); assert.equal(unauthenticated.statusCode, 401);
      const raw = await api('GET', url + '/download?format=json'); assert.equal(JSON.parse(raw.body).structuredContent.rows.length, 750); assert.doesNotMatch(raw.body, /private-key/);
      assert.doesNotMatch(JSON.stringify(ends), new RegExp(png.toString('base64').slice(0, 60)));
    });
    await t.test('long output is recoverable through every page and download; arbitrary paths are never read', async () => {
      let offset = 0, text = '';
      do { const page = (await api('GET', textUrl + '?view=text&offset=' + offset)).json(); text += page.text; offset = page.nextOffset; } while (offset !== null);
      assert.equal(text, long + '\n[REDACTED]'); assert.equal((await api('GET', textUrl + '/download')).body, text);
      await api('GET', textUrl + '?offset=-1', undefined, 400);
      assert.ok(ends[1].data.output.truncated); assert.ok(JSON.stringify(ends[1]).length < 68000);
      const stored=await app.get(Database).one('SELECT call_id FROM tool_results WHERE id=$1',[url.split('/').at(-1)]);
      const duplicate = await app.get(ToolResults).save(task.id, ends[0].data.runId, stored.call_id, 'fetch_content', values[0], ['fixture-result-secret']); assert.equal(duplicate.url, url);
    });
    await app.close();
    const { createBackup, restoreBackup } = await import('../dist/backup.js');
    const archive = await createBackup(process.env.DATA_DIR, '', 'Tool-results-backup-2026');
    process.env.DATA_DIR = join(directory, 'restored');
    await restoreBackup(archive, 'Tool-results-backup-2026', process.env.DATA_DIR, '');
    app = await createApp(true); server = app.getHttpAdapter().getInstance(); db = app.get(Database);
    const login = await api('POST', '/auth/login', { email: 'results@test.example', password: 'Result-test-2026' }, 201, '');
    cookie = login.headers['set-cookie'].split(';')[0];
    assert.equal((await api('GET', url)).json().parts[0].text, '图片之前的说明');
    assert.match((await api('GET', textUrl + '/download')).body, /OUTPUT_END/);
    if (process.env.TOOL_RESULTS_UI === '1') {
      await app.listen(0, '127.0.0.1'); const origin = await app.getUrl(); let stop; const stopped = new Promise(done => stop = done);
      control = createServer((req, res) => { if (req.url === '/__fixture') { res.writeHead(302, { 'Set-Cookie': cookie + '; Path=/; HttpOnly; SameSite=Strict', location: origin + '/#/task/' + task.id }); res.end(); } else if (req.url === '/__stop') { res.end('ok'); stop(); } else { res.writeHead(404); res.end(); } });
      await new Promise(done => control.listen(0, '127.0.0.1', done)); const controlUrl = `http://127.0.0.1:${control.address().port}`;
      console.log(JSON.stringify({ origin, fixtureUrl: controlUrl + '/__fixture', controlUrl, taskId: task.id })); await stopped;
    }
    await api('DELETE', '/tasks/' + task.id); assert.equal(Number((await db.one('SELECT count(*) AS n FROM tool_results')).n), 0); assert.equal(Number((await db.one('SELECT count(*) AS n FROM tool_result_assets')).n), 0);
  } finally {
    if (control) { control.closeAllConnections(); await new Promise(done => control.close(done)); }
    await app.close(); model.closeAllConnections(); await new Promise(done => model.close(done));
    const inside = relative(resolve(tmpdir()), resolve(directory)); assert.ok(inside.startsWith('zelos-tool-results-') && !inside.startsWith('..') && !isAbsolute(inside));
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
});
