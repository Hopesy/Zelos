import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

test('CLI rejects unsupported native effort before networking and preserves an explicit supported override on resume',{timeout:240000},async()=>{
 const root=await mkdtemp(join(tmpdir(),'cli-level-')),requests=[];
 const server=createServer(async(req,res)=>{
  let text='';for await(const chunk of req)text+=chunk;
  const body=JSON.parse(text);requests.push(body);
  res.writeHead(200,{'content-type':'text/event-stream'});
  const event=(type,value)=>res.write(`event: ${type}\ndata: ${JSON.stringify({type,...value})}\n\n`);
  event('message_start',{message:{id:'msg_fixture',type:'message',role:'assistant',model:body.model,content:[],stop_reason:null,stop_sequence:null,usage:{input_tokens:10,output_tokens:0}}});
  event('content_block_start',{index:0,content_block:{type:'text',text:''}});
  event('content_block_delta',{index:0,delta:{type:'text_delta',text:'{"ok":true}'}});
  event('content_block_stop',{index:0});event('message_delta',{delta:{stop_reason:'end_turn',stop_sequence:null},usage:{output_tokens:5}});event('message_stop',{});res.end();
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const config=join(root,'native.json'),schema=join(root,'schema.json'),home=join(root,'home');
 await writeFile(config,JSON.stringify({defaultProfile:'vision',profiles:{vision:{provider:'anthropic-messages',model:'deepseek-flash',baseUrl:`http://127.0.0.1:${server.address().port}`,apiKeyEnv:'LEVEL_TEST_KEY',options:{thinkingLevel:'medium',outputLimit:'auto'}}}}));
 await writeFile(schema,JSON.stringify({type:'object',properties:{ok:{const:true}},required:['ok'],additionalProperties:false}));
 const entry=fileURLToPath(new URL('../../../scripts/zelos.mjs',import.meta.url));
 const run=(args,selectedHome=home)=>new Promise((resolve,reject)=>{
  const env={...process.env,ZELOS_HOME:selectedHome,LEVEL_TEST_KEY:'fixture-only',DATABASE_URL:'',NODE_ENV:'test',PI_OFFLINE:'1'};
  for(const key of Object.keys(env))if(key.startsWith('AGENT_'))delete env[key];
  const child=spawn(process.execPath,[entry,...args,'--home',selectedHome,'--cwd',root,'--json','--no-user-resources','--observation-schema',schema,'--timeout','90'],{env,cwd:root,windowsHide:true,stdio:['ignore','pipe','pipe']});
  let stdout='',stderr='';child.stdout.on('data',v=>stdout+=v);child.stderr.on('data',v=>stderr+=v);
  const timer=setTimeout(()=>child.kill(),110000);child.on('error',reject);child.on('close',code=>{clearTimeout(timer);resolve({code,stdout,stderr,rows:stdout.trim().split('\n').filter(Boolean).map(JSON.parse)});});
 });
 try{
  const invalid=await run(['exec','--config',config,'Return {"ok":true}']);
  assert.equal(invalid.code,2,invalid.stderr+invalid.stdout);assert.match(invalid.stdout+invalid.stderr,/low、high、max/);assert.equal(requests.length,0);
  const high=await run(['exec','--config',config,'--thinking','high','Return {"ok":true}']);
  assert.equal(high.code,0,high.stderr+high.stdout.slice(-3000));
  assert.equal(high.rows.find(row=>row.type==='configuration').configuration.thinkingLevel,'high');
  assert.equal(requests.at(-1).output_config.effort,'high');assert.equal(requests.at(-1).thinking.type,'adaptive');
  const session=high.rows.find(row=>row.type==='session.started').session_id;
  const resumed=await run(['resume',session,'Return {"ok":true} again']);
  assert.equal(resumed.code,0,resumed.stderr+resumed.stdout.slice(-3000));
  assert.equal(resumed.rows.find(row=>row.type==='configuration').configuration.thinkingLevel,'high');assert.equal(requests.at(-1).output_config.effort,'high');
  const low=await run(['exec','--config',config,'--thinking','low','Return {"ok":true}'],join(root,'low-home'));
  assert.equal(low.code,0,low.stderr+low.stdout.slice(-3000));assert.equal(requests.at(-1).output_config.effort,'low');
  assert.equal(low.rows.find(row=>row.type==='configuration').configuration.thinkingLevel,'low');
  assert.equal(requests.length,3);
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await rm(root,{recursive:true,force:true,maxRetries:4,retryDelay:100});}
});
