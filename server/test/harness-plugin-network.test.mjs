import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {pluginFetch} from '../dist/plugin-fetch.js';
import {bridgedFetch} from '../dist/plugin-fetch-worker.mjs';
import {portableProviderEvent,applyProviderHeaders,restoreProviderPayload} from '../dist/plugin-provider-hooks.js';

test('provider hooks preserve unmodified account secrets and ordered edits',()=>{
 const event={type:'before_provider_headers',headers:{Authorization:'Bearer private','x-trace':'one','x-remove':'yes'}};
 const sent=portableProviderEvent(event,value=>structuredClone(value));assert.equal(sent.headers.Authorization,'[REDACTED]');
 const next={...sent.headers,'x-trace':'two','x-extra':'yes'};delete next['x-remove'];applyProviderHeaders(event.headers,sent.headers,next);
 assert.deepEqual(event.headers,{Authorization:'Bearer private','x-trace':'two','x-extra':'yes'});
 assert.deepEqual(restoreProviderPayload({key:'secret',nested:{value:1}}, {key:'[REDACTED]',nested:{value:1}}, {key:'[REDACTED]',nested:{value:2}}),{key:'secret',nested:{value:2}});
});

test('cloud fetch delivers early chunks, more than 8 MiB, and cancels individual streams',async()=>{
 process.env.NODE_ENV='test';process.env.ZELOS_TEST_ALLOW_LOOPBACK='true';
 let ended=false,finish,closed;const cancellation=new Promise(resolve=>closed=resolve);
 const server=createServer((req,res)=>{
  if(req.url==='/large'){res.end(Buffer.alloc(9*1024*1024,97));return;}
  res.writeHead(200,{'content-type':'text/event-stream'});res.write('first\n');if(req.url==='/cancel')res.on('close',closed);
  finish=()=>{ended=true;res.end('last\n');};
 });server.listen(0,'127.0.0.1');await once(server,'listening');
 const controller=new AbortController(),network=pluginFetch(controller.signal),fetch=bridgedFetch(network),url=`http://127.0.0.1:${server.address().port}`;
 try{
  const response=await fetch(url+'/stream'),reader=response.body.getReader();const first=await reader.read();assert.equal(Buffer.from(first.value).toString(),'first\n');assert.equal(ended,false);
  finish();const tail=await reader.read();assert.equal(Buffer.from(tail.value).toString(),'last\n');assert.equal((await reader.read()).done,true);
  assert.equal((await(await fetch(url+'/large')).arrayBuffer()).byteLength,9*1024*1024);
  const cancel=new AbortController(),pending=await fetch(url+'/cancel',{signal:cancel.signal});await pending.body.getReader().read();cancel.abort();
  await cancellation;
  await assert.rejects(fetch('http://169.254.169.254/metadata'),/禁止|内部/);
 }finally{controller.abort();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});
