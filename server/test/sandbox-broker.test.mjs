import test from 'node:test';
import assert from 'node:assert/strict';
import { validateTransientRequest, startSandboxBroker } from '../dist/sandbox-broker.mjs';
import { SandboxBrokerClient } from '../dist/sandbox-broker-client.mjs';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';

test('transient requests cannot supply Docker authority or persistent workspace settings', () => {
  const basic = { kind: 'code', language: 'python', code: 'print(42)' };
  assert.equal(validateTransientRequest(basic), basic);
  for (const field of ['persistent', 'image', 'mounts', 'command', 'runtime', 'privileged', 'network', 'dockerArgs', '__proto__'])
    assert.throws(() => validateTransientRequest(JSON.parse(JSON.stringify(basic).slice(0, -1) + `,"${field}":true}`)), /不支持/);
  for (const kind of ['shell', 'install', 'preview', 'load', 'exec']) assert.throws(() => validateTransientRequest({ kind }), /不支持/);
  assert.throws(() => validateTransientRequest({ ...basic, code: 'a'.repeat(32001) }), /上限/);
  assert.deepEqual(validateTransientRequest({...basic,env:{JOB_VAR:'value'}}).env,{JOB_VAR:'value'});
  for(const env of [true,[],{'BAD=NAME':'value'},{VALUE:42},{VALUE:'bad\0value'}])assert.throws(()=>validateTransientRequest({...basic,env}),/environment/);
});

test('opting into the broker requires a dedicated secret and never silently changes backend', async () => {
  assert.throws(() => new SandboxBrokerClient('missing', ''), /配置/);
  await assert.rejects(startSandboxBroker({ socketPath: 'missing', image: 'image', token: 'short' }), /token/);
  const client = new SandboxBrokerClient(process.platform === 'win32' ? '\\\\.\\pipe\\zelos-missing-test' : '/not-present/zelos-test.sock', 'separate-test-secret-12345678901234567890');
  await assert.rejects(client.status());
});

test('a result without confirmed cleanup is not reported as a successful execution', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-broker-protocol-'));
  try {
    for (const trailer of [undefined, 'failed']) {
      const socket = process.platform === 'win32' ? `\\\\.\\pipe\\zelos-protocol-${randomUUID()}` : join(directory, randomUUID() + '.sock');
      const server = createServer((req, res) => {
        req.resume(); res.writeHead(200, { 'content-type': 'application/x-ndjson', trailer: 'zelos-sandbox-cleanup' });
        res.write(JSON.stringify({ type: 'result', result: { exitCode: 0 }, files: [] }) + '\n');
        if (trailer) res.addTrailers({ 'zelos-sandbox-cleanup': trailer }); res.end();
      });
      await new Promise(done => server.listen(socket, done));
      try {
        const run = new SandboxBrokerClient(socket, 'separate-protocol-test-12345678901234567890').spawn();
        run.on('error', () => {}); run.stdin.on('error', () => {}); run.stdout.resume(); run.stderr.resume();
        run.stdin.write(JSON.stringify({ kind: 'code', language: 'python', code: 'print(42)' }) + '\n');
        await assert.rejects(run.dispose(), /未确认/);
      } finally { server.closeAllConnections(); await new Promise(done => server.close(done)); }
    }
  } finally {
    const scoped = relative(resolve(tmpdir()), resolve(directory)); assert.ok(scoped.startsWith('zelos-broker-protocol-') && !isAbsolute(scoped) && !scoped.startsWith('..'));
    await rm(directory, { recursive: true, force: true });
  }
});
