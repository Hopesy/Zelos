import 'reflect-metadata';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,writeFile,readFile,rm,link,symlink,stat} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createServer,connect} from 'node:net';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {networkInterfaces} from 'node:os';
import {spawn,spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {LocalExecutor} from '../dist/executor/local.js';
import {executionContract} from '../dist/execution-contract.js';
import {executionSettingsVersion} from '../dist/workspace-execution-settings.js';
import {probeWindowsSandbox,startSandboxedProcess} from '../dist/windows-sandbox.mjs';
import {listExecutionStorage} from '../dist/storage-execution.mjs';

const enabled=process.platform==='win32'&&!!process.env.ZELOS_MXC_EXECUTABLE;
const ps=value=>"'"+value.replaceAll("'","''")+"'";
async function fixture(t){
 assert.ok(process.env.ZELOS_TEST_TEMP);
 const base=await mkdtemp(join(process.env.ZELOS_TEST_TEMP,'native-')),root=join(base,'中文 工程'),home=join(base,'home'),state=join(home,'executor');
 await mkdir(root);await mkdir(state,{recursive:true});await mkdir(join(root,'.zelos'));
 await writeFile(join(root,'.zelos/settings.json'),JSON.stringify({shellSandbox:'windows-mxc',env:{VISIBLE_SETTING:'explicit'}}));
 const grant={id:randomUUID(),name:'native',root},authority={ownerId:randomUUID(),deviceId:randomUUID()},taskId=randomUUID(),runId=randomUUID();
 const executor=new LocalExecutor(state,[grant],async()=>true,{userHome:home,userAgentsHome:join(home,'.agents'),storage:{home,ownerId:authority.ownerId}});
 executor.setExecutionAuthority(authority);await executor.initialize();await executor.maintenance.close();
 const instances=[executor],cleanup=[];
 t.after(async()=>{for(const close of cleanup.reverse())await close();for(const instance of instances)await instance.close();await rm(base,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
 const call=(tool,args)=>({version:2,id:randomUUID(),taskId,runId,workspaceId:grant.id,tool,args,deadline:null,authorized:true});
 const resources=await executor.execute(call('workspace_resources',{}));assert.equal(resources.status,'completed',JSON.stringify(resources.error));
 const settingsVersion=executionSettingsVersion(resources.result.executionSettings);
 const command=async(command,tool='powershell')=>{
   const request={...call(tool,{command}),settingsVersion,shellSandbox:'windows-mxc'};request.executionContract=executionContract(request,authority);
   const receipt=await executor.execute(request);return {receipt,request,text:receipt.result?.content?.filter(v=>v.type==='text').map(v=>v.text).join('\n')||''};
 };
 const restart=()=>{const instance=new LocalExecutor(state,[grant],async()=>true,{userHome:home,userAgentsHome:join(home,'.agents'),storage:{home,ownerId:authority.ownerId}});instance.setExecutionAuthority(authority);instances.push(instance);return instance;};
 return {base,root,home,state,grant,executor,call,authority,command,settingsVersion,taskId,runId,cleanup,restart};
}

test('Windows PSEC Shell enforces real filesystem, environment, child and network policy',{skip:!enabled,timeout:60000},async t=>{
 assert.equal((await probeWindowsSandbox()).status,'available');
 const f=await fixture(t),outside=join(f.base,'outside');await mkdir(outside);await writeFile(join(outside,'secret.txt'),'secret');
 await mkdir(join(f.root,'.zelos/inputs'));await writeFile(join(f.root,'.zelos/inputs/source.txt'),'source');
 await mkdir(join(f.root,'.zelos-input'));await writeFile(join(f.root,'.zelos-input/legacy.txt'),'legacy');
 await symlink(outside,join(f.root,'alias'),'junction');
 const server=createServer(socket=>{socket.on('error',()=>{});socket.end('host');});server.listen(0,'0.0.0.0');await once(server,'listening');t.after(()=>new Promise(resolve=>server.close(resolve)));
 const port=server.address().port,baseline=connect(port,'127.0.0.1');await once(baseline,'connect');baseline.destroy();
 const targets=[{name:'loopback',port,host:'127.0.0.1'}],address=Object.values(networkInterfaces()).flat().find(v=>v.family==='IPv4'&&!v.internal)?.address;
 if(address){const direct=connect(port,address);await once(direct,'connect');direct.destroy();targets.push({name:'direct',port,host:address});}
 const pipe='\\\\.\\pipe\\zelos-native-'+randomUUID(),control=createServer(socket=>{socket.on('error',()=>{});socket.end('control');});
 control.listen(pipe);await once(control,'listening');t.after(()=>new Promise(resolve=>control.close(resolve)));targets.push({name:'control',path:pipe});
 const childCode=`try{require('node:fs').readFileSync(${JSON.stringify(join(outside,'secret.txt'))});console.log('escaped')}catch(e){console.log('denied')}`;
 const script=`const fs=require('node:fs'),net=require('node:net'),cp=require('node:child_process');const result={};
 for(const [name,path,write] of ${JSON.stringify([['own','out.txt',true],['input','.zelos/inputs/source.txt',false],['inputWrite','.zelos/inputs/source.txt',true],['legacyInputWrite','.zelos-input/legacy.txt',true],['outside',join(outside,'secret.txt'),false],['junction','alias/secret.txt',false],['settings','.zelos/settings.json',false]])}){try{result[name]=write?(fs.writeFileSync(path,'ok'),'ok'):fs.readFileSync(path,'utf8')}catch(e){result[name]='denied'}}
 try{fs.linkSync(${JSON.stringify(join(outside,'secret.txt'))},'new-link');result.newLink='escaped'}catch{result.newLink='denied'}
 result.child=cp.spawnSync(process.execPath,['-e',${JSON.stringify(childCode)}],{encoding:'utf8'}).stdout.trim();
 result.hostSecret=process.env.ZELOS_NATIVE_TEST_SECRET||null;result.explicit=process.env.VISIBLE_SETTING;result.profile=process.env.USERPROFILE;
 Promise.all(${JSON.stringify(targets)}.map(({name,...target})=>new Promise(resolve=>{const s=net.connect(target);s.once('connect',()=>{result[name]='escaped';s.destroy();});s.once('error',()=>result[name]='denied');s.setTimeout(1500,()=>{result[name]='blocked';s.destroy()});s.once('close',resolve)}))).then(()=>console.log(JSON.stringify(result)));`;
 await writeFile(join(f.root,'probe.cjs'),script);
 const value=await f.command('& '+ps(process.execPath)+' probe.cjs');
 assert.equal(value.receipt.status,'completed',JSON.stringify(value.receipt.error));assert.equal(value.receipt.result.isError,undefined,value.text);
 const data=JSON.parse(value.text.trim());
 t.diagnostic('native access results: '+JSON.stringify({...data,profile:'task-private'}));
 for(const {name} of targets){assert.ok(['denied','blocked'].includes(data[name]),name+': '+data[name]);delete data[name];}
 assert.deepEqual({...data,profile:undefined},{own:'ok',input:'source',inputWrite:'denied',legacyInputWrite:'denied',outside:'denied',junction:'denied',settings:'denied',newLink:'denied',child:'denied',hostSecret:null,explicit:'explicit',profile:undefined});
 assert.equal(data.profile,join(f.state,'logs',f.taskId));
 assert.equal(await readFile(join(outside,'secret.txt'),'utf8'),'secret');assert.equal(await readFile(join(f.root,'.zelos/inputs/source.txt'),'utf8'),'source');
 const bash=await f.command('printf escape > bash-escape.txt','bash');assert.match(JSON.stringify(bash.receipt),/PowerShell/);await assert.rejects(stat(join(f.root,'bash-escape.txt')),{code:'ENOENT'});
 await link(join(outside,'secret.txt'),join(f.root,'existing-link'));
 const refused=await f.command('Set-Content should-not-exist.txt x');assert.ok(refused.receipt.status==='failed'||refused.receipt.result?.isError);assert.match(JSON.stringify(refused.receipt),/硬链接/);
 await assert.rejects(stat(join(f.root,'should-not-exist.txt')),{code:'ENOENT'});
 await f.executor.releaseRun(f.taskId,f.runId,f.grant.id);
 assert.equal((await listExecutionStorage(f.home,{kind:'desktop-shell'})).length,0);
});

test('Windows PSEC keeps detached descendants until run release and refuses policy tampering',{skip:!enabled,timeout:60000},async t=>{
 const f=await fixture(t);
 const script=`const {spawn}=require('node:child_process');const child=spawn(process.execPath,['-e',"require('fs').writeFileSync('background.pid',String(process.pid));setInterval(()=>require('fs').appendFileSync('ticks.txt','x'),50)"],{detached:true,stdio:'ignore'});child.unref();console.log('started');`;
 await writeFile(join(f.root,'background.cjs'),script);
 const value=await f.command('& '+ps(process.execPath)+' background.cjs');assert.equal(value.receipt.status,'completed',JSON.stringify(value.receipt));assert.match(value.text,/started/);
 const denied={...value.request,id:randomUUID(),shellSandbox:undefined,args:{command:'Set-Content escape.txt x'}};denied.executionContract=executionContract(denied,f.authority);
 const rejected=await f.executor.execute(denied);assert.equal(rejected.status,'failed');await assert.rejects(stat(join(f.root,'escape.txt')),{code:'ENOENT'});
 for(let i=0;i<100&&!await stat(join(f.root,'ticks.txt')).catch(()=>null);i++)await delay(30);
 const before=(await stat(join(f.root,'ticks.txt'))).size;await delay(150);assert.ok((await stat(join(f.root,'ticks.txt'))).size>before);
 const pid=Number(await readFile(join(f.root,'background.pid'),'utf8'));
 await f.executor.releaseRun(f.taskId,f.runId,f.grant.id);
 assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});assert.equal((await listExecutionStorage(f.home,{kind:'desktop-shell'})).length,0);
});

test('Windows PSEC cancellation settles after the running command tree exits',{skip:!enabled,timeout:45000},async t=>{
 const f=await fixture(t);await writeFile(join(f.root,'long.cjs'),"require('fs').writeFileSync('long.pid',String(process.pid));setInterval(()=>{},1000)");
 const request={...f.call('powershell',{command:'& '+ps(process.execPath)+' long.cjs'}),settingsVersion:f.settingsVersion,shellSandbox:'windows-mxc'};
 request.executionContract=executionContract(request,f.authority);const running=f.executor.execute(request);
 for(let i=0;i<400&&!await stat(join(f.root,'long.pid')).catch(()=>null);i++)await delay(30);
 const pid=Number(await readFile(join(f.root,'long.pid'),'utf8'));f.executor.cancel(request.id);await running;
 for(let i=0;i<200&&f.executor.commandLogs.groups.size;i++)await delay(25);
 assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});assert.equal((await listExecutionStorage(f.home,{kind:'desktop-shell'})).length,0);
});

