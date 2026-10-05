import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createPinia, setActivePinia } from 'pinia';
import { useZelos } from '../src/stores/zelos.ts';
import { workspaceIssue, workspaceConnection, needsLocalFolder } from '../src/lib/workspaces.ts';
const user={id:'owner',name:'Owner',settings:{}};
const space={id:'space',name:'Local project',execution_target:'desktop',device_id:'here',online:false,created:'now'};
const connected={online:true,phase:'online',ownerId:'owner',deviceId:'here',workspaceIds:['space']};
const fresh=()=>{setActivePinia(createPinia());return useZelos();};
const json=value=>new Response(JSON.stringify(value));
afterEach(()=>{delete globalThis.window;delete globalThis.localStorage;});

test('choosing a folder supersedes an older catalog and cannot select it after an account switch', async()=>{
  let finishCatalog,finishStatus;
  globalThis.fetch=async()=>json([space]);
  globalThis.window={zelosDesktop:{execution:{connect:async()=>connected,disconnect:async()=>{},status:async()=>connected,chooseWorkspace:async()=>({...space,device_id:'here',online:true})}}};
  const store=fresh();store.acceptUser(user);await store.connectDesktop();
  globalThis.fetch=async()=>new Promise(resolve=>finishCatalog=resolve);
  const oldCatalog=store.refreshWorkspaces();
  await store.chooseLocalWorkspace(space.id);
  finishCatalog(json([{...space,device_id:'old-computer'}]));await oldCatalog;
  assert.equal(store.workspaces[0].device_id,'here');
  window.zelosDesktop.execution.status=()=>new Promise(resolve=>finishStatus=resolve);
  const selection=store.chooseLocalWorkspace(space.id);await new Promise(resolve=>setImmediate(resolve));
  store.clearAccount();finishStatus(connected);
  assert.equal(await selection,null);assert.deepEqual(store.workspaces,[]);
});

test('startup does not select the last local folder; connection completion supersedes the initial offline catalog', async()=>{
  let finishConnect,finishOldCatalog,calls=0;
  globalThis.localStorage={getItem:()=>space.id,setItem:()=>assert.fail('selection must not persist')};
  globalThis.window={zelosDesktop:{execution:{connect:()=>new Promise(resolve=>finishConnect=resolve),status:async()=>connected}}};
  globalThis.fetch=async()=>++calls===1?new Promise(resolve=>finishOldCatalog=resolve):json([{...space,online:true}]);
  const store=fresh();store.acceptUser(user);const initial=store.refreshWorkspaces();
  assert.equal(store.composerWorkspaceId,'');assert.equal(store.executionStatus.phase,'connecting');
  assert.match(workspaceIssue(space,store.executionStatus),/正在准备/);
  const boot=store.connectDesktop();finishConnect(connected);await boot;
  finishOldCatalog(json([space]));await initial;
  assert.equal(store.workspaces[0].online,true);assert.equal(store.composerWorkspaceId,'');
  // A stale API response from another view still cannot override current local readiness.
  store.setWorkspaces([space]);assert.equal(workspaceIssue(store.workspaces[0],store.executionStatus),'');
  store.setComposerWorkspace(space.id);assert.equal(store.composerWorkspaceId,space.id);
});

test('disconnect/reconnect is reflected without reopening the picker and a different local folder is never executed', async()=>{
  let status=connected;
  globalThis.fetch=async()=>json([space]);
  globalThis.window={zelosDesktop:{execution:{connect:async()=>connected,status:async()=>status}}};
  const store=fresh();store.acceptUser(user);await store.connectDesktop();
  status={...connected,online:false,phase:'reconnecting'};await store.syncDesktopStatus();
  assert.match(workspaceIssue(space,store.executionStatus),/正在准备/);
  status=connected;await store.syncDesktopStatus();assert.equal(workspaceIssue(space,store.executionStatus),'');
  const elsewhere={...space,device_id:'old-computer',online:true};
  assert.equal(needsLocalFolder(elsewhere,store.executionStatus),true);
  assert.equal(workspaceConnection(elsewhere,store.executionStatus).online,false);
  assert.match(workspaceIssue(elsewhere,store.executionStatus),/选择当前电脑上的文件夹/);
  store.setWorkspaces([elsewhere]);
  await assert.rejects(store.createTask('run',undefined,[],{workspaceId:space.id}),/选择当前电脑上的文件夹/);
  assert.equal(workspaceIssue({...space,execution_target:'cloud'},status),'');
});

test('late connection and status responses cannot cross account sessions, including re-login to the same account', async()=>{
  const releases=[];globalThis.fetch=async()=>json([space]);
  globalThis.window={zelosDesktop:{execution:{connect:()=>new Promise(resolve=>releases.push(resolve)),disconnect:async()=>{},status:async()=>({...connected,ownerId:'someone-else'})}}};
  const store=fresh();store.acceptUser(user);const first=store.connectDesktop();
  store.clearAccount();store.acceptUser(user);const second=store.connectDesktop();
  releases[0]({...connected,deviceId:'stale'});await first;assert.equal(store.executionStatus.deviceId,undefined);
  releases[1](connected);await second;await store.syncDesktopStatus();
  assert.equal(store.executionStatus.deviceId,'here');
});
