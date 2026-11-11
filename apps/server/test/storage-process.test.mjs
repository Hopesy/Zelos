import 'reflect-metadata';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,readdir,rename,rmdir,unlink} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {randomUUID,createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {ProcessStorage} from '../dist/storage-process.mjs';
import {listExecutionStorage} from '../dist/storage-execution.mjs';
import {McpRuntime} from '../dist/mcp-runtime.js';
import {SkillRuntime} from '../dist/skill-runtime.js';

const windows={skip:process.platform!=='win32',timeout:45000};
async function fixture(t,limits={}){
 assert.ok(process.env.ZELOS_TEST_TEMP);const base=await mkdtemp(join(process.env.ZELOS_TEST_TEMP,'proc-')),state=join(base,'state'),root=join(base,'work');
 await mkdir(state);await mkdir(root);await writeFile(join(state,'settings.json'),JSON.stringify({storage:{cleanup:{enabled:false},budget:{limits}}}));
 const processes=new ProcessStorage(state),scope={taskId:randomUUID(),workspaceId:randomUUID()};
 return {base,state,root,processes,scope,records:()=>listExecutionStorage(state,{kind:'desktop-process'})};
}
async function emptyJobs(state){for(const name of await readdir(join(state,'process-jobs')))assert.deepEqual(await readdir(join(state,'process-jobs',name)),[]);}
async function waitFile(path){for(let i=0;i<400;i++){try{const text=await readFile(path,'utf8');if(text)return text;}catch{}await delay(20);}throw Error('fixture did not create '+path);}

test('owned program redirects all temp variables, reaps detached descendants and accounts retained output',windows,async t=>{
 const f=await fixture(t),budget=await f.processes.prepare({...f.scope,project:f.root});t.after(()=>budget.finish());
 const source="const fs=require('fs'),p=require('path'),cp=require('child_process');fs.writeFileSync('env.json',JSON.stringify([process.env.TEMP,process.env.TMP,process.env.TMPDIR]));fs.writeFileSync('result.txt','retained');cp.spawn(process.execPath,['-e',\"require('fs').writeFileSync('background.pid',String(process.pid));setInterval(()=>{},1000)\"],{detached:true,stdio:'ignore',windowsHide:true}).unref();";
 const owner=await budget.launch({program:process.execPath,args:['-e',source],cwd:f.root});assert.equal(await owner.primaryExited,0);
 const pid=Number(await waitFile(join(f.root,'background.pid')));process.kill(pid,0);await budget.stop();assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});
 assert.deepEqual(JSON.parse(await readFile(join(f.root,'env.json'),'utf8')),Array(3).fill(budget.temporary));await budget.check();await budget.finish();
 assert.equal(await readFile(join(f.root,'result.txt'),'utf8'),'retained');assert.equal((await f.records()).length,0);await emptyJobs(f.state);
 // A second generation uses the existing measurement paths after private cleanup.
 const second=await f.processes.prepare({...f.scope,project:f.root});t.after(()=>second.finish());
 const next=await second.launch({program:process.execPath,args:['-e',"require('fs').writeFileSync('second.txt','continued')"],cwd:f.root});
 assert.equal(await next.primaryExited,0);await second.stop();await second.check();await second.finish();assert.equal(await readFile(join(f.root,'second.txt'),'utf8'),'continued');
});

for(const area of ['project','temporary','environment'])test(`continuous budget stops real ${area} growth before settlement`,windows,async t=>{
 const f=await fixture(t,{workspaceMiB:1,taskMiB:1}),environment=join(f.state,'environment');await mkdir(environment);
 const budget=await f.processes.prepare({...f.scope,project:f.root,paths:[environment]});t.after(()=>budget.finish());
 const target=area==='project'?join(f.root,'large.bin'):area==='temporary'?join(budget.temporary,'large.bin'):join(environment,'large.bin');
 const owner=await budget.launch({program:process.execPath,args:['-e',"require('fs').writeFileSync(process.argv[1],Buffer.alloc(1200000));setInterval(()=>{},1000)",target],cwd:f.root});
 await owner.primaryExited;assert.equal(budget.signal.aborted,true);assert.match(budget.signal.reason.code,/STORAGE_/);await budget.finish();
 assert.throws(()=>process.kill(owner.pid,0),{code:'ESRCH'});assert.equal((await f.records()).length,0);
 if(area!=='temporary')assert.equal((await readFile(target)).length,1200000);await emptyJobs(f.state);
});