test('Windows PSEC host crash recovers the original Job before admitting another host',{skip:!enabled,timeout:45000},async t=>{
 const f=await fixture(t);await f.executor.close();
 await writeFile(join(f.root,'crash.cjs'),`require('child_process').spawn(process.execPath,['-e',"require('fs').writeFileSync('crash.pid',String(process.pid));setInterval(()=>{},1000)"],{stdio:'ignore',detached:true}).unref();console.log('spawned');`);
 const request={...f.call('powershell',{command:'& '+ps(process.execPath)+' crash.cjs'}),settingsVersion:f.settingsVersion,shellSandbox:'windows-mxc'};request.executionContract=executionContract(request,f.authority);
 const options={userHome:f.home,userAgentsHome:join(f.home,'.agents'),storage:{home:f.home,ownerId:f.authority.ownerId}};
 const source=`import {LocalExecutor} from ${JSON.stringify(new URL('../dist/executor/local.js',import.meta.url).href)};const executor=new LocalExecutor(${JSON.stringify(f.state)},[${JSON.stringify(f.grant)}],async()=>true,${JSON.stringify(options)});executor.setExecutionAuthority(${JSON.stringify(f.authority)});await executor.initialize();process.send(await executor.execute(${JSON.stringify(request)}));setInterval(()=>{},1000);`;
 const host=spawn(process.execPath,['--input-type=module','-e',source],{stdio:['ignore','ignore','pipe','ipc'],windowsHide:true});host.stderr.resume();const exited=once(host,'exit');
 f.cleanup.push(async()=>{if(host.exitCode===null&&host.signalCode===null){host.kill();await exited;}});
 const [receipt]=await Promise.race([once(host,'message'),exited.then(()=>{throw Error('native fixture host exited');})]);assert.equal(receipt.status,'completed',JSON.stringify(receipt));
 for(let i=0;i<100&&!await stat(join(f.root,'crash.pid')).catch(()=>null);i++)await delay(30);
 const pid=Number(await readFile(join(f.root,'crash.pid'),'utf8')),restarted=f.restart();
 await assert.rejects(restarted.initialize(),{code:'STORAGE_OPERATION_BUSY'});
 host.kill();await exited;await restarted.initialize();await restarted.maintenance.close();
 assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});assert.equal((await listExecutionStorage(f.home,{kind:'desktop-shell'})).length,0);
});

