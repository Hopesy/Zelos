import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { BrowserNetwork } from '../dist/browser-network.js';
import { networkProxy } from '../dist/network-proxy.mjs';

test('installer HTTP proxy forwards bytes and refuses private destinations before a connection', async () => {
  const previousMode = process.env.NODE_ENV, previousLoopback = process.env.ZELOS_TEST_ALLOW_LOOPBACK;
  process.env.NODE_ENV = 'test'; process.env.ZELOS_TEST_ALLOW_LOOPBACK = 'true';
  let requests = 0, proxy;
  const server = http.createServer((req, res) => { requests++; res.end('installer-proxy-proof'); });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const network = new BrowserNetwork(value => { proxy.receive(value); return true; }, resume => resume(), async () => true);
  const pending = new Set();
  proxy = await networkProxy(value => { const work = network.receive(value); pending.add(work); void work.finally(() => pending.delete(work)); });
  const get = url => new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port: proxy.port, path: url, agent: false }, res => {
      let bytes = ''; res.on('data', part => bytes += part); res.on('end', () => resolve(bytes)); res.on('error', reject);
    });
    req.on('error', reject); req.setTimeout(3000, () => req.destroy(Error('proxy timed out')));
  });
  try {
    const target = `http://127.0.0.1:${server.address().port}/registry`;
    assert.equal(await get(target), 'installer-proxy-proof'); assert.equal(requests, 1);
    delete process.env.ZELOS_TEST_ALLOW_LOOPBACK;
    for (const url of [target, 'http://169.254.169.254/latest/meta-data', 'http://10.0.0.1/', 'http://2130706433/']) await assert.rejects(get(url));
    assert.equal(requests, 1, 'denied requests never reached the private server');
  } finally {
    await proxy.close(); await Promise.allSettled(pending); network.close();
    server.closeAllConnections(); await new Promise(done => server.close(done));
    if (previousMode === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previousMode;
    if (previousLoopback === undefined) delete process.env.ZELOS_TEST_ALLOW_LOOPBACK; else process.env.ZELOS_TEST_ALLOW_LOOPBACK = previousLoopback;
  }
});
