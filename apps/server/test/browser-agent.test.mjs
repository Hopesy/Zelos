import 'reflect-metadata';
import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,writeFile} from 'node:fs/promises';import {join} from 'node:path';import {tmpdir} from 'node:os';import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';import {setTimeout as delay} from 'node:timers/promises';
import {browserElectron} from './helpers/browser-electron.mjs';
import {answerTitleRequest} from './helpers/model-title-fixture.mjs';
import {createRequire} from 'node:module';import {fileURLToPath,pathToFileURL} from 'node:url';

test('HTTP task -> Pi -> authenticated desktop worker -> Electron browser -> persistent workspace events',{timeout:100000},async t=>{
 // Keep the isolated root compact; private executor Skill paths add identities.
 const directory=await mkdtemp(join(tmpdir(),'ba-')),root=join(directory,'workspace');await mkdir(root);
 const artifacts=process.env.ZELOS_TEST_ARTIFACTS||directory;await mkdir(artifacts,{recursive:true});
 let step=0,app,browser,vite,cookie='';const requests=[];
 const web=createServer((_req,res)=>{res.writeHead(200,{'Content-Type':'text/html'});res.end('<!doctype html><title>Pi Browser Integration</title><h1>Native browser fixture</h1><label>Project <input></label>');});await new Promise(resolve=>web.listen(0,'127.0.0.1',resolve));
 const model=createServer(async(req,res)=>{
  let raw='';for await(const chunk of req)raw+=chunk;const input=JSON.parse(raw);if(answerTitleRequest(input,res))return;requests.push(input);
  const next=[['browser',{action:'open',url:`http://127.0.0.1:${web.address().port}`}],['browser',{action:'observe'}],['finish_task',{outcome:'completed',summary:'Native browser integration complete',checks:[{label:'Chromium page',passed:true,evidence:'AX snapshot from native page'}]}]][step++];
  const delta=next?{role:'assistant',tool_calls:[{index:0,id:randomUUID(),type:'function',function:{name:next[0],arguments:JSON.stringify(next[1])}}]}:{role:'assistant',content:'Browser complete'};
  res.writeHead(200,{'content-type':'text/event-stream'});res.end('data: '+JSON.stringify({id:randomUUID(),object:'chat.completion.chunk',created:1,model:'fixture',choices:[{index:0,delta,finish_reason:next?'tool_calls':'stop'}]})+'\n\ndata: [DONE]\n\n');
 });await new Promise(resolve=>model.listen(0,'127.0.0.1',resolve));
 const env={DATA_DIR:join(directory,'backend'),ZELOS_HOME:join(directory,'home'),DATABASE_URL:'',NODE_ENV:'test',ZELOS_LAUNCHER:'1',ALLOW_REGISTRATION:'true',PI_OFFLINE:'1',AGENT_MODEL:'fixture',AGENT_API_KEY:'local-browser-fixture',AGENT_BASE_URL:`http://127.0.0.1:${model.address().port}/v1`};
 const previous=Object.fromEntries(Object.keys(env).map(key=>[key,process.env[key]]));Object.assign(process.env,env);
 try{
  const {createApp}=await import('../dist/app.js'),{SandboxService}=await import('../dist/sandbox.js'),{WorkspacesService}=await import('../dist/workspaces.js'),{PluginPackages}=await import('../dist/plugin-packages.js'),{Database}=await import('../dist/database.js');
  for(const Type of [SandboxService,WorkspacesService,PluginPackages])t.mock.method(Type.prototype,'onApplicationBootstrap',async()=>{});
  app=await createApp(true);await app.listen(0,'127.0.0.1');const origin=await app.getUrl();
  const api=async(method,path,payload,auth=cookie)=>{const response=await fetch(origin+'/api'+path,{method,headers:{...(auth?{cookie:auth}:{}),...(payload?{'content-type':'application/json'}:{})},body:payload?JSON.stringify(payload):undefined});const text=await response.text();assert.ok(response.ok,text);return {data:JSON.parse(text),cookie:response.headers.get('set-cookie')?.split(';')[0]};};
  const user=await api('POST','/auth/register',{email:'browser@fixture.test',name:'Browser',password:randomUUID()});cookie=user.cookie;
  browser=await browserElectron(join(directory,'e'));
  const workspace=await browser.call('connect',{}, {origin,cookie,node:process.execPath,root});
  const task=(await api('POST','/tasks',{prompt:'Use the native browser to inspect the fixture.',workspaceId:workspace.id,permissionMode:'full'})).data;
  let done;for(let i=0;i<1400;i++){done=(await api('GET','/tasks/'+task.id)).data;if(!['queued','running'].includes(done.status))break;await delay(30);}
  assert.equal(done.status,'completed',JSON.stringify({error:done.error,tools:done.events.filter(event=>event.type==='tool_end')}));
  assert.ok(requests[0].tools.some(tool=>tool.function.name==='browser'));
  assert.match(JSON.stringify(requests),/Native browser fixture/);
  const pages=done.events.filter(event=>event.type==='workspace_browser');assert.ok(pages.length>=2);assert.ok(pages.every(event=>event.data.taskId===task.id));
  assert.equal(new Set(pages.map(event=>event.data.page.pageId)).size,1);
  const calls=await app.get(Database).rows('SELECT status FROM execution_calls WHERE task_id=$1',[task.id]);assert.ok(calls.length>=3);assert.ok(calls.every(call=>call.status==='completed'));
  const scope={origin,ownerId:user.data.id,taskId:task.id,workspaceId:workspace.id};
  assert.equal((await browser.call('execute',scope,{action:'list'})).pages.length,1);
  const other=await api('POST','/auth/register',{email:'other-browser@fixture.test',name:'Other',password:randomUUID()},'');
  assert.equal((await fetch(origin+'/api/tasks/'+task.id,{headers:{cookie:other.cookie}})).status,404);
  await browser.call('execute',scope,{action:'open',url:`http://127.0.0.1:${web.address().port}`});
  const require=createRequire(new URL('../../web/package.json',import.meta.url)),{createServer:createVite}=await import(pathToFileURL(require.resolve('vite')).href);
  vite=await createVite({root:fileURLToPath(new URL('../../web',import.meta.url)),server:{host:'127.0.0.1',port:0,strictPort:false}});await vite.listen();
  const ui=`http://127.0.0.1:${vite.httpServer.address().port}/tests/browser-ui.html?task=${task.id}&owner=${user.data.id}`;
  await browser.call('ui',scope,{url:ui});
  const evaluate=expression=>browser.call('ui-evaluate',scope,{expression});
  const wait=async predicate=>{for(let i=0;i<150;i++){const value=await predicate();if(value)return value;await delay(40);}throw Error('Browser UI condition timed out');};
  const tabs=await wait(async()=>{const values=await evaluate('window.browserFixture?.tabs()');return values?.length===2&&values;});assert.equal(tabs.length,2);
  await wait(()=>evaluate('!!document.querySelector(".browser-viewport")'));
  await wait(async()=>(await browser.call('inspect',scope,{pageId:tabs[0].pageId,expression:'document.title'})).shown);
  await evaluate('document.querySelectorAll("[role=tab]")[1].click()');
  await wait(async()=>(await browser.call('inspect',scope,{pageId:tabs[1].pageId,expression:'1'})).shown);
  await evaluate('document.querySelectorAll("[role=tab]")[0].click()');
  await wait(async()=>(await browser.call('inspect',scope,{pageId:tabs[0].pageId,expression:'1'})).shown);
  await evaluate('document.querySelector("#collapse-browser").click()');
  await wait(async()=>!(await browser.call('inspect',scope,{pageId:tabs[0].pageId,expression:'1'})).shown);
  await evaluate('document.querySelector("#restore-browser").click()');
  await wait(async()=>(await browser.call('inspect',scope,{pageId:tabs[0].pageId,expression:'1'})).shown);
  await evaluate('Array.from(document.querySelectorAll(".browser-control button")).find(b=>b.textContent.includes("接管")).click()');
  await wait(async()=>(await browser.call('execute',scope,{action:'list'})).pages[0].mode==='human');
  await wait(()=>evaluate('document.querySelector(".browser-control")?.textContent.includes("用户接管中")'));
  await browser.call('inspect',scope,{pageId:tabs[0].pageId,expression:'document.querySelector("input").value="UI preserved"'});
  const screenshot=await browser.call('ui-shot',scope);await writeFile(join(artifacts,'browser-workspace.png'),Buffer.from(screenshot.image,'base64'));
  await browser.call('ui',scope,{url:ui});await wait(()=>evaluate('window.browserFixture?.tabs()?.length===2'));
  await wait(async()=>(await browser.call('inspect',scope,{pageId:tabs[0].pageId,expression:'1'})).shown);
  assert.equal((await browser.call('inspect',scope,{pageId:tabs[0].pageId,expression:'document.querySelector("input").value'})).value,'UI preserved');
  await evaluate('document.querySelector(".artifact-tab-close").click()');
  await wait(async()=>(await browser.call('execute',scope,{action:'list'})).pages.length===1);
  await wait(()=>evaluate('document.querySelectorAll(".artifact-tab-close").length===1'));
  await evaluate('document.querySelector(".artifact-tab-close").click()');
  await wait(async()=>(await browser.call('execute',scope,{action:'list'})).pages.length===0);
  await writeFile(join(artifacts,'browser-agent-evidence.json'),JSON.stringify({taskId:task.id,workspaceId:workspace.id,requests:requests.length,pages:pages.map(event=>event.data),receipts:calls},null,2));
 }finally{
  await browser?.stop();await vite?.close();await app?.close();web.closeAllConnections();model.closeAllConnections();await Promise.all([new Promise(resolve=>web.close(resolve)),new Promise(resolve=>model.close(resolve))]);
  for(const [key,value]of Object.entries(previous))if(value===undefined)delete process.env[key];else process.env[key]=value;
  await rm(directory,{recursive:true,force:true,maxRetries:5,retryDelay:200});
 }
});