test('missing or mismatched MXC runtime returns an explicit failure before starting a workload',async t=>{
 const run=env=>spawnSync(process.execPath,['--input-type=module','-e',`import {probeWindowsSandbox,startSandboxedProcess} from ${JSON.stringify(new URL('../dist/windows-sandbox.mjs',import.meta.url).href)};console.log(JSON.stringify(await probeWindowsSandbox()));try{await startSandboxedProcess({})}catch(e){console.log(e.code)}`],{env,encoding:'utf8',windowsHide:true,timeout:15000});
 const env={...process.env};delete env.ZELOS_MXC_EXECUTABLE;
 const absent=run(env);assert.equal(absent.status,0,absent.stderr);assert.match(absent.stdout,/EXECUTION_SANDBOX_(MISSING|PLATFORM)/);
 if(process.platform==='win32'){
   const temporary=process.env.ZELOS_TEST_TEMP||fileURLToPath(new URL('../../../.Zelos-temp/',import.meta.url));await mkdir(temporary,{recursive:true});
   const directory=await mkdtemp(join(temporary,'bad-helper-'));t.after(()=>rm(directory,{recursive:true,force:true}));
   const file=join(directory,'helper.exe');await writeFile(file,'invalid');
   const invalid=run({...env,ZELOS_MXC_EXECUTABLE:file});assert.equal(invalid.status,0,invalid.stderr);assert.match(invalid.stdout,/EXECUTION_SANDBOX_RUNTIME/);
 }
 if(enabled)await assert.rejects(startSandboxedProcess({program:process.execPath,args:[],cwd:dirname(process.execPath),env:{},filesystem:{readwritePaths:[dirname(process.env.ZELOS_MXC_EXECUTABLE)],readonlyPaths:[],deniedPaths:[]}}),error=>error.code==='EXECUTION_SANDBOX_RUNTIME'&&error.message.includes('可写目录'));
});

