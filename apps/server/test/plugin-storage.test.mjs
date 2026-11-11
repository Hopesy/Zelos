import 'reflect-metadata';
import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,readdir,rename,rmdir,unlink} from 'node:fs/promises';
import {join} from 'node:path';import {randomUUID} from 'node:crypto';import {setTimeout as delay} from 'node:timers/promises';
import {spawn} from 'node:child_process';import {once} from 'node:events';
import {PluginProcess} from '../dist/plugin-process.js';
import {preparePrivateProcess,wireAdmission,recoverPrivateProcesses} from '../dist/plugin-storage.mjs';
import {WireReceiver} from '../dist/plugin-wire.mjs';
import {openStorageLedger} from '../dist/storage-ledger.mjs';
import {storageLocation} from '../dist/storage-governance.mjs';
import {listExecutionStorage} from '../dist/storage-execution.mjs';
const windows={skip:process.platform!=='win32',timeout:35000};
async function fixture(limits={}){
 assert.ok(process.env.ZELOS_TEST_TEMP);const home=await mkdtemp(join(process.env.ZELOS_TEST_TEMP,'pt-'));await mkdir(join(home,'state'));
 await writeFile(join(home,'state','layout.json'),JSON.stringify({version:3,scope:'local'}));await writeFile(join(home,'settings.json'),JSON.stringify({storage:{cleanup:{enabled:false},budget:{limits}}}));
 const scope={home,stateDir:home,ownerId:randomUUID(),workspaceId:randomUUID(),taskId:randomUUID()};return {home,scope,records:()=>listExecutionStorage(home,{kind:'desktop-process'})};
}
async function emptyLedger(home){const ledger=await openStorageLedger((await storageLocation(home)).directory);try{assert.equal(ledger.db.prepare("SELECT COUNT(*) AS n FROM operations WHERE status='held'").get().n,0);}finally{ledger.close();}}
const wait=async fn=>{for(let i=0;i<200;i++){const value=await fn();if(value)return value;await delay(30);}throw Error('Expected cleanup did not finish');};
test('wire declarations compete atomically and replaced spool directories retain their files',windows,async()=>{
 const f=await fixture({taskMiB:1}),{budget,descriptor}=await preparePrivateProcess(f.scope),directory=join(budget.privateRoot,'host');
 const receiver=new WireReceiver(directory,{},wireAdmission(descriptor)),a=randomUUID(),b=randomUUID();
 try{
  await receiver.receiveAsync({wire:'start',id:a,length:700000});await assert.rejects(receiver.receiveAsync({wire:'start',id:b,length:700000}),{code:'STORAGE_BUDGET_EXCEEDED'});
  assert.deepEqual(await readdir(directory),[a]);receiver.remove(a);await receiver.settle(a);await rename(directory,directory+'.saved');await mkdir(directory);await writeFile(join(directory,'sentinel'),'retained');
  await assert.rejects(receiver.receiveAsync({wire:'start',id:b,length:100}),{code:'STORAGE_ROOT_CHANGED'});assert.equal(await readFile(join(directory,'sentinel'),'utf8'),'retained');
  await unlink(join(directory,'sentinel'));await rmdir(directory);await rename(directory+'.saved',directory);
 }finally{await receiver.closeAsync();await budget.finish();}
 assert.equal((await f.records()).length,0);await emptyLedger(f.home);
});
test('real plugin request, callback and response use private spool budgets and reject excess before file creation',windows,async()=>{
 const f=await fixture({taskMiB:2}),pkg=join(f.home,'pkg');await mkdir(pkg);
 await writeFile(join(pkg,'package.json'),JSON.stringify({name:'temp-budget',version:'1.0.0',type:'module',pi:{extensions:['index.ts']}}));
 await writeFile(join(pkg,'index.ts'),`export default pi=>pi.registerCommand('echo',{handler:async(args,ctx)=>{await ctx.ui.input('reply',args);return args;}});`);
 const settings=JSON.parse(await readFile(join(f.home,'settings.json'),'utf8'));settings.packages=[pkg];await writeFile(join(f.home,'settings.json'),JSON.stringify(settings));
 const worker=PluginProcess.local(f.home,false,f.scope);
 try{
  await worker.request({type:'load',cwd:f.home,packages:[{directory:f.home}]});const text='汉😀'.repeat(80000);
  const reply=await worker.request({type:'command',extension:0,name:'echo',args:text,snapshot:{sessionId:'proof'}},undefined,async request=>{assert.equal(request.args[1],text);return text;});assert.equal(reply,text);
  const records=await f.records();assert.equal(records.length,1);assert.equal(records[0].scope.ownerId,f.scope.ownerId);
  await assert.rejects(worker.request({type:'command',extension:0,name:'echo',args:'x'.repeat(3*1048576),snapshot:{sessionId:'proof'}}),/预算|退出/);
 }finally{await worker.close();}
 assert.equal((await f.records()).length,0);await emptyLedger(f.home);
});
test('private enterprise home and TEMP share the owned generation; idle growth stops and reclaims it',windows,async()=>{
 const f=await fixture({taskMiB:1});const code=`const fs=require('fs'),path=require('path');require('readline').createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);process.stdout.write('\\x1eZELOS'+JSON.stringify({type:'result',callId:m.callId,value:{pid:process.pid,home:process.env.HOME,temp:process.env.TEMP,cwd:process.cwd()}})+'\\n');setTimeout(()=>fs.writeFileSync(path.join(process.env.TEMP,'growth'),Buffer.alloc(1200000)),100);});`;
 const worker=new PluginProcess(process.execPath,['-e',code],undefined,{SystemRoot:process.env.SystemRoot,ELECTRON_RUN_AS_NODE:'1'},undefined,false,{...f.scope,privateHome:true,category:'enterprise'});
 try{const value=await worker.request({type:'probe'});assert.equal(value.cwd,value.home);assert.equal(value.temp,join(value.home,'tmp'));assert.ok(value.home.startsWith(f.home));
  await wait(()=>worker.closed);await worker.close();assert.throws(()=>process.kill(value.pid,0),{code:'ESRCH'});await assert.rejects(readdir(value.home),{code:'ENOENT'});
 }finally{await worker.close();}
 assert.equal((await f.records()).length,0);await emptyLedger(f.home);
});
test('strong-killed plugin host recovers its private generation using persisted Job ownership',windows,async t=>{
 const f=await fixture(),ready=join(f.home,'ready.json');delete f.scope.stateDir;
 const producer="require('readline').createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line),send=v=>process.stdout.write('\\x1eZELOS'+JSON.stringify(v)+'\\n');send({type:'result',callId:m.callId,value:process.pid});const id=require('crypto').randomUUID();send({wire:'start',id,length:600000});send({wire:'chunk',id,offset:0,data:Buffer.alloc(100,1).toString('base64')});});";
 const code=`import{PluginProcess}from ${JSON.stringify(new URL('../dist/plugin-process.js',import.meta.url).href)};import{writeFile}from 'node:fs/promises';const w=new PluginProcess(process.execPath,['-e',${JSON.stringify(producer)}],undefined,{SystemRoot:process.env.SystemRoot},undefined,false,${JSON.stringify({...f.scope,privateHome:true})});const pid=await w.request({type:'probe'});await writeFile(${JSON.stringify(ready)},JSON.stringify({pid}));`;
 const child=spawn(process.execPath,['--input-type=module','-e',code],{windowsHide:true,stdio:['ignore','ignore','pipe']});let errors='';child.stderr.on('data',data=>errors+=data);t.after(()=>{if(child.exitCode===null)child.kill();});
 const value=await wait(()=>readFile(ready,'utf8').then(JSON.parse).catch(()=>null));const records=await f.records();assert.equal(records.length,1,errors);await wait(async()=>{const directory=join(records[0].external.context.privateRoot,'host');return (await readdir(directory)).length;});const exited=once(child,'exit');child.kill();await exited;
 await recoverPrivateProcesses(f.home);assert.equal((await f.records()).length,0);assert.throws(()=>process.kill(value.pid,0),{code:'ESRCH'});await assert.rejects(readdir(records[0].external.context.privateRoot),{code:'ENOENT'});
 const ledger=await openStorageLedger((await storageLocation(f.home)).directory);try{assert.equal(ledger.db.prepare("SELECT COUNT(*) AS n FROM operations WHERE status='held'").get().n,0);assert.equal(ledger.db.prepare("SELECT COUNT(*) AS n FROM operations WHERE json_extract(external_context,'$.kind')='plugin-wire' AND status='settled'").get().n,1);}finally{ledger.close();}
});
