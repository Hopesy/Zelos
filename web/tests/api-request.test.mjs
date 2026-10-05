import test from 'node:test';
import assert from 'node:assert/strict';
import { api, post, remove } from '../src/lib/api.ts';

test('bodyless deletion does not claim JSON; JSON, custom headers and file uploads retain their request format', async () => {
  const original = globalThis.fetch, requests = [];
  globalThis.fetch = async (url, options) => { requests.push({url, ...options}); return new Response('{}'); };
  try {
    await remove('/skills/owned-skill');
    assert.equal(requests[0].method, 'DELETE');
    assert.equal(requests[0].body, undefined);
    assert.equal(requests[0].headers.has('Content-Type'), false);
    await post('/skill-packages', {name: 'report-review', files: []});
    assert.equal(requests[1].headers.get('Content-Type'), 'application/json');
    assert.deepEqual(JSON.parse(requests[1].body), {name: 'report-review', files: []});
    const files = new FormData(); files.append('file', new Blob(['sample']), 'example.txt');
    await api('/files', {method: 'POST', body: files, headers: new Headers({'X-Upload': 'test'})});
    assert.equal(requests[2].body, files);
    assert.equal(requests[2].headers.has('Content-Type'), false);
    assert.equal(requests[2].headers.get('X-Upload'), 'test');
    await api('/text', {method: 'POST', body: 'plain', headers: [['Content-Type', 'text/plain']]});
    assert.equal(requests[3].headers.get('Content-Type'), 'text/plain');
  } finally { globalThis.fetch = original; }
});