test('source-mode Pi worker starts inside PSEC and confirms its Job exit',{skip:!enabled,timeout:45000},async t=>{
 const f=await fixture(t),temporary=join(f.base,'source-temp');await mkdir(temporary);
 const source=`import {createOwnedShellSession} from ${JSON.stringify(new URL('../src/executor/owned-shell.ts',import.meta.url).href)};import {sandboxEnvironment,shellSandboxFilesystem} from ${JSON.stringify(new URL('../src/native-sandbox-policy.ts',import.meta.url).href)};
 const env=sandboxEnvironment(process.env,{},${JSON.stringify(temporary)}),filesystem=await shellSandboxFilesystem(${JSON.stringify(f.root)},${JSON.stringify(f.state)},${JSON.stringify(temporary)});
 const session=await createOwnedShellSession(${JSON.stringify(f.root)},env,new AbortController().signal,undefined,filesystem);let text='';try{const result=await session.operations('powershell').exec('Write-Output 源码就绪',${JSON.stringify(f.root)},{env,onData:bytes=>text+=bytes.toString()});console.log(JSON.stringify({result,text}));}finally{console.log(JSON.stringify(await session.stop()));}`;
 const result=spawnSync(process.execPath,['--import',import.meta.resolve('tsx/esm'),'--input-type=module','-e',source],{encoding:'utf8',windowsHide:true,timeout:35000});
 assert.equal(result.status,0,result.stderr+result.stdout);assert.match(result.stdout,/源码就绪/);assert.match(result.stdout,/"activeProcesses":0/);
});
