import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,lstat,readdir,rm,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,relative,resolve,isAbsolute} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {RunAuthorityClient} from '../dist/executor/run-authority.js';
import {LegacyReleaseMarkers} from '../dist/executor/release-markers.js';
import {LocalExecutor} from '../dist/executor/local.js';
const scope=()=>({taskId:randomUUID(),runId:randomUUID(),workspaceId:randomUUID()});
const sha=value=>createHash('sha256').update(value).digest('hex');
const disposals=new Map();
const dispose=(root,callback)=>disposals.get(root).push(callback);
async function fixture(t){
 const root=await mkdtemp(join(tmpdir(),'run-authority-'));disposals.set(root,[]);t.after(async()=>{for(const callback of disposals.get(root).reverse())await callback();disposals.delete(root);const rel=relative(resolve(tmpdir()),root);assert.ok(rel&&!rel.startsWith('..')&&!isAbsolute(rel));await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});});return root;
}
async function marker(root,value){
 const file=join(root,'command-logs',value.taskId,'.released-'+sha(JSON.stringify([value.taskId,value.runId,value.workspaceId]))+'.json');
 await mkdir(join(file,'..'),{recursive:true});await writeFile(file,JSON.stringify({...value,released:true}));return file;
}

test('authority nonces are one-shot, cancelled replies stay inert, and connection loss settles outstanding checks',async()=>{
 const sent=[],client=new RunAuthorityClient(message=>sent.push(message));
 const abort=new AbortController(),first=client.authorize({id:'call'},abort.signal),rejected=assert.rejects(first,/cancelled/);
 abort.abort(Error('cancelled'));await rejected;
 const second=client.authorize({id:'call'},new AbortController().signal);let settled=false;void second.then(()=>settled=true);
 client.receive({type:'run-authority-result',id:sent[0].id,ok:true});await Promise.resolve();assert.equal(settled,false);
 client.receive({type:'run-authority-result',id:sent[1].id,ok:true});await second;
 const held=client.retire(scope()),offline=assert.rejects(held,{code:'DEVICE_UNAVAILABLE'});client.close();await offline;
 await assert.rejects(client.retire(scope()),{code:'DEVICE_UNAVAILABLE'});assert.equal(client.pending.size,0);
});

test('authority control has a fixed concurrency limit and failed sends release their slot',async()=>{
 const client=new RunAuthorityClient(()=>{}),pending=[];
 for(let i=0;i<32;i++)pending.push(assert.rejects(client.retire(scope()),{code:'DEVICE_UNAVAILABLE'}));
 await assert.rejects(client.retire(scope()),{code:'EXECUTION_CONTROL_CAPACITY'});client.close();await Promise.all(pending);
 const broken=new RunAuthorityClient(()=>{throw Error('transport failure');});await assert.rejects(broken.retire(scope()),/transport failure/);assert.equal(broken.pending.size,0);
});

test('legacy marker collection requires durable confirmation and rejects changed files and links',async t=>{
 const root=await fixture(t),a=scope(),b=scope(),c=scope();
 const first=await marker(root,a),second=await marker(root,b),outside=join(root,'outside.json');await writeFile(outside,'outside');
 const third=await marker(root,c);await rm(third);await symlink(outside,third).catch(async error=>{if(error.code!=='EPERM')throw error;await mkdir(third);});
 let fail=true,change=true;const calls=[];
 const collector=new LegacyReleaseMarkers(root,async value=>{calls.push(value);if(value.taskId===a.taskId&&fail)throw Error('server unavailable');if(value.taskId===b.taskId&&change)await writeFile(second,'changed');});
 dispose(root,()=>collector.close());await collector.collect();
 assert.ok(await lstat(first));assert.equal(await readFile(second,'utf8'),'changed');assert.equal(await readFile(outside,'utf8'),'outside');assert.equal(calls.some(value=>value.taskId===c.taskId),false);
 fail=false;change=false;await marker(root,b);await collector.collect();
 await assert.rejects(lstat(first),{code:'ENOENT'});await assert.rejects(lstat(second),{code:'ENOENT'});assert.equal(collector.status.removed,2);
});

