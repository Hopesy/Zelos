import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { resolveSyntheticAddresses } from '../dist/http.js';
import { createWebLookup } from '../dist/web-dns.js';

const signal = () => new AbortController().signal;
const address = value => ({ address: value, family: 4 });
const response = answer => ({ status: 200, headers: {}, body: Buffer.from(JSON.stringify(answer)), url: 'https://1.1.1.1/dns-query' });
const fake = [address('198.18.0.42')];
test('synthetic proxy DNS uses authenticated public answers and a bounded cache without allowing reserved IPs', async () => {
  const host = randomUUID() + '.example.com'; let calls = 0;
  const request = async (url, options) => {
    calls++; assert.equal(new URL(url).origin, 'https://1.1.1.1');
    assert.equal(new URL(url).searchParams.get('name'), host);
    assert.equal(options.maxBytes, 16000);
    return response({ Status: 0, Answer: [{ type: 5, data: 'alias.example.com' }, { type: 1, data: '93.184.215.14', TTL: 60 }] });
  };
  for (let i = 0; i < 2; i++) assert.deepEqual(await resolveSyntheticAddresses(host, fake, signal(), request), [address('93.184.215.14')]);
  assert.equal(calls, 1);
  const cancelled = new AbortController(); cancelled.abort();
  await assert.rejects(resolveSyntheticAddresses(host, fake, cancelled.signal, request), /abort/i);
});
test('private, literal, empty and mixed DNS answers do not opt into fallback', async () => {
  for (const records of [[], [address('10.0.0.1')], [address('127.0.0.1')], [...fake, address('10.0.0.1')], [address('93.184.215.14')]])
    assert.deepEqual(await resolveSyntheticAddresses('example.com', records, signal(), () => assert.fail('unexpected fallback')), records);
  assert.deepEqual(await resolveSyntheticAddresses('198.18.0.42', fake, signal(), () => assert.fail('literal bypass')), fake);
});
test('public DNS fallback rejects private/mixed answers, errors, empty records and failed HTTPS', async () => {
  for (const answer of [
    { Status: 3 }, { Status: 0, Answer: [] },
    { Status: 0, Answer: [{ type: 1, data: '10.0.0.1' }] },
    { Status: 0, Answer: [{ type: 1, data: '93.184.215.14' }, { type: 1, data: '169.254.169.254' }] },
    { Status: 0, Answer: [{ type: 1, data: '198.18.0.24' }] },
  ]) await assert.rejects(resolveSyntheticAddresses(randomUUID() + '.example.com', fake, signal(), async () => response(answer)), /公网地址/);
  await assert.rejects(resolveSyntheticAddresses(randomUUID() + '.example.com', fake, signal(), async () => ({ status: 503 })), /解析失败/);
});
test('web reader lookup preserves Node single/all and family semantics with one shared public resolver', async () => {
  const lookup = createWebLookup(async (host, options) => { assert.equal(host, 'example.com'); assert.equal(options.all, true); return fake; },
    async (host, records) => { assert.equal(host, 'example.com'); assert.deepEqual(records, fake); return [address('93.184.215.14')]; });
  assert.deepEqual(await lookup('example.com'), address('93.184.215.14'));
  assert.deepEqual(await lookup('example.com', { all: true }), [address('93.184.215.14')]);
  assert.deepEqual(await lookup('example.com', 4), address('93.184.215.14'));
  await assert.rejects(lookup('example.com', 6), { code: 'ENOTFOUND' });
});
