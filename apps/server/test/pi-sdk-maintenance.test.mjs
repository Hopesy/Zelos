import test from 'node:test';
import storage from '../storage-layout.cjs';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,relative,isAbsolute} from 'node:path';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {SessionManager} from '@earendil-works/pi-coding-agent';
import {PluginProcess} from '../dist/plugin-process.js';

test('manual context operations run authorized worker lifecycle hooks and commit only completed stages', {timeout:120000}, async t=>{
 const directory=await mkdtemp(join(tmpdir(),'zelos-maintenance-parity-'));
 Object.assign(process.env,{DATA_DIR:directory,DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',PI_OFFLINE:'1',AGENT_MODEL:'fixture',AGENT_API_KEY:'maintenance-fixture',AGENT_BASE_URL:'http://127.0.0.1:1/v1'});
 const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js'),{AgentContext}=await import('../dist/agent-context.js'),{PluginPackages}=await import('../dist/plugin-packages.js');
 const app=await createApp(true),db=app.get(Database),context=app.get(AgentContext),packages=app.get(PluginPackages),http=app.getHttpAdapter().getInstance();
 const fixture=join(directory,'packages','fixture');await mkdir(fixture,{recursive:true});
 await writeFile(join(fixture,'package.json'),JSON.stringify({name:'maintenance-parity',type:'module',pi:{extensions:['index.mjs']}}));
 await writeFile(join(directory,'packages','settings.json'),JSON.stringify({packages:[fixture]}));
 await writeFile(join(fixture,'index.mjs'),`export default function(pi){
  pi.on('session_before_compact',async(event,ctx)=>{
   event.signal.throwIfAborted();ctx.ui.notify('COMPACT_HOOK_ENTERED');
   if(event.customInstructions==='CANCEL')return {cancel:true};
   if(event.customInstructions==='WAIT')await new Promise(done=>event.signal.addEventListener('abort',done,{once:true}));
   event.signal.throwIfAborted();
   return {compaction:{summary:'PLUGIN_COMPACTION',firstKeptEntryId:event.preparation.firstKeptEntryId,tokensBefore:event.preparation.tokensBefore,details:{nativeHook:true}}};
  });
  pi.on('session_before_tree',(event,ctx)=>{event.signal.throwIfAborted();ctx.ui.notify('TREE_HOOK_ENTERED');if(event.preparation.customInstructions==='CANCEL')return {cancel:true};return {summary:{summary:'PLUGIN_BRANCH_SUMMARY',details:{nativeHook:true}}};});
  pi.on('session_compact',(event,ctx)=>ctx.ui.notify('COMPACT_HOOK_FINISHED:'+event.fromExtension));
  pi.on('session_tree',(event,ctx)=>ctx.ui.notify('TREE_HOOK_FINISHED:'+event.fromExtension));
 }`);
 const response=await http.inject({method:'POST',url:'/api/auth/register',payload:{email:'maintenance@fixture.test',password:randomUUID(),name:'Maintenance'}});assert.equal(response.statusCode,201);const owner=response.json().id;
 const workspace=randomUUID();await db.query("INSERT INTO workspace_catalog(id,owner_id,name) VALUES($1,$2,'Maintenance')",[workspace,owner]);
 let loads=0,closes=0;
 packages.enabled=async()=>[{source:'fixture',revision:'1'}];
 packages.prepare=async()=>{loads++;const worker=PluginProcess.local(directory),catalog=await worker.request({type:'load',cwd:directory,packages:[{directory:join(directory,'packages')}]});assert.deepEqual(catalog.errors,[]);return {catalog,request:worker.request,release:async()=>{closes++;await worker.close();}};};
 const seeded=async(mode='full')=>{const id=randomUUID(),runtime=storage.session(directory,{id,owner_id:owner,workspace_id:workspace});await mkdir(runtime,{recursive:true});const manager=SessionManager.create(runtime,runtime);
  for(let n=0;n<9;n++){manager.appendMessage({role:'user',content:'USER_'+n+'u'.repeat(8000),timestamp:1});manager.appendMessage({role:'assistant',content:[{type:'text',text:'ANSWER_'+n+'a'.repeat(8000)}],api:'openai-completions',provider:'zelos',model:'fixture',stopReason:'stop',usage:{input:28000,output:100,cacheRead:0,cacheWrite:0,totalTokens:28100,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}},timestamp:2});}
  await db.query("INSERT INTO tasks(id,owner_id,workspace_id,title,prompt,status,session_path,permission_mode) VALUES($1,$2,$3,'Maintenance','Seed','cancelled',$4,$5)",[id,owner,workspace,manager.getSessionFile(),mode]);return {...await db.one('SELECT * FROM tasks WHERE id=$1',[id]),manager};};
 const wait=async task=>{for(let n=0;n<1000;n++){const row=await db.one('SELECT agent_state FROM tasks WHERE id=$1',[task.id]);if(row.agent_state.contextOperation&&!context.active.has(task.id))return row.agent_state.contextOperation;await delay(10);}throw Error('maintenance did not settle');};
 const start=async(task,instructions='',tree=false)=>{const version=(await context.detail(task)).version,idempotencyKey=randomUUID();await context.start(task,{idempotencyKey,version,...(tree?{targetId:task.manager.getEntries().find(e=>e.type==='message'&&e.message.role==='assistant').id,summarize:true}:{}),instructions});return idempotencyKey;};
 try{
  await t.test('custom compaction and tree summaries run in the worker without provider requests',async()=>{
   for(const tree of [false,true]){const task=await seeded();await start(task,'',tree);const op=await wait(task);assert.equal(op.status,'completed',JSON.stringify(op));const entries=SessionManager.open(task.session_path).getEntries();assert.ok(entries.some(e=>e.summary===(tree?'PLUGIN_BRANCH_SUMMARY':'PLUGIN_COMPACTION')));const notices=await db.rows("SELECT data FROM events WHERE task_id=$1 AND type='extension_notice'",[task.id]);assert.ok(notices.some(e=>e.data.message===(tree?'TREE_HOOK_FINISHED:true':'COMPACT_HOOK_FINISHED:true')));}
  });
  await t.test('hook veto and abort preserve original history, then the next operation succeeds',async()=>{
   for(const tree of [false,true]){const task=await seeded(),before=await readFile(task.session_path);await start(task,'CANCEL',tree);const op=await wait(task);assert.notEqual(op.status,'completed');assert.deepEqual(await readFile(task.session_path),before);await start(task,'',tree);assert.equal((await wait(task)).status,'completed');}
   const task=await seeded(),before=await readFile(task.session_path),id=await start(task,'WAIT');
   for(let n=0;n<300;n++){if(await db.one("SELECT id FROM events WHERE task_id=$1 AND type='extension_notice' AND data->>'message'='COMPACT_HOOK_ENTERED'",[task.id]))break;await delay(10);}
   await context.cancel(task,id);assert.equal((await wait(task)).status,'cancelled');assert.deepEqual(await readFile(task.session_path),before);
  });
  await t.test('maintenance cannot silently load an unapproved extension',async()=>{const task=await seeded('default'),before=await readFile(task.session_path),count=loads;await start(task);const op=await wait(task);assert.equal(op.status,'failed');assert.match(op.error,/授权/);assert.equal(loads,count);assert.deepEqual(await readFile(task.session_path),before);});
  assert.equal(loads,closes);
 }finally{await app.close();const inside=relative(resolve(tmpdir()),resolve(directory));assert.ok(inside.startsWith('zelos-maintenance-parity-')&&!inside.startsWith('..')&&!isAbsolute(inside));await rm(directory,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
});
