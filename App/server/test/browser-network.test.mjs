import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer,connect} from 'node:net';
import {BrowserNetwork,browserAddress} from '../dist/browser-network.js';
test('browser egress rejects metadata, alternate IP spellings and private destinations before connecting',async()=>{
  process.env.NODE_ENV='test';delete process.env.ZELOS_TEST_ALLOW_LOOPBACK;
  for(const host of ['127.0.0.1','::1','::ffff:127.0.0.1','169.254.169.254','10.0.0.1','192.168.0.1','localhost','2130706433'])await assert.rejects(browserAddress(host,80));
  await assert.rejects(browserAddress('example.com',22));
});
test('browser byte tunnels preserve payloads, pin connections and close on revocation',async()=>{
  process.env.NODE_ENV='test';process.env.ZELOS_TEST_ALLOW_LOOPBACK='true';
  const server=createServer(socket=>socket.on('data',body=>socket.write(body)));await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const messages=[],waiters=[];let authorized=true;
  const network=new BrowserNetwork(value=>{messages.push(value);waiters.splice(0).forEach(r=>r());return true;},resume=>resume(),async()=>authorized);
  const until=async type=>{for(let i=0;i<100;i++){const result=messages.find(v=>v.type===type);if(result)return result;await new Promise(r=>{const timer=setTimeout(r,30);waiters.push(()=>{clearTimeout(timer);r();});});}throw Error('No '+type);};
  try{
    await network.receive({type:'connect',id:1,host:'127.0.0.1',port:server.address().port});await until('tunnel-ready');
    const bytes=Buffer.from([0,255,10,13,0,40]);await network.receive({type:'tunnel-data',id:1,body:bytes.toString('base64')});assert.deepEqual(Buffer.from((await until('tunnel-data')).body,'base64'),bytes);
    authorized=false;await network.receive({type:'connect',id:2,host:'127.0.0.1',port:server.address().port});assert.ok(messages.some(m=>m.id===2&&m.type==='tunnel-close'));
    network.close();
  }finally{network.close();await new Promise(r=>server.close(r));delete process.env.ZELOS_TEST_ALLOW_LOOPBACK;}
});

test('closing during authorization and duplicate connection ids never open orphan sockets',async()=>{
  process.env.NODE_ENV='test';process.env.ZELOS_TEST_ALLOW_LOOPBACK='true';
  let connections=0,release;
  const server=createServer(socket=>{connections++;socket.destroy();});await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const messages=[],gate=new Promise(r=>{release=r;});
  const network=new BrowserNetwork(value=>{messages.push(value);return true;},resume=>resume(),async()=>{await gate;return true;});
  const target={type:'connect',id:1,host:'127.0.0.1',port:server.address().port};
  try{
    const pending=network.receive(target);await network.receive({type:'tunnel-close',id:1});
    const second=network.receive({...target,id:2});await network.receive({...target,id:2});
    release();await Promise.all([pending,second]);await new Promise(r=>setTimeout(r,40));
    assert.equal(connections,0);assert.ok(!messages.some(v=>v.type==='tunnel-ready'));
  }finally{release();network.close();await new Promise(r=>server.close(r));delete process.env.ZELOS_TEST_ALLOW_LOOPBACK;}
});
