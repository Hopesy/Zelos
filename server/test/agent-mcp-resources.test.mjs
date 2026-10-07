import test from 'node:test';
import assert from 'node:assert/strict';
import { desktopMcpResources } from '../dist/agent-mcp-resources.js';
import { permissionScope } from '../dist/tool-permissions.js';

const server = { id: 'abc-123', name: 'Documents', version: 1, target: 'cloud', catalog: [], capabilities: { resources: {} } };
const key = 'z_abc123';
const invoke = (name, host, input = {}, signal) => desktopMcpResources({ name }, { servers: [server], ...host }).execute('call', input, signal);

test('resource discovery walks every page, filters app UI and preserves partial failures without hanging on repeated cursors', async () => {
  const calls = [], host = { servers: [server, { ...server, id: 'broken' }], request: async (selected, operation) => {
    calls.push([selected.id, operation]);
    if (selected.id === 'broken') throw Error('connection failed');
    return operation.cursor ? { resources: [{ uri: 'doc://second', name: 'second' }] }
      : { resources: [{ uri: 'doc://first', name: 'first', icons: [{ src: 'bad' }], _meta: { private: true } }, { uri: 'ui://only', name: 'UI' }], nextCursor: 'page-2' };
  } };
  const result = await invoke('list_mcp_resources', host);
  assert.deepEqual(result.structuredContent.resources, [{ uri: 'doc://first', name: 'first', server: key }, { uri: 'doc://second', name: 'second', server: key }]);
  assert.deepEqual(result.structuredContent.errors, [{ server: 'z_broken', error: 'connection failed' }]);
  assert.equal(calls.length, 3);
  const page = await invoke('list_mcp_resources', host, { server: key });
  assert.equal(page.structuredContent.nextCursor, 'page-2');
  await assert.rejects(invoke('list_mcp_resources', host, { cursor: 'page-2' }), /server/);
  await assert.rejects(invoke('read_mcp_resource', host, { server: 'foreign', uri: 'doc://first' }), /不存在/);
  let loops = 0;
  const loop = await invoke('list_mcp_resources', { request: async () => { loops++; return { resources: [], nextCursor: 'same' }; } });
  assert.equal(loops, 2); assert.match(loop.structuredContent.errors[0].error, /重复/);
});

test('text, decoded UTF-8, images and binary resources remain useful to models and scripts with owned downloadable files', async () => {
  const saved = [], image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jF9sAAAAASUVORK5CYII=';
  const result = await invoke('read_mcp_resource', {
    request: async () => ({ contents: [
      { uri: 'doc://text', text: '普通正文' },
      { uri: 'doc://encoded', blob: Buffer.from('编码正文').toString('base64'), mimeType: 'text/plain; charset=utf-8' },
      { uri: 'doc://host/picture.png', blob: image, mimeType: 'image/png' },
      { uri: 'file:///untrusted/../../report.bin', blob: Buffer.from([0, 1, 255]).toString('base64'), mimeType: 'application/octet-stream' },
    ] }),
    save: async (name, bytes) => { const file = { id: String(saved.length), name, size: bytes.length }; saved.push({ file, bytes }); return file; },
  }, { server: key, uri: 'doc://bundle' });
  assert.match(result.content.filter(p => p.type === 'text').map(p => p.text).join('\n'), /普通正文.*编码正文/s);
  assert.equal(result.content.find(p => p.type === 'image').data, image);
  assert.deepEqual(saved.map(item => item.file.name), ['picture.png', 'report.bin']);
  assert.deepEqual(saved[1].bytes, Buffer.from([0, 1, 255]));
  assert.equal(result.structuredContent.contents[2].blob, image, 'codemode receives the complete resource');
  assert.equal(result.details.files.length, 2);
  assert.ok(result.content.some(p => p.text?.includes('/api/files/1/download')));
});

test('long resource output has a complete owned attachment, and cancellation cannot become a partial-success listing', async () => {
  let stored;
  const text = '长'.repeat(120000);
  const result = await invoke('read_mcp_resource', { request: async () => ({ contents: [{ uri: 'doc://long', text }] }),
    save: async (name, bytes) => { stored = bytes.toString('utf8'); return { name, id: 'full-output', size: bytes.length }; },
  }, { server: key, uri: 'doc://long' });
  assert.equal(stored, `doc://long\n${text}`);
  assert.equal(result.structuredContent.contents[0].text, text);
  assert.ok(result.content[0].text.length < 101000); assert.match(result.content[0].text, /full-output/);
  const controller = new AbortController();
  await assert.rejects(invoke('list_mcp_resources', { request: async () => { controller.abort(Error('用户停止')); throw controller.signal.reason; } }, {}, controller.signal), /用户停止/);
});

test('always allow for a resource read never includes another server or discovery operation', () => {
  const scope = permissionScope('read_mcp_resource', { server: key, uri: 'doc://a' });
  assert.equal(scope, permissionScope('read_mcp_resource', { server: key, uri: 'doc://b' }));
  assert.notEqual(scope, permissionScope('read_mcp_resource', { server: 'foreign', uri: 'doc://a' }));
  assert.notEqual(scope, permissionScope('list_mcp_resources', { server: key }));
});
