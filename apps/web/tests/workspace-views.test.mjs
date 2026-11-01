import test from 'node:test';import assert from 'node:assert/strict';
import {freshArtifacts,applyArtifactEvent,openWorkspaceView} from '../src/lib/artifact-state.ts';
import {reorderTabs,allowPresentation} from '../src/lib/workspace-views.ts';
import {WorkspacePageBridge} from '../src/lib/workspace-page-bridge.ts';
const view={id:'report',owner:'plugin',generation:'g',title:'报告',renderer:'file',resource:{fileId:'file'}};
test('native page events keep existing tab focus and ignore history replay while closing releases the tab',()=>{
 const state=freshArtifacts(),pageId='11111111-1111-4111-8111-111111111111';
 const event={type:'workspace_browser',data:{version:1,page:{pageId,title:'Browser'},reveal:true}};
 applyArtifactEvent(state,event,false);assert.equal(state.tabs.length,0);
 applyArtifactEvent(state,event);assert.equal(state.tabs.length,1);assert.equal(state.tabs[0].view.resource.pageId,pageId);
 openWorkspaceView(state,{id:'plugin-browser',owner:'plugin',generation:'g',renderer:'native-browser',title:'Plugin browser',resource:{pageId}});assert.equal(state.tabs.length,1);
 state.active='other';state.open=false;applyArtifactEvent(state,{...event,data:{...event.data,page:{pageId,title:'Updated'}}});
 assert.equal(state.tabs[0].title,'Updated');assert.equal(state.active,'other');assert.equal(state.open,false);
 applyArtifactEvent(state,{...event,data:{...event.data,closed:true}});assert.equal(state.tabs.length,0);
});
function fixture(){const state=freshArtifacts();state.runId='run';state.files=[{id:'file',kind:'artifact',name:'report.md'}];applyArtifactEvent(state,{type:'workspace_catalog',data:{version:1,generation:'g',views:[view]}});return state;}
function present(state,requestId='request',timing='immediate',live=true,extra={}){applyArtifactEvent(state,{type:'workspace_present',data:{version:1,requestId,runId:'run',generation:'g',view,timing,...extra}},live);}
test('explicit plugin presentation opens once and a closed view stays closed on duplicate or history',()=>{
 const state=fixture();present(state);assert.equal(state.tabs.length,1);assert.equal(state.open,true);
 state.tabs=[];state.open=false;present(state);present(state,'history','immediate',false);assert.equal(state.tabs.length,0);assert.equal(state.open,false);
});
test('delivery waits for final text and honors manual selection and pinned state',()=>{
 for(const protect of ['manual','pinned','none']){const state=fixture();present(state,'delivery','delivery');assert.equal(state.open,false);
 if(protect==='manual')state.manualRun='run';if(protect==='pinned')state.pinned=true;
 applyArtifactEvent(state,{id:'final',type:'message_frame',data:{runId:'run',responsePhase:'final',blocks:[{type:'text',text:'done'}]}});
 assert.equal(state.open,protect==='none');assert.equal(state.pendingViews.length,0);}
});
test('old runs, removed declarations and stale generations do not open views',()=>{
 const state=fixture();present(state,'old-run','immediate',true,{runId:'old'});present(state,'old-generation','immediate',true,{generation:'old'});assert.equal(state.open,false);
 applyArtifactEvent(state,{type:'workspace_catalog',data:{version:1,generation:'g',views:[]}});present(state,'removed');assert.equal(state.open,false);
});
test('reload closes plugin views while host subtask views remain available',()=>{
 const state=fixture();present(state);openWorkspaceView(state,{id:'child',owner:'host',generation:'1',title:'子任务',renderer:'subtask',resource:{taskId:'child'}});
 applyArtifactEvent(state,{type:'workspace_catalog',data:{version:1,generation:'next',views:[]}});assert.equal(state.tabs.length,1);assert.equal(state.tabs[0].view.owner,'host');
});
test('passive updates preserve focus and tab reordering preserves identities',()=>{
 const state=fixture();present(state,'passive','passive');assert.equal(state.tabs.length,0);present(state);
 state.active='other';present(state,'update','passive');assert.equal(state.active,'other');
 const tabs=[{key:'a'},{key:'b'},{key:'c'}];assert.deepEqual(reorderTabs(tabs,'a','c').map(tab=>tab.key),['b','c','a']);assert.equal(reorderTabs(tabs,'missing','a'),tabs);
});
test('page bridge checks window, nonce, visibility, version and size before offering a draft',()=>{
 const bridge=new WorkspacePageBridge(),value={type:'zelos-workspace-request',version:1,nonce:bridge.nonce,requestId:'one',action:'draft',text:'复核结果'};
 assert.equal(bridge.receive(value,false,true),undefined);assert.equal(bridge.receive(value,true,false),undefined);assert.equal(bridge.receive({...value,nonce:'old'},true,true),undefined);
 assert.equal(bridge.receive({...value,requestId:'large',text:'x'.repeat(8001)},true,true).reply.status,'error');
 assert.equal(bridge.receive(value,true,true).draft.text,'复核结果');assert.equal(bridge.receive(value,true,true).draft,undefined);
 assert.equal(bridge.complete('one',true).status,'drafted');assert.equal(bridge.receive(value,true,true).reply.status,'drafted');
 bridge.close();assert.equal(bridge.receive({...value,requestId:'two'},true,true),undefined);
});
test('singleton views update their resource and workspace capacity preserves existing tabs',()=>{
 const state=fixture(),child={id:'child',owner:'host',generation:'1',title:'子任务',renderer:'subtask',instance:'singleton',resource:{taskId:'first'}};
 openWorkspaceView(state,child);openWorkspaceView(state,{...child,resource:{taskId:'second'}});assert.equal(state.tabs.length,1);assert.equal(state.tabs[0].view.resource.taskId,'second');
 for(let i=0;i<35;i++)openWorkspaceView(state,{...child,instance:'resource',resource:{taskId:'child'+i}});
 assert.equal(state.tabs.length,30);assert.ok(state.viewError.includes('30'));assert.equal(state.tabs[0].view.resource.taskId,'second');
});
test('subtask auto reveal respects pinned views and prior explicit presentation; replay restores launch resources silently',()=>{
 const state=fixture();state.pinned=true;assert.equal(allowPresentation(state,'subtasks'),false);assert.equal(allowPresentation(state,'explicit'),true);
 state.pinned=false;state.presentedRuns=['run'];assert.equal(allowPresentation(state,'subtasks'),false);
 state.views[0]={...view,resource:undefined};present(state,'history','immediate',false);assert.equal(state.views[0].resource.fileId,'file');assert.equal(state.open,false);
});
