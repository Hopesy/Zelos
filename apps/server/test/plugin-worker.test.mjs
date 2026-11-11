import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';import {join,resolve,relative,isAbsolute} from 'node:path';import {tmpdir} from 'node:os';
import {PluginProcess} from '../dist/plugin-process.js';
import {pluginFixture} from './plugin-fixture.mjs';
import {setTimeout as delay} from 'node:timers/promises';

test('native JS/TS plugin worker isolates environment and bridges tools, state, UI and replacement callbacks',async()=>{
 const base=await mkdtemp(join(tmpdir(),'zelos-plugin-worker-')),fixture=await pluginFixture(base),previousKey=process.env.AGENT_API_KEY;process.env.AGENT_API_KEY='parent-secret-must-not-cross';const worker=PluginProcess.local(fixture.root);
 try{
  const catalog=await worker.request({type:'load',cwd:fixture.root,packages:[{directory:fixture.directory}]});assert.deepEqual(catalog.errors,[]);assert.equal(catalog.extensions[0].tools[0].name,'fixture_tool');assert.equal(catalog.bundles[0].entryPath,'SKILL.md');assert.equal(catalog.prompts[0].name,'fixture-template');const calls=[];
  const host=async request=>{calls.push(request);if(request.method==='ui.select')return '方案二';if(request.method==='ctx.newSession'){const options=request.args[0];const operations=await worker.request({type:'callback',setup:true,id:options.setup.callback,snapshot:{}});assert.equal(operations[0].method,'appendCustomEntry');return worker.request({type:'callback',id:options.withSession.callback,snapshot:{}},undefined,async call=>{calls.push(call);});}};
  await worker.request({type:'event',extension:0,name:'session_start',event:{type:'session_start',reason:'new'},snapshot:{}},undefined,host);assert.ok(calls.some(call=>call.method==='pi.appendEntry'));
  for(let n=1;n<=2;n++){const result=await worker.request({type:'tool',extension:0,name:'fixture_tool',toolCallId:String(n),args:{text:'saved '+n},snapshot:{}},undefined,host);assert.equal(result.details.calls,n);assert.equal(result.details.secret,null);assert.equal(await readFile(join(fixture.root,'plugin-output.txt'),'utf8'),'saved '+n);}
  await worker.request({type:'command',extension:0,name:'fixture',args:'choose',snapshot:{}},undefined,host);assert.ok(calls.some(call=>call.method==='ui.setEditorText'&&call.args[0]==='方案二'));assert.ok(calls.some(call=>call.method==='update'));
  await worker.request({type:'command',extension:0,name:'fixture',args:'new',snapshot:{}},undefined,host);assert.ok(calls.some(call=>call.method==='ctx.sendUserMessage'&&call.args[0]==='FROM_PLUGIN_NEW'));
  assert.equal((await worker.request({type:'complete',extension:0,name:'fixture',prefix:'x'}))[0].value,'x one');
  let nestedDone;const nested=await worker.request({type:'tool',extension:0,name:'fixture_wait',toolCallId:'nested',args:{},snapshot:{}},undefined,async request=>{
   if(request.method==='ctx.executeTool'){assert.equal(request.args[2].signal,undefined);const completed=new Promise(done=>nestedDone=done);await worker.request({type:'callback',id:request.args[2].onUpdate.callback,keep:true,callbackArgs:[{content:[]}]},undefined,host);return completed;}
   if(request.method==='ctx.cancelTool'){nestedDone({isError:true,details:{cancelled:true}});return;}
   return host(request);
  });assert.equal(nested.details.cancelled,true);assert.ok(calls.some(call=>call.method==='ui.notify'&&call.args[0]==='NESTED_PROGRESS'));
  await worker.request({type:'command',extension:0,name:'fixture',args:'compact',snapshot:{sessionId:'compact-fixture'}},undefined,async request=>request.method==='ctx.compact'?{summary:'COMPACTION_DONE'}:calls.push(request));
  for(let i=0;i<100&&!calls.some(call=>call.method==='ui.notify'&&call.args[0]==='COMPACTION_DONE');i++)await delay(20);
  assert.ok(calls.some(call=>call.method==='ui.notify'&&call.args[0]==='COMPACTION_DONE'));
  await worker.request({type:'load',cloud:true,cwd:fixture.root,packages:[{directory:fixture.directory}]});
  let binaryRead=false;
  const binary=await worker.request({type:'command',extension:0,name:'fixture',args:'binary',snapshot:{}},undefined,async request=>{
   if(request.method==='fetch.open'){assert.deepEqual([...Buffer.from(request.args[2].body,'base64')],[0,255,128,65]);return {status:200,headers:{},url:request.args[1]};}
   assert.equal(request.method,'fetch.read');if(binaryRead)return {done:true};binaryRead=true;return {done:false,data:Buffer.from([0,255,128,65]).toString('base64')};
  });assert.deepEqual(binary,[0,255,128,65]);
  const resources=await worker.request({type:'load',resourcesOnly:true,cwd:fixture.root,packages:[{directory:fixture.directory}]});assert.equal(resources.extensions.length,0);assert.equal(resources.skills.length,1);assert.equal(resources.prompts.length,1);
  await worker.request({type:'load',cwd:fixture.root,packages:[{directory:fixture.directory}]});
  const cooperative=new AbortController(),cancelled=worker.request({type:'command',extension:0,name:'fixture',args:'cooperative',snapshot:{}},cooperative.signal);setTimeout(()=>cooperative.abort(Error('cooperative cancellation')),100);await assert.rejects(cancelled,/cooperative cancellation/);assert.equal(worker.closed,false);assert.ok(await worker.request({type:'complete',extension:0,name:'fixture',prefix:'x'}));
  const controller=new AbortController(),waiting=worker.request({type:'command',extension:0,name:'fixture',args:'wait',snapshot:{}},controller.signal);setTimeout(()=>controller.abort(),100);await assert.rejects(waiting,/停止|退出/);await assert.rejects(worker.request({type:'complete',extension:0,name:'fixture',prefix:'x'}),/关闭|停止/);
 }finally{if(previousKey===undefined)delete process.env.AGENT_API_KEY;else process.env.AGENT_API_KEY=previousKey;await worker.close();const inside=relative(resolve(tmpdir()),resolve(base));assert.ok(inside.startsWith('zelos-plugin-worker-')&&!isAbsolute(inside)&&!inside.startsWith('..'));await rm(base,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
});