test('crashed process host retains reservations until the new host confirms the Job stopped',windows,async t=>{
 const f=await fixture(t),module=new URL('../dist/storage-process.mjs',import.meta.url).href,ready=join(f.base,'ready.json');
 const code=`import {ProcessStorage} from ${JSON.stringify(module)};import{writeFile,rename}from'node:fs/promises';const host=new ProcessStorage(process.argv[1]);const guard=await host.prepare({project:process.argv[2],taskId:'crash',workspaceId:'crash'});const owner=await guard.launch({program:process.execPath,args:['-e','setInterval(()=>{},1000)'],cwd:process.argv[2]});await writeFile(process.argv[3]+'.tmp',JSON.stringify({pid:owner.pid}));await rename(process.argv[3]+'.tmp',process.argv[3]);setInterval(()=>{},1000);`;
 const child=spawn(process.execPath,['--input-type=module','-e',code,f.state,f.root,ready],{windowsHide:true,stdio:'pipe'});let errors='';child.stderr.on('data',chunk=>errors+=chunk);t.after(()=>{if(child.exitCode===null)child.kill();});
 const {pid}=JSON.parse(await waitFile(ready));assert.equal((await f.records()).length,2,errors);child.kill();await once(child,'exit');
 const restarted=new ProcessStorage(f.state);await restarted.recover();assert.equal((await f.records()).length,0);assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});
 await emptyJobs(f.state);
});

test('failed stop confirmation retains the private directory and reservations until a confirmed retry',windows,async t=>{
 const f=await fixture(t),budget=await f.processes.prepare({...f.scope,project:f.root});t.after(()=>budget.finish());
 await writeFile(join(budget.privateRoot,'pending.txt'),'retained');
 const owner=await budget.launch({program:process.execPath,args:['-e','setInterval(()=>{},1000)'],cwd:f.root});
 await assert.rejects(budget.finish(async()=>{throw Error('stop unconfirmed');}),/stop unconfirmed/);
 process.kill(owner.pid,0);assert.equal((await f.records()).length,2);assert.equal(await readFile(join(budget.privateRoot,'pending.txt'),'utf8'),'retained');
 await budget.finish();assert.equal((await f.records()).length,0);assert.throws(()=>process.kill(owner.pid,0),{code:'ESRCH'});await emptyJobs(f.state);
});

test('replaced private directories preserve foreign files and keep settlement pending',windows,async t=>{
 const f=await fixture(t),budget=await f.processes.prepare({...f.scope,project:f.root});
 const original=budget.privateRoot+'.original';assert.ok(original.startsWith(resolve(f.state)));
 await rename(budget.privateRoot,original);await mkdir(budget.privateRoot);await writeFile(join(budget.privateRoot,'sentinel'),'foreign');
 await assert.rejects(budget.finish(),{code:'STORAGE_INVALID_SCOPE'});assert.equal(await readFile(join(budget.privateRoot,'sentinel'),'utf8'),'foreign');assert.equal((await f.records()).length,2);
 await unlink(join(budget.privateRoot,'sentinel'));await rmdir(budget.privateRoot);await rename(original,budget.privateRoot);await budget.finish();assert.equal((await f.records()).length,0);
});

test('late private-directory writes retain settlement and the old bundle can finish after recovery',windows,async t=>{
 const f=await fixture(t),budget=await f.processes.prepare({...f.scope,project:f.root}),clean=f.processes.clean.bind(f.processes),late=join(budget.privateRoot,'late.txt');
 // The attachment settlement fence catches a file arriving after contents cleanup.
 f.processes.clean=async context=>{await clean(context);await writeFile(late,'retained');};
 await assert.rejects(budget.finish(),{code:'STORAGE_ROOT_CHANGED'});assert.ok((await f.records()).length>0);
 assert.ok(f.processes.pending.size>0);await assert.rejects(f.processes.recover(),{code:'STORAGE_ROOT_CHANGED'});
 assert.ok(f.processes.pending.size>0,'failed retry must retain the known directory');assert.equal(await readFile(late,'utf8'),'retained');
 await unlink(late);f.processes.clean=clean;await f.processes.recover();assert.equal(f.processes.pending.size,0);await emptyJobs(f.state);
 await budget.finish();assert.equal(f.processes.pending.size,0);assert.equal((await f.records()).length,0);
});

test('MCP retains Pi protocol discovery and closes an idle background writer on budget pressure',windows,async t=>{
 const f=await fixture(t,{workspaceMiB:1,taskMiB:1});
 const program=join(f.root,'mcp.cjs');
 await writeFile(program,`const fs=require('fs'),path=require('path'),readline=require('readline');let started=false;readline.createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);let result;if(m.method==='initialize')result={protocolVersion:'2025-03-26',capabilities:{tools:{}},serverInfo:{name:'budget-fixture',version:'1'}};else if(m.method==='tools/list')result={tools:[{name:'start',description:'start background write',inputSchema:{type:'object',properties:{}}}]};else if(m.method==='tools/call'){result={content:[{type:'text',text:JSON.stringify({pid:process.pid,temp:process.env.TEMP})}]};if(!started){started=true;setTimeout(()=>{fs.writeFileSync(path.join(process.env.TEMP,'growth.bin'),Buffer.alloc(1200000));},700);}}if(m.id!==undefined)process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result})+'\\n');});`);
 const runtime=new McpRuntime(16,f.processes);t.after(()=>runtime.close());
 const input={connection:{transport:'stdio',command:process.execPath,args:[program],env:{TEMP:f.root,TMP:f.root,TMPDIR:f.root}},cwd:f.root,stateDir:f.state,cloud:false,timeoutMs:5000,sessionKey:'persistent',scope:{...f.scope,runId:'one'}};
 const catalog=await runtime.request({...input,operation:{action:'scan'}});assert.equal(catalog.tools[0].name,'start');
 const result=await runtime.request({...input,operation:{action:'call',tool:'start',args:{}}});const value=JSON.parse(result.content[0].text);
 assert.ok(value.temp.startsWith(join(f.state,'process-jobs')));process.kill(value.pid,0);
 for(let n=0;n<250;n++){if((await f.records()).length===0)break;await delay(40);}
 assert.equal((await f.records()).length,0);assert.throws(()=>process.kill(value.pid,0),{code:'ESRCH'});await emptyJobs(f.state);
});

