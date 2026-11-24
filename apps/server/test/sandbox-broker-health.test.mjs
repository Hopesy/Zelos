import 'reflect-metadata';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { checkBrokerHealth } from '../dist/sandbox-broker-health.mjs';
import { SandboxService } from '../dist/sandbox.js';

test('service capabilities use authenticated broker health and separate configured runtime from isolation verification',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'zelos-capability-health-'));
  const socket=process.platform==='win32'?`\\\\.\\pipe\\zelos-capability-${randomUUID()}`:join(directory,'broker.sock');
  const token='capability-fixture-'+randomUUID();let available=true,managed=true,requests=0;
  const server=createServer((req,res)=>{requests++;assert.equal(req.headers.authorization,`Bearer ${token}`);assert.equal(req.url,'/v1/status');res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({protocol:1,available,managed}));});
  const changes={ZELOS_SANDBOX_BROKER_SOCKET:socket,ZELOS_SANDBOX_BROKER_TOKEN:token,ZELOS_SANDBOX_BROKER_MODE:'all',ZELOS_SANDBOX_RUNTIME:'runsc'};
  const previous=Object.fromEntries(Object.keys(changes).map(key=>[key,process.env[key]]));
  try{
    await new Promise(resolve=>server.listen(socket,resolve));Object.assign(process.env,changes);
    const service=new SandboxService(),ready=await service.executionCapabilities();
    assert.equal(ready.backend,'managed-broker');assert.equal(ready.available,true);assert.equal(ready.policy.runtime,'runsc');
    assert.equal(ready.runtimeIsolationVerified,false);assert.equal(ready.verification,'service-health-and-image');assert.ok(!JSON.stringify(ready).includes(token));
    available=false;assert.equal((await service.executionCapabilities()).available,false);
    available=true;managed=false;assert.equal((await service.executionCapabilities()).available,false);
    assert.equal(requests,3);
  }finally{
    for(const [key,value] of Object.entries(previous))if(value===undefined)delete process.env[key];else process.env[key]=value;
    server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await rm(directory,{recursive:true,force:true});
  }
});

test('health requires authentication, availability and the complete execution capability', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-broker-health-'));
  const socket = process.platform === 'win32' ? `\\\\.\\pipe\\zelos-health-${randomUUID()}` : join(directory, 'broker.sock');
  const token = 'independent-fixture-token-' + randomUUID();
  let status = { protocol: 1, available: true, managed: true };
  const server = createServer((req, res) => {
    assert.equal(req.url, '/v1/status');
    res.writeHead(req.headers.authorization === `Bearer ${token}` ? 200 : 401, { 'content-type': 'application/json' });
    res.end(JSON.stringify(status));
  });
  try {
    await new Promise(done => server.listen(socket, done));
    const env = { ZELOS_SANDBOX_BROKER_SOCKET: socket, ZELOS_SANDBOX_BROKER_TOKEN: token, ZELOS_SANDBOX_BROKER_MODE: 'all' };
    await checkBrokerHealth(env);
    await assert.rejects(checkBrokerHealth({ ...env, ZELOS_SANDBOX_BROKER_TOKEN: 'wrong-token-'.repeat(4) }));
    status.managed = false; await assert.rejects(checkBrokerHealth(env), /not ready/);
    status.managed = true; status.available = false; await assert.rejects(checkBrokerHealth(env), /not ready/);
    status.available = true; status.protocol = 2; await assert.rejects(checkBrokerHealth(env));
  } finally {
    server.closeAllConnections(); await new Promise(done => server.close(done));
    const scoped = relative(resolve(tmpdir()), resolve(directory));
    assert.ok(scoped.startsWith('zelos-broker-health-') && !scoped.startsWith('..') && !isAbsolute(scoped));
    await rm(directory, { recursive: true, force: true });
  }
});
