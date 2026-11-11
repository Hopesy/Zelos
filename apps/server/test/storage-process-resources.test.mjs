import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile,readdir,lstat} from 'node:fs/promises';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {ProcessStorage} from '../dist/storage-process.mjs';
import {McpRuntime} from '../dist/mcp-runtime.js';
import {prepareCapability} from '../dist/capability-artifacts.mjs';
import {openStorageLedger} from '../dist/storage-ledger.mjs';
import {StorageResources} from '../dist/storage-resources.mjs';
import {collectStorageResources} from '../dist/storage-gc.mjs';
import {resolveStorageRetention} from '../dist/storage-retention.mjs';
import {capabilityFixture} from './helpers/capability-fixture.mjs';

const windows={skip:process.platform!=='win32',timeout:15000};
const policy=resolveStorageRetention({storage:{retention:{categories:{capability:{keepVersions:0}}}}});
async function fixture(t){
 assert.ok(process.env.ZELOS_TEST_TEMP);const f=await capabilityFixture(t);
 await mkdir(join(f.root,'state'));await writeFile(join(f.root,'state','layout.json'),JSON.stringify({version:3,scope:'local'}));
 await writeFile(join(f.root,'settings.json'),JSON.stringify({storage:{cleanup:{enabled:false}}}));
 f.work=join(f.root,'work');await mkdir(f.work);await f.seed();f.processes=new ProcessStorage(f.root);
 f.prepare=async taskId=>{const budget=await f.processes.prepare({taskId,workspaceId:'shared',project:f.work});f.beforeCleanup(()=>budget.finish());return budget;};
 return f;
}
async function inspect(f,ready){
 const ledger=await openStorageLedger(ready.resource.coordinator);f.beforeCleanup(()=>ledger.close());
 const resources=new StorageResources(ledger),rows=ledger.db.prepare("SELECT * FROM resources WHERE state='ready'").all();assert.equal(rows.length,4);
 return {ledger,resources,leases:n=>{for(const row of rows)assert.equal(resources.leases(row.id),n,row.family);},collect:async()=>{
  let deleted=0;for(const root of ledger.db.prepare('SELECT id FROM roots').all())deleted+=(await collectStorageResources(resources,root.id,{policy,now:Date.now()+40*86400000})).deletedResources;return deleted;
 }};
}
test('parallel Job generations protect the shared closure, retain on failed stop and release independently',windows,async t=>{
 const f=await fixture(t),a=await f.prepare('a'),b=await f.prepare('b');
 const [ready]=await Promise.all([a,b].map(budget=>prepareCapability(f.ref,f.cache,undefined,undefined,{use:budget.resources})));
 const check=await inspect(f,ready);check.leases(2);
 const owners=await Promise.all([a,b].map(budget=>budget.launch({program:process.execPath,args:['-e','setInterval(()=>{},1000)'],cwd:f.work})));
 for(const owner of owners)process.kill(owner.pid,0);
 assert.equal(await check.collect(),0);
 await assert.rejects(a.finish(async()=>{throw Error('stop pending');}),/stop pending/);check.leases(2);
 await a.finish();assert.throws(()=>process.kill(owners[0].pid,0),{code:'ESRCH'});check.leases(1);assert.equal(await check.collect(),0);process.kill(owners[1].pid,0);
 await b.finish();check.leases(0);assert.equal(await check.collect()+await check.collect(),4);await assert.rejects(lstat(ready.runtime),{code:'ENOENT'});
});
test('host crash recovery releases only the stopped generation across capability coordinators',windows,async t=>{
 const f=await fixture(t),live=await f.prepare('live'),ready=await prepareCapability(f.ref,f.cache,undefined,undefined,{use:live.resources}),check=await inspect(f,ready);
 const other=await fixture(t),otherReady=await prepareCapability(other.ref,other.cache),otherCheck=await inspect(other,otherReady);assert.notEqual(ready.resource.coordinator,otherReady.resource.coordinator);
 const marker=join(f.root,'child-ready.json'),processModule=new URL('../dist/storage-process.mjs',import.meta.url).href,capabilityModule=new URL('../dist/capability-artifacts.mjs',import.meta.url).href;
 const childState=join(f.root,'child-state'),restarted=new ProcessStorage(childState,{home:f.root});
 const code=`import{ProcessStorage}from ${JSON.stringify(processModule)};import{prepareCapability}from ${JSON.stringify(capabilityModule)};import{writeFile,rename}from'node:fs/promises';const host=new ProcessStorage(${JSON.stringify(childState)},{home:${JSON.stringify(f.root)}}),budget=await host.prepare({taskId:'crashed',workspaceId:'shared',project:${JSON.stringify(f.work)}});await prepareCapability(${JSON.stringify(f.ref)},${JSON.stringify(f.cache)},undefined,undefined,{use:budget.resources});const owner=await budget.launch({program:process.execPath,args:['-e','setInterval(()=>{},1000)'],cwd:${JSON.stringify(f.work)}});await writeFile(${JSON.stringify(marker+'.tmp')},JSON.stringify({pid:owner.pid}));await rename(${JSON.stringify(marker+'.tmp')},${JSON.stringify(marker)});setInterval(()=>{},1000);`;
 const extra=`await prepareCapability(${JSON.stringify(other.ref)},${JSON.stringify(other.cache)},undefined,undefined,{use:budget.resources});`;
 const child=spawn(process.execPath,['--input-type=module','-e',code.replace('const owner=',extra+'const owner=')],{windowsHide:true,stdio:['ignore','ignore','pipe']});let errors='';child.stderr.on('data',value=>errors+=value);
 f.beforeCleanup(async()=>{if(child.exitCode===null&&child.signalCode===null){const done=once(child,'exit');child.kill();await done;}await restarted.recover();});
 let markerValue;for(let n=0;n<250&&!markerValue;n++){markerValue=await readFile(marker,'utf8').then(JSON.parse).catch(()=>null);if(!markerValue)await delay(20);}assert.ok(markerValue,errors);check.leases(2);
 const done=once(child,'exit');child.kill();await done;check.leases(2);otherCheck.leases(1);assert.equal(await check.collect(),0);
 await restarted.recover();assert.throws(()=>process.kill(markerValue.pid,0),{code:'ESRCH'});check.leases(1);otherCheck.leases(0);assert.equal(await check.collect(),0);
 await live.finish();check.leases(0);assert.equal(await check.collect()+await check.collect(),4);
});
test('a damaged resource journal preserves leases until its original coordinator identity is restored',windows,async t=>{
 const f=await fixture(t),budget=await f.prepare('journal'),ready=await prepareCapability(f.ref,f.cache,undefined,undefined,{use:budget.resources}),check=await inspect(f,ready);
 await Promise.all(Array.from({length:4},()=>budget.resources.retain(ready.resource)));check.leases(1);
 const directory=join(budget.privateRoot,'resource-uses'),files=await readdir(directory);assert.equal(files.length,1);
 const path=join(directory,files[0]),original=await readFile(path);await writeFile(path,JSON.stringify({version:1,coordinator:f.work}));
 await assert.rejects(budget.finish(),{code:'STORAGE_INVALID_SCOPE'});check.leases(1);assert.equal(await check.collect(),0);
 await writeFile(path,original);await budget.finish();check.leases(0);
});
test('real MCP session reuse retains one generation and final release returns its capability closure',windows,async t=>{
 const f=await fixture(t),prepare=f.processes.prepare.bind(f.processes);let ready,created=0;
 // Supply a tiny local capability at the host preparation boundary, then exercise
 // the real MCP client/owned process and conversation release path.
 f.processes.prepare=async(...args)=>{const budget=await prepare(...args);try{ready=await prepareCapability(f.ref,f.cache,undefined,undefined,{use:budget.resources});created++;return budget;}catch(error){await budget.finish();throw error;}};
 const program=join(f.work,'mcp.cjs');await writeFile(program,`require('node:readline').createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);let result;if(m.method==='initialize')result={protocolVersion:'2025-03-26',capabilities:{tools:{}},serverInfo:{name:'leases',version:'1'}};else if(m.method==='tools/list')result={tools:[{name:'pid',description:'process identity',inputSchema:{type:'object',properties:{}}}]};else if(m.method==='tools/call')result={content:[{type:'text',text:String(process.pid)}]};if(m.id!==undefined)process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result})+'\\n');});`);
 const runtime=new McpRuntime(4,f.processes);f.beforeCleanup(()=>runtime.close());
 const input={connection:{transport:'stdio',command:process.execPath,args:[program]},cwd:f.work,stateDir:f.root,cloud:false,timeoutMs:5000,sessionKey:'conversation',scope:{taskId:'mcp',workspaceId:'shared',runId:'first'}};
 assert.equal((await runtime.request({...input,operation:{action:'scan'}})).tools[0].name,'pid');
 const check=await inspect(f,ready);check.leases(1);
 const result=await runtime.request({...input,scope:{...input.scope,runId:'second'},operation:{action:'call',tool:'pid',args:{}}}),pid=Number(result.content[0].text);process.kill(pid,0);assert.equal(created,1);
 await runtime.closeMatching((_key,scope)=>scope?.runId==='first');check.leases(1);process.kill(pid,0);
 await runtime.closeMatching((_key,scope)=>scope?.runId==='second');check.leases(0);assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});assert.equal(await check.collect()+await check.collect(),4);
});