test('real Skill program uses governed temp and a quota failure preserves the original source',windows,async t=>{
 const f=await fixture(t,{taskMiB:1}),directory=join(f.base,'runtime');await mkdir(directory);
 const source="import{readFile,writeFile}from'node:fs/promises';import{join}from'node:path';const request=JSON.parse(await readFile(process.argv[2],'utf8'));await writeFile(join(process.env.TEMP,'growth.bin'),Buffer.alloc(1200000));setInterval(()=>{},1000);";
 const files={'entry.mjs':createHash('sha256').update(source).digest('hex')},checksum=createHash('sha256').update(JSON.stringify(files)).digest('hex');
 await writeFile(join(directory,'entry.mjs'),source);await writeFile(join(directory,'runtime-manifest.json'),JSON.stringify({checksum,files}));
 const binding={directory,manifest:{format:'zelos.skill-runtime.v2',entry:'entry.mjs',checksum,runtimeDirectory:'runtime',commands:{grow:{parameters:{type:'object',additionalProperties:false},paths:[]}}}};
 const host=new SkillRuntime(f.state,undefined,f.processes);t.after(()=>host.close());await writeFile(join(f.root,'source.txt'),'original');
 await assert.rejects(host.execute(f.root,{id:randomUUID(),...f.scope,binding,args:{skill:'fixture',command:'grow',args:{}}},new AbortController().signal),error=>/^STORAGE_/.test(error.code));
 assert.equal(await readFile(join(f.root,'source.txt'),'utf8'),'original');assert.equal((await f.records()).length,0);await emptyJobs(f.state);
});

for(const phase of ['stop','cleanup'])test(`Skill ${phase} failure stays recoverable and preserves its terminal outcome`,windows,async t=>{
 const f=await fixture(t),directory=join(f.base,'runtime');await mkdir(directory);
 const source="import{readFile,writeFile}from'node:fs/promises';import{join}from'node:path';const request=JSON.parse(await readFile(process.argv[2],'utf8'));await writeFile(join(request.private,'result.json'),JSON.stringify({value:'done'}));";
 const files={'entry.mjs':createHash('sha256').update(source).digest('hex')},checksum=createHash('sha256').update(JSON.stringify(files)).digest('hex');
 await writeFile(join(directory,'entry.mjs'),source);await writeFile(join(directory,'runtime-manifest.json'),JSON.stringify({checksum,files}));
 const binding={directory,manifest:{format:'zelos.skill-runtime.v2',entry:'entry.mjs',checksum,runtimeDirectory:'runtime',commands:{run:{parameters:{type:'object',additionalProperties:false},paths:[],idempotent:true}}}};
 const prepare=f.processes.prepare.bind(f.processes);let launches=0;
 f.processes.prepare=async(...args)=>{
  const budget=await prepare(...args),launch=budget.launch,finish=budget.finish;
  budget.launch=async(...args)=>{launches++;const owner=await launch(...args);if(phase==='stop')owner.stop=async()=>{throw Error('stop proof unavailable');};return owner;};
  if(phase==='cleanup')budget.finish=(_remove,outcome)=>finish(async()=>{await budget.stop();throw Error('cleanup unavailable');},outcome);
  return budget;
 };
 const host=new SkillRuntime(f.state,undefined,f.processes);t.after(()=>host.close());const id=randomUUID(),input={id,...f.scope,binding,args:{skill:'fixture',command:'run',args:{}}};
 await assert.rejects(host.execute(f.root,input,new AbortController().signal));
 const record=()=>readFile(join(f.state,'skill-runs',id+'.json'),'utf8').then(JSON.parse);
 assert.equal((await record()).status,'cleanup-pending');assert.ok((await f.records()).length>0);
 await host.flush();assert.equal((await record()).status,phase==='cleanup'?'completed':'failed');assert.equal((await f.records()).length,0);await emptyJobs(f.state);
 if(phase==='cleanup'){assert.deepEqual((await record()).result,{value:'done'});assert.equal(launches,1);}
});