test('marker scans are bounded and progress through large histories without removing logs',async t=>{
 const root=await fixture(t),value=scope(),directory=join(root,'command-logs',value.taskId);await mkdir(directory,{recursive:true});
 for(let i=0;i<140;i++)await writeFile(join(directory,String(i)+'.log'),'kept');
 const old=await marker(root,value),collector=new LegacyReleaseMarkers(root,async()=>{});dispose(root,()=>collector.close());
 await collector.collect();assert.ok(collector.status.examined<=128);
 for(let i=0;i<4;i++)await collector.collect();await assert.rejects(lstat(old),{code:'ENOENT'});assert.equal((await readdir(directory)).length,140);
});

test('authority-mode releases create no tombstone files and late commands remain rejected after executor restart',{skip:process.platform!=='win32',timeout:30000},async t=>{
 const root=await fixture(t),state=join(root,'state'),project=join(root,'project');await mkdir(project);
 const value=scope(),grant={id:value.workspaceId,root:project,name:'Test'},released=new Set();
 const key=s=>JSON.stringify([s.taskId,s.runId,s.workspaceId]);
 const authority={authorize:async(call,signal)=>{signal.throwIfAborted();if(released.has(key(call)))throw Object.assign(Error('released run'),{code:'EXECUTION_RUN_RELEASED'});},retire:async s=>{released.add(key(s));}};
 let executor=new LocalExecutor(state,[grant],async()=>true);executor.setRunAuthority(authority);dispose(root,()=>executor.close());
 const call=extra=>({version:2,id:randomUUID(),...value,tool:'powershell',args:{command:'Write-Output verified'},deadline:null,...extra});
 assert.equal((await executor.execute(call())).status,'completed');
 await executor.releaseRun(value.taskId,value.runId,value.workspaceId);
 for(let i=0;i<1100;i++)await executor.releaseRun(value.taskId,'historical-'+i,value.workspaceId);
 assert.equal((await readdir(join(state,'command-logs',value.taskId))).filter(name=>name.startsWith('.released-')).length,0);
 assert.equal(executor.commandLogs.released.size,0);
 await executor.close();executor=new LocalExecutor(state,[grant],async()=>true);executor.setRunAuthority(authority);
 const late=await executor.execute(call({args:{command:'Set-Content late-effect bad'}}));assert.equal(late.status,'failed');assert.equal(late.error.code,'EXECUTION_RUN_RELEASED');await assert.rejects(readFile(join(project,'late-effect')),{code:'ENOENT'});
 assert.equal((await executor.execute(call({runId:'new-run'}))).status,'completed');
});

test('release during an outstanding authority check prevents shell creation and all command effects',{skip:process.platform!=='win32',timeout:15000},async t=>{
 const root=await fixture(t),project=join(root,'project');await mkdir(project);const value=scope();let answer,started;
 const entered=new Promise(resolve=>started=resolve),executor=new LocalExecutor(join(root,'state'),[{id:value.workspaceId,root:project,name:'Test'}],async()=>true);dispose(root,()=>executor.close());
 executor.setRunAuthority({authorize:async()=>{started();await new Promise(resolve=>answer=resolve);},retire:async()=>{}});
 const pending=executor.execute({version:2,id:randomUUID(),...value,tool:'powershell',args:{command:'Set-Content late-effect bad'},deadline:null});await entered;
 let released=false;const release=executor.releaseRun(value.taskId,value.runId,value.workspaceId).then(()=>{released=true;});
 // Release now waits for every in-flight tool to settle. The synthetic
 // authority deliberately ignores cancellation until its deferred reply.
 await new Promise(resolve=>setTimeout(resolve,20));assert.equal(released,false);answer();await release;assert.equal((await pending).status,'failed');
 assert.equal(executor.commandLogs.groups.size,0);await assert.rejects(readFile(join(project,'late-effect')),{code:'ENOENT'});
});
