import 'reflect-metadata';import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,readFile} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {randomUUID} from 'node:crypto';
import {LocalExecutor} from '../dist/executor/local.js';import {localAgentTools} from '../dist/local-agent-tools.js';import {WorkspaceViews} from '../dist/workspace-views.js';
import {createRequire} from 'node:module';const require=createRequire(import.meta.url),{createBrowserBridge}=require('../../desktop/main/browser-bridge.cjs');

test('browser adapter binds trusted call identity, refuses invalid paths and persists uncertain receipts',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'zelos-browser-contract-')),root=join(dir,'work');await mkdir(root);const workspaceId=randomUUID(),taskId=randomUUID(),seen=[];
 const executor=new LocalExecutor(join(dir,'state'),[{id:workspaceId,root,name:'browser'}],async call=>call.authorized===true,{browser:async(request,signal)=>{seen.push(request);if(request.args.action==='evaluate')throw Object.assign(Error('execution unconfirmed'),{code:'EXECUTION_UNCERTAIN'});return {page:{pageId:randomUUID(),taskId,profile:'default'},tree:'e1 button Example'};}});
 const call=args=>({version:2,id:randomUUID(),taskId,workspaceId,runId:'contract',tool:'browser',args,deadline:null,authorized:true});
 try{
  for(const args of [{action:'observe',ownerId:'foreign'},{action:'observe',taskId:randomUUID()},{action:'upload',path:'../outside.txt',target:'e1',observation:randomUUID()}])assert.equal((await executor.execute(call(args))).status,'failed');
  assert.equal(seen.length,0);
  const first=call({action:'observe'});assert.equal((await executor.execute(first)).status,'completed');await executor.execute(first);assert.equal(seen.length,1);
  assert.equal(seen[0].taskId,taskId);assert.equal(seen[0].workspaceId,workspaceId);assert.equal(seen[0].runId,'contract');
  const failed=call({action:'evaluate',expression:'submit()',observation:randomUUID()}),receipt=await executor.execute(failed);
  assert.equal(receipt.error.code,'EXECUTION_UNCERTAIN');await executor.execute(failed);assert.equal(seen.length,2);
  executor.setGrants([]);assert.equal((await executor.execute(call({action:'observe'}))).status,'failed');
 }finally{await executor.close();await rm(dir,{recursive:true,force:true});}
});

test('Pi-facing browser tool emits durable page events and registers downloaded files through existing delivery',async()=>{
 const events=[],task={id:randomUUID(),workspace_id:randomUUID(),owner_id:randomUUID()},pageId=randomUUID();let called;
 const devices={call:async(owner,call)=>{called={owner,call};return {content:[{type:'text',text:'saved'}],details:{},browserPage:{pageId,title:'Browser'},browserReveal:true,localFile:{path:'deliverables/proof.txt',hash:'a'.repeat(64),size:5}};}};
 const files={registerLocal:async(value,info)=>{assert.equal(value,task);return {id:'saved',...info};}};
 const tool=localAgentTools(devices,files,task,'win32','run',async(type,data)=>events.push({type,data}),assert.fail,false,undefined,undefined,true).find(tool=>tool.name==='browser');
 assert.ok(tool);const result=await tool.execute('call',{action:'save_download',pageId,downloadId:randomUUID()},new AbortController().signal,()=>{});
 assert.equal(called.owner,task.owner_id);assert.equal(called.call.taskId,task.id);
 assert.deepEqual(events.map(event=>event.type),['workspace_browser','artifact','artifact_present']);assert.ok(!result.localFile);assert.ok(!result.browserPage);
});

test('browser workspace plugin view authorizes task-owned page and rejects extra routing fields',async()=>{
 const pageId=randomUUID(),events=[],views=new WorkspaceViews({taskId:'task',runId:()=> 'run',signal:new AbortController().signal,emit:async(type,data)=>events.push({type,data}),authorize:async(renderer,resource)=>{assert.equal(renderer,'native-browser');if(resource.pageId!==pageId)throw Error('foreign page');}});
 await views.start('g');const request=value=>views.request('plugin','g',{version:1,requestId:randomUUID(),...value});
 assert.equal((await request({action:'register',viewId:'page',renderer:'native-browser',title:'Browser',resource:{pageId}})).status,'accepted');
 assert.equal((await request({action:'reveal',viewId:'page'})).status,'accepted');
 assert.equal((await request({action:'reveal',viewId:'page',resource:{pageId:'foreign'}})).status,'error');
 assert.equal((await request({action:'reveal',viewId:'page',resource:{pageId,taskId:'foreign'}})).status,'error');
 assert.equal(events.filter(event=>event.type==='workspace_present').length,1);
});

test('browser screenshots follow current model vision capability',async()=>{
 for(const vision of [false,true]){
  const tools=localAgentTools({call:async()=>({content:[{type:'text',text:'captured'},{type:'image',mimeType:'image/jpeg',data:'image'}],details:{}})}, {}, {id:'task',owner_id:'owner',workspace_id:'workspace'},'win32','run',async()=>{},assert.fail,()=>vision,undefined,undefined,true);
  const result=await tools.find(tool=>tool.name==='browser').execute('shot',{action:'screenshot'},new AbortController().signal,()=>{});
  assert.equal(result.content.some(item=>item.type==='image'),vision);
 }
});

test('late native display never reattaches after renderer hide or invalidation',async()=>{
 const taskId=randomUUID(),pageId=randomUUID();let finish,delayed=false,displays=0,detaches=0;
 const host={selected:{id:pageId,token:'token'},display:()=>{displays++;},detach:()=>{host.selected=undefined;detaches++;}};
 const request=async url=>{if(delayed&&url.endsWith('/auth/me'))await new Promise(resolve=>finish=resolve);return {ok:true,json:async()=>url.endsWith('/auth/me')?{id:'owner'}:{workspace_id:'workspace'}};};
 const bridge=createBrowserBridge({host,win:()=>({webContents:{session:{fetch:request}}}),origin:()=> 'http://local.test',execution:()=>({status:()=>({online:true,ownerId:'owner',workspaceIds:['workspace']})})});
 delayed=true;const pending=bridge.call('display',{taskId,pageId,token:'token',bounds:{x:1,y:40,width:300,height:300}});
 await bridge.call('hide',{taskId,pageId,token:'token'});finish();await pending;assert.equal(displays,0);assert.equal(detaches,1);
 const next=bridge.call('display',{taskId,pageId,token:'next',bounds:{x:1,y:40,width:300,height:300}});bridge.invalidate();finish();await next;assert.equal(displays,0);
  const active=bridge.call('display',{taskId,pageId,token:'active',bounds:{x:1,y:40,width:300,height:300}});
  await bridge.call('hide',{taskId,pageId:randomUUID(),token:'inactive'});finish();await active;assert.equal(displays,1);
});

test('native UI validates logged-in account and workspace ownership before exposing page metadata',async()=>{
 let calls=0;
 const bridge=createBrowserBridge({host:{list:()=>{calls++;}},win:()=>({webContents:{session:{fetch:async url=>({ok:true,json:async()=>url.endsWith('/auth/me')?{id:'other'}:{workspace_id:'workspace'}})}}}),origin:()=> 'http://local.test',execution:()=>({status:()=>({online:true,ownerId:'owner',workspaceIds:['workspace']})})});
 await assert.rejects(bridge.call('list',{taskId:randomUUID()}),/当前账号/);assert.equal(calls,0);
});
