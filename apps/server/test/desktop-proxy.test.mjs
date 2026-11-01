import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { connect, createServer as createTcpServer } from 'node:net';
import { WebSocket, WebSocketServer } from 'ws';
import { proxyRoutes, proxyAgent } from '../src/executor/network-proxy.mjs';
import { once } from 'node:events';

test('Electron proxy routes preserve direct, HTTP, HTTPS and SOCKS fallback order', () => {
  assert.deepEqual(proxyRoutes('PROXY localhost:80; HTTPS proxy.test:443; SOCKS5 socks.test:1080; DIRECT'), ['http://localhost/','https://proxy.test/','socks5h://socks.test:1080',null]);
  for(const route of ['PROXY user:pass@host:80','PROXY host:80/path','INVALID host:80'])assert.throws(()=>proxyRoutes(route));
});

test('real device WebSocket traverses SOCKS5 with proxy-side hostname resolution', {timeout:10000}, async t => {
  const backend=createServer(), server=new WebSocketServer({server:backend}), sockets=new Set();
  server.on('connection',ws=>ws.send('socks-ready'));backend.listen(0,'127.0.0.1');await once(backend,'listening');
  let target;
  const proxy=createTcpServer(client=>{
    sockets.add(client);let stage=0,buffer=Buffer.alloc(0);
    const receive=data=>{
      buffer=Buffer.concat([buffer,data]);
      if(stage===0){if(buffer.length<2||buffer.length<2+buffer[1])return;buffer=buffer.subarray(2+buffer[1]);client.write(Buffer.from([5,0]));stage=1;}
      if(stage===1){
        if(buffer.length<5)return;
        if(buffer[3]!==3){client.destroy();return;}
        const length=buffer[4];if(buffer.length<7+length)return;
        target=buffer.subarray(5,5+length).toString();const extra=buffer.subarray(7+length);stage=2;client.removeListener('data',receive);
        const remote=connect(backend.address().port,'127.0.0.1',()=>{client.write(Buffer.from([5,0,0,1,127,0,0,1,0,1]));if(extra.length)remote.write(extra);client.pipe(remote);remote.pipe(client);});
        sockets.add(remote);remote.on('error',()=>client.destroy());
      }
    };client.on('data',receive);client.on('error',()=>{});
  });
  proxy.listen(0,'127.0.0.1');await once(proxy,'listening');
  const agent=proxyAgent(proxyRoutes(`SOCKS5 127.0.0.1:${proxy.address().port}`)[0]),ws=new WebSocket(`ws://zelos.invalid:${backend.address().port}/api/devices/connect`,{agent});
  t.after(()=>{ws.terminate();agent.destroy();for(const socket of sockets)socket.destroy();for(const client of server.clients)client.terminate();server.close();backend.close();proxy.close();});
  assert.equal(String((await once(ws,'message'))[0]),'socks-ready');assert.equal(target,'zelos.invalid');
});

test('real device WebSocket traverses an HTTP CONNECT proxy without direct DNS resolution', {timeout:10000}, async t => {
  const backend = createServer(), sockets = new Set(), server = new WebSocketServer({server:backend});
  server.on('connection', ws => ws.send('device-ready'));
  backend.listen(0,'127.0.0.1');await once(backend,'listening');
  let target;
  const proxy = createServer();
  proxy.on('connect',(req,client,head)=>{target=req.url;const remote=connect(backend.address().port,'127.0.0.1',()=>{client.write('HTTP/1.1 200 Connection Established\r\n\r\n');if(head.length)remote.write(head);client.pipe(remote);remote.pipe(client);});sockets.add(client);sockets.add(remote);client.on('error',()=>remote.destroy());remote.on('error',()=>client.destroy());});
  proxy.listen(0,'127.0.0.1');await once(proxy,'listening');
  const agent=proxyAgent(proxyRoutes(`PROXY 127.0.0.1:${proxy.address().port}`)[0]);
  const ws=new WebSocket(`ws://zelos.invalid:${backend.address().port}/api/devices/connect`,{agent});
  t.after(()=>{ws.terminate();agent.destroy();for(const socket of sockets)socket.destroy();for(const client of server.clients)client.terminate();server.close();backend.close();proxy.close();});
  assert.equal(String((await once(ws,'message'))[0]),'device-ready');assert.equal(target,`zelos.invalid:${backend.address().port}`);
});
