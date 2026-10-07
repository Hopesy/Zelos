import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {WebSocket} from 'ws';
import {DeviceExecution} from '../dist/device-execution.js';
import {sendWireAsync,WireReceiver} from '../dist/plugin-wire.mjs';

test('authenticated desktop channel negotiates framing and round-trips 40 MiB with small WebSocket frames',{timeout:30000},async()=>{
 const device=randomUUID(),workspace=randomUUID(),owner=randomUUID();
 const db={one:async sql=>sql.includes('token_hash')?{id:device}:sql.includes('LEFT JOIN execution_devices')?{id:workspace,device_id:device,execution_target:'desktop',platform:process.platform}:undefined,query:async()=>({rows:[]})};
 const devices=new DeviceExecution(db),http=createServer();devices.attach(http);await new Promise(resolve=>http.listen(0,'127.0.0.1',resolve));
 const receiver=new WireReceiver(),ws=new WebSocket(`ws://127.0.0.1:${http.address().port}/api/devices/connect`,{headers:{Authorization:'Bearer '+'x'.repeat(43),'X-Zelos-Execution-Protocol':'2','X-Zelos-Execution-Framing':'1'},maxPayload:1024*1024,perMessageDeflate:false});
 const ready=new Promise((resolve,reject)=>{ws.on('error',reject);ws.on('message',async bytes=>{try{const message=receiver.receive(JSON.parse(bytes.toString()));if(!message)return;if(message.type==='ready'){assert.equal(message.framing,1);resolve();}
  else if(message.type==='call')await sendWireAsync({type:'result',id:message.call.id,result:message.call.args},line=>new Promise((done,fail)=>ws.send(line,error=>error?fail(error):done())));
 }catch(error){reject(error);}});});
 try{await ready;const text='abc😀'.repeat(6*1024*1024);assert.ok(Buffer.byteLength(text)>40*1024*1024);
  const result=await devices.call(owner,{id:randomUUID(),taskId:randomUUID(),runId:randomUUID(),workspaceId:workspace,tool:'plugin_rpc',authorized:true,deadline:null,args:{text}});assert.equal(result.text,text);assert.equal(ws.readyState,WebSocket.OPEN);
 }finally{ws.close();await once(ws,'close');receiver.close();await devices.onModuleDestroy();await new Promise(resolve=>http.close(resolve));}
});
