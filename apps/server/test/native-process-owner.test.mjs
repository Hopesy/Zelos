import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,rm,readFile,writeFile,lstat} from 'node:fs/promises';
import {join,relative,resolve,isAbsolute} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {startOwnedProcess,newProcessOwnerName,processOwnerContext,recoverOwnedProcess} from '../dist/native-process-owner.mjs';

const windows=process.platform==='win32';
async function fixture(t){
 const temporary=process.env.ZELOS_TEST_TEMP||tmpdir(),root=await mkdtemp(join(temporary,'process-owner-')),env={...process.env,TEMP:root,TMP:root,TMPDIR:root};
 const owners=[];
 t.after(async()=>{for(const owner of owners)await owner.stop().catch(()=>{});const part=relative(resolve(temporary),root);assert.ok(part&&!part.startsWith('..')&&!isAbsolute(part));assert.equal((await lstat(root)).isSymbolicLink(),false);await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
 const start=async(args,extra={})=>{const owner=await startOwnedProcess({program:process.execPath,args,cwd:root,env,...extra});owners.push(owner);return owner;};
 return {root,env,start};
}
const alive=pid=>{try{process.kill(pid,0);return true;}catch(error){if(error.code==='ESRCH')return false;throw error;}};
async function until(predicate){for(let i=0;i<300;i++){const result=await predicate();if(result)return result;await delay(20);}throw Error('Process fixture timeout');}

test('Windows job starts before command code and preserves binary streams and Windows argv', {skip:!windows,timeout:30000},async t=>{
 const f=await fixture(t),expected=['中文 空格','a"b','trailing\\',''],chunks=[];
 const owner=await f.start(['-e',"let text='';process.stdin.on('data',b=>text+=b);process.stdin.on('end',()=>console.log(JSON.stringify({args:process.argv.slice(1),text,flag:process.env.ELECTRON_RUN_AS_NODE??null,value:process.env.ZELOS_OWNER_ENV})));",...expected],
  {env:{...f.env,ELECTRON_RUN_AS_NODE:undefined,ZELOS_OWNER_ENV:'中文环境'},onData:bytes=>chunks.push(bytes)});
 owner.write(Buffer.from('实际输入\n'));owner.endInput();const receipt=await owner.exited;
 assert.equal(receipt.activeProcesses,0);assert.equal(receipt.backend,'windows-job-object');assert.equal(await owner.primaryExited,0);
 assert.deepEqual(JSON.parse(Buffer.concat(chunks).toString()),{args:expected,text:'实际输入\n',flag:null,value:'中文环境'});assert.equal(alive(owner.pid),false);
});

test('a detached descendant remains owned after its parent exits and stops before receipt', {skip:!windows,timeout:30000},async t=>{
 const f=await fixture(t),pidPath=join(f.root,'descendant.pid'),output=join(f.root,'growth.bin');
 const worker=`const fs=require('fs');fs.writeFileSync(${JSON.stringify(pidPath)},String(process.pid));setInterval(()=>fs.appendFileSync(${JSON.stringify(output)},Buffer.alloc(64)),30);`;
 const owner=await f.start(['-e',`require('child_process').spawn(process.execPath,['-e',${JSON.stringify(worker)}],{detached:true,stdio:'ignore',windowsHide:true}).unref();`]);
 assert.equal(await owner.primaryExited,0);const pid=Number(await until(()=>readFile(pidPath,'utf8').catch(()=>null)));assert.equal(alive(pid),true);
 assert.equal(alive(owner.pid),false);assert.ok(owner.activeProcesses>=1);
 await until(()=>lstat(output).catch(()=>null));
 const receipt=await owner.stop();assert.equal(receipt.stopped,true);assert.equal(alive(pid),false);
 const before=(await lstat(output)).size;await delay(120);assert.equal((await lstat(output)).size,before);
});

test('owner abort kills a running process tree and a cancelled admission runs no user code', {skip:!windows,timeout:30000},async t=>{
 const f=await fixture(t),controller=new AbortController();const owner=await f.start(['-e','setInterval(()=>{},1000)'],{signal:controller.signal});controller.abort();
 assert.equal((await owner.exited).activeProcesses,0);assert.equal(alive(owner.pid),false);
 const cancelled=new AbortController();cancelled.abort();await assert.rejects(f.start(['-e',"require('fs').writeFileSync('unexpected','bad')"],{signal:cancelled.signal}),{name:'AbortError'});
 await assert.rejects(readFile(join(f.root,'unexpected')),{code:'ENOENT'});
});

test('host process termination closes the owner channel and reaps detached writers', {skip:!windows,timeout:30000},async t=>{
 const f=await fixture(t),pidPath=join(f.root,'orphan.pid');
 const module=new URL('../dist/native-process-owner.mjs',import.meta.url).href;
 const writer=`require('fs').writeFileSync(${JSON.stringify(pidPath)},String(process.pid));setInterval(()=>{},1000)`;
 const code=`import {startOwnedProcess} from ${JSON.stringify(module)};const owner=await startOwnedProcess({program:process.execPath,args:['-e',${JSON.stringify(writer)}],cwd:${JSON.stringify(f.root)}});process.send({owner:owner.ownerPid,pid:owner.pid});setInterval(()=>{},1000);`;
 const host=spawn(process.execPath,['--input-type=module','-e',code],{cwd:f.root,env:f.env,windowsHide:true,stdio:['ignore','ignore','pipe','ipc']});const exited=once(host,'exit');let errors='';host.stderr.on('data',bytes=>errors+=bytes);
 t.after(async()=>{if(host.exitCode===null&&host.signalCode===null){host.kill();await exited;}});
 const [message]=await once(host,'message');await until(()=>readFile(pidPath,'utf8').catch(()=>null));host.kill();await exited;
 await until(()=>!alive(message.owner)&&!alive(message.pid));assert.equal(errors,'');
});

test('startup cancellation and invalid programs leave no executable effects', {skip:!windows,timeout:30000},async t=>{
 const f=await fixture(t),controller=new AbortController();
 const starting=f.start(['-e',"require('fs').writeFileSync('unexpected','bad')"],{signal:controller.signal});controller.abort();
 await assert.rejects(starting,{name:'AbortError'});await assert.rejects(readFile(join(f.root,'unexpected')),{code:'ENOENT'});
 await assert.rejects(startOwnedProcess({program:join(f.root,'missing.exe'),cwd:f.root,env:f.env}),{code:'EXECUTION_OWNER_UNCONFIRMED'});
});

test('output sink failure terminates the owned tree and preserves the failure', {skip:!windows,timeout:30000},async t=>{
 const f=await fixture(t);
 const owner=await f.start(['-e',"setInterval(()=>process.stdout.write('data'),20)"],{onData:()=>{throw Error('sink failure');}});
 await assert.rejects(owner.exited,/sink failure/);assert.equal(alive(owner.pid),false);assert.equal(alive(owner.ownerPid),false);
});

test('forced owner loss closes the job while retaining an unconfirmed receipt', {skip:!windows,timeout:30000},async t=>{
 const f=await fixture(t),owner=await f.start(['-e','setInterval(()=>{},1000)']);
 process.kill(owner.ownerPid);await assert.rejects(owner.exited,{code:'EXECUTION_OWNER_UNCONFIRMED'});
 await until(()=>!alive(owner.pid));
});

test('blocked child input has bounded cancellation and keeps the unconfirmed outcome', {skip:!windows,timeout:30000},async t=>{
 const f=await fixture(t),owner=await f.start(['-e','setInterval(()=>{},1000)']);
 owner.write(Buffer.alloc(256*1024));await delay(150);
 const start=Date.now();await assert.rejects(owner.stop(),{code:'EXECUTION_OWNER_UNCONFIRMED'});
 assert.ok(Date.now()-start<10000);await until(()=>!alive(owner.pid)&&!alive(owner.ownerPid));
});

test('Windows exit code 259 is reported after the process handle is signalled', {skip:!windows,timeout:30000},async t=>{
 const f=await fixture(t),owner=await f.start(['-e','process.exit(259)']);
 await owner.exited;assert.equal(await owner.primaryExited,259);
});

test('durable Job identity rejects collision and verifies stop or absence in the original Windows session',{skip:!windows,timeout:30000},async t=>{
 const f=await fixture(t),context=await processOwnerContext(f.env),name=newProcessOwnerName();
 assert.equal((await recoverOwnedProcess({name,...context},f.env)).found,false);
 const owner=await f.start(['-e','setInterval(()=>{},1000)'],{name});assert.equal(owner.name,name);
 await assert.rejects(f.start(['-e',"require('fs').writeFileSync('duplicate-effect','bad')"],{name}),{code:'EXECUTION_OWNER_UNCONFIRMED'});
 await assert.rejects(readFile(join(f.root,'duplicate-effect')),{code:'ENOENT'});assert.equal(alive(owner.pid),true);
 await assert.rejects(recoverOwnedProcess({name,sessionId:context.sessionId+1},f.env),{code:'EXECUTION_OWNER_UNCONFIRMED'});assert.equal(alive(owner.pid),true);
 const receipt=await recoverOwnedProcess({name,...context},f.env);assert.equal(receipt.stopped,true);assert.equal(receipt.found,true);
 await owner.exited;assert.equal(alive(owner.pid),false);
 assert.equal((await recoverOwnedProcess({name,...context},f.env)).found,false);
});
