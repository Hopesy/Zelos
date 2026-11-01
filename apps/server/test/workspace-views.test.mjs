import test from 'node:test';
import assert from 'node:assert/strict';
import {WorkspaceViews} from '../dist/workspace-views.js';

async function fixture(authorize=async()=>{}){
 const events=[],controller=new AbortController();
 const host=new WorkspaceViews({taskId:'task',runId:()=> 'run',signal:controller.signal,emit:async(type,data)=>events.push({type,data}),authorize});
 await host.start('generation');
 const request=(value,owner='plugin',generation='generation')=>host.request(owner,generation,{version:1,...value});
 return {host,events,controller,request};
}
test('workspace views bind ownership, serialize duplicates and persist requests without claiming visible UI',async()=>{
 let checks=0;const f=await fixture(async()=>{checks++;});
 assert.equal((await f.request({requestId:'register',action:'register',viewId:'report',renderer:'file',title:'报告'})).status,'accepted');
 const call={requestId:'show',action:'reveal',viewId:'report',resource:{fileId:'file'}};
 const results=await Promise.all([f.request(call),f.request(call)]);
 assert.deepEqual(results[0],results[1]);assert.equal(results[0].presentation,'requested');assert.equal(checks,1);
 assert.equal(f.events.filter(event=>event.type==='workspace_present').length,1);
 assert.equal((await f.request({...call,resource:{fileId:'changed'}})).status,'error');
 assert.equal((await f.request({...call,requestId:'steal'},'other')).status,'error');
});
test('unauthorized resources, invalid protocol and renderer fail with bounded receipts',async()=>{
 const f=await fixture(async()=>{throw Error('禁止访问测试资源');});
 for(const request of [{requestId:'a',version:2,action:'capabilities'},{requestId:'b',action:'register',viewId:'x',title:'x',renderer:'native-eval'},
  {requestId:'c',action:'register',viewId:'x',title:'x',renderer:'html',resource:{fileId:'secret'}}])assert.equal((await f.request(request)).status,'error');
 assert.equal(f.host.catalog().length,0);assert.equal(f.events.length,1);
});
test('reload and removal reject stale work and keep owner-scoped declarations',async()=>{
 const f=await fixture();await f.request({requestId:'a',action:'register',viewId:'x',title:'x',renderer:'project'});
 await f.host.start('new');assert.equal(f.host.catalog().length,0);
 assert.equal((await f.request({requestId:'b',action:'reveal',viewId:'x'})).status,'error');
 await f.request({requestId:'c',action:'register',viewId:'x',title:'new',renderer:'project'},'plugin','new');
 await f.host.dispose('generation');assert.equal(f.host.catalog().length,1);
 await f.request({requestId:'d',action:'unregister',viewId:'x'},'plugin','new');assert.equal(f.host.catalog().length,0);
});
test('cancel and generation changes during resource authorization prevent late presentations',async()=>{
 let release,entered;const started=new Promise(resolve=>entered=resolve);
 const f=await fixture(async()=>{entered();await new Promise(resolve=>release=resolve);});
 await f.request({requestId:'a',action:'register',viewId:'x',title:'x',renderer:'file'});
 const pending=f.request({requestId:'b',action:'reveal',viewId:'x',resource:{fileId:'file'}});await started;
 await f.host.start('new');release();assert.equal((await pending).status,'error');
 assert.equal(f.events.some(event=>event.type==='workspace_present'),false);
 f.controller.abort();assert.equal((await f.request({requestId:'c',action:'capabilities'},'plugin','new')).status,'error');
});
test('failed catalog persistence rolls back declaration and removal atomically',async()=>{
 let fail=false;const host=new WorkspaceViews({taskId:'task',runId:()=> 'run',signal:new AbortController().signal,authorize:async()=>{},emit:async()=>{if(fail)throw Error('storage failed');}});
 await host.start('g');const request=value=>host.request('owner','g',{version:1,...value});
 fail=true;assert.equal((await request({requestId:'a',action:'register',viewId:'v',title:'v',renderer:'project'})).status,'error');assert.equal(host.catalog().length,0);
 fail=false;await request({requestId:'b',action:'register',viewId:'v',title:'v',renderer:'project',instance:'singleton'});
 fail=true;assert.equal((await request({requestId:'c',action:'unregister',viewId:'v'})).status,'error');assert.equal(host.catalog().length,1);
});
test('resource fields are constrained by renderer rather than accepted as routing overrides',async()=>{
 const f=await fixture();
 await f.request({requestId:'register',action:'register',viewId:'project',renderer:'project',title:'project'});
 assert.equal((await f.request({requestId:'show',action:'reveal',viewId:'project',resource:{fileId:'foreign'}})).status,'error');
 assert.equal(f.events.some(event=>event.type==='workspace_present'),false);
});
