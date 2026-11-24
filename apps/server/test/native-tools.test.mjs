import 'reflect-metadata';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,readFile,writeFile,rm,stat,symlink,link} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {spawnSync} from 'node:child_process';
import PDFDocument from 'pdfkit';
import {LocalExecutor} from '../dist/executor/local.js';
import {executionContract} from '../dist/execution-contract.js';
import {executionSettingsVersion,nativeSandboxTool} from '../dist/workspace-execution-settings.js';
import {skillChecksum} from '../dist/skill-bundle.js';
import {ProcessStorage} from '../dist/storage-process.mjs';
import {windowsSandboxRuntime} from '../dist/windows-sandbox-runtime.mjs';
import {nativeSandboxFilesystem,sandboxEnvironment} from '../dist/native-sandbox-policy.js';
import {storageLocation} from '../dist/storage-governance.mjs';
import {openStorageLedger} from '../dist/storage-ledger.mjs';
import {StorageResources} from '../dist/storage-resources.mjs';
import {collectStorageResources} from '../dist/storage-gc.mjs';
import {resolveStorageRetention} from '../dist/storage-retention.mjs';
import {discoverStorageRoots} from '../dist/storage-roots.mjs';

const enabled=process.platform==='win32'&&!!process.env.ZELOS_MXC_EXECUTABLE;
const options={skip:!enabled,timeout:90000};
const sha=value=>createHash('sha256').update(value).digest('hex');
const text=result=>result.content?.filter(v=>v.type==='text').map(v=>v.text).join('\n')||'';
async function fixture(t){
 assert.ok(process.env.ZELOS_TEST_TEMP);const base=await mkdtemp(join(process.env.ZELOS_TEST_TEMP,'native-tools-'));
 const root=join(base,'中文 工作'),home=join(base,'home'),state=join(home,'executor'),outside=join(base,'outside');
 for(const path of [root,state,outside,join(root,'.zelos/inputs')])await mkdir(path,{recursive:true});
 await writeFile(join(outside,'secret.txt'),'outside-secret');await writeFile(join(root,'.zelos/inputs/input.txt'),'immutable');
 const authority={ownerId:randomUUID(),deviceId:randomUUID()},grant={id:randomUUID(),name:'native-tools',root},taskId=randomUUID(),runId=randomUUID();
 const executor=new LocalExecutor(state,[grant],async()=>true,{userHome:home,userAgentsHome:join(home,'.agents'),storage:{home,ownerId:authority.ownerId}});
 executor.setExecutionAuthority(authority);await executor.initialize();await executor.maintenance.close();
 const cleanup=[];t.after(async()=>{for(const close of cleanup.reverse())await close();await executor.close();await rm(base,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
 let version,settings;
 const envelope=(tool,args)=>{const call={version:2,id:randomUUID(),taskId,runId,workspaceId:grant.id,tool,args,deadline:null,authorized:true,...version?{settingsVersion:version}:{},...settings?.shellSandbox&&nativeSandboxTool(tool,args)?{shellSandbox:settings.shellSandbox}:{}};call.executionContract=executionContract(call,authority);return call;};
 const invoke=async(tool,args)=>{const receipt=await executor.execute(envelope(tool,args));assert.equal(receipt.status,'completed',JSON.stringify(receipt.error));return receipt.result;};
 const refresh=async extra=>{await writeFile(join(root,'.zelos/settings.json'),JSON.stringify({shellSandbox:'windows-mxc',env:{VISIBLE_SETTING:'explicit'},...extra}));const resources=await invoke('workspace_resources',{});settings=resources.executionSettings;version=executionSettingsVersion(settings);};
 await refresh();
 const cache=join(state,'cache/capabilities');
 const ledger=async()=>openStorageLedger((await storageLocation(join(cache,'windows-sandbox'))).directory);
 const leases=async()=>{const l=await ledger();try{return l.db.prepare("SELECT COUNT(*) AS n FROM resource_leases l JOIN resources r ON r.id=l.resource WHERE l.state='active' AND r.family='windows-sandbox'").get().n;}finally{l.close();}};
 return {base,root,home,state,outside,authority,grant,taskId,runId,executor,invoke,envelope,refresh,cleanup,cache,ledger,leases};
}
test('native grep and find keep Pi output while child traversal stays in the granted tree',options,async t=>{
 const f=await fixture(t);await mkdir(join(f.root,'docs'));await writeFile(join(f.root,'docs/中文.txt'),'needle first\nneedle second\n');
 await symlink(f.outside,join(f.root,'docs/alias'),'junction');
 const found=await f.invoke('find',{pattern:'**/*.txt',path:'docs'});assert.match(text(found),/中文\.txt/);assert.doesNotMatch(text(found),/secret\.txt/);
 const searched=await f.invoke('grep',{pattern:'needle',path:'docs',limit:1});assert.match(text(searched),/needle first/);assert.doesNotMatch(text(searched),/outside-secret/);
 const denied=await f.executor.execute(f.envelope('grep',{pattern:'outside-secret',path:f.outside}));assert.ok(denied.status==='failed'||denied.result?.isError);assert.equal(await f.leases(),0);
 assert.equal((await stat(join(f.cache,'windows-sandbox',windowsSandboxRuntime.sha256,'wxc-exec.exe'))).size,windowsSandboxRuntime.bytes);
 await link(join(f.outside,'secret.txt'),join(f.root,'docs/hard.txt'));
 const hard=await f.executor.execute(f.envelope('grep',{pattern:'outside-secret',path:'docs'}));assert.match(JSON.stringify(hard),/硬链接/);
 assert.equal(await readFile(join(f.outside,'secret.txt'),'utf8'),'outside-secret');
});

test('pinned Skill runtime inherits PSEC and publishes only through its task workspace and private result directory',options,async t=>{
 const f=await fixture(t);
 const code=`import fs from 'node:fs';import path from 'node:path';import {spawnSync} from 'node:child_process';const r=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));const result={};
 for(const [name,file,write] of ${JSON.stringify([['outside',join(f.outside,'secret.txt'),false],['input',join(f.root,'.zelos/inputs/input.txt'),true]])}){try{write?fs.writeFileSync(file,'bad'):fs.readFileSync(file);result[name]='escaped'}catch{result[name]='denied'}}
 try{fs.writeFileSync(path.join(r.private,'../resource-uses/forged.json'),'bad');result.journal='escaped'}catch{result.journal='denied'}
 result.child=spawnSync(process.execPath,['-e',${JSON.stringify(`try{require('fs').readFileSync(${JSON.stringify(join(f.outside,'secret.txt'))});console.log('escaped')}catch{console.log('denied')}`)}],{encoding:'utf8'}).stdout.trim();
 result.secret=!!process.env.ZELOS_NATIVE_TEST_SECRET;result.explicit=process.env.VISIBLE_SETTING==='explicit';fs.writeFileSync(path.join(r.root,'skill-output.txt'),'skill-ok');fs.writeFileSync(path.join(r.private,'result.json'),JSON.stringify({value:result}));`;
 const index={'entry.mjs':sha(code)},checksum=sha(JSON.stringify(index));
 const manifest={format:'zelos.skill-runtime.v2',entry:'entry.mjs',checksum,commands:{inspect:{parameters:{type:'object',additionalProperties:false},paths:[]}}};
 const sources={'SKILL.md':'---\nname: native-test\ndescription: Native containment fixture\n---\nRun the inspect command.','runtime.json':JSON.stringify(manifest),'runtime/entry.mjs':code,'runtime/runtime-manifest.json':JSON.stringify({checksum,files:index})};
 const files=Object.entries(sources).map(([path,value])=>({path,data:Buffer.from(value).toString('base64')}));
 await f.invoke('install_skill',{name:'native-test',files,checksum:skillChecksum(files)});
 const result=await f.invoke('run_skill',{skill:'native-test',command:'inspect',args:{}});
 assert.deepEqual(result.value,{outside:'denied',input:'denied',journal:'denied',child:'denied',secret:false,explicit:true});
 assert.equal(await readFile(join(f.root,'skill-output.txt'),'utf8'),'skill-ok');assert.equal(await f.leases(),0);
});

test('local stdio MCP keeps one isolated generation, replaces a changed policy and releases helper leases',options,async t=>{
 const f=await fixture(t);const server=createServer(socket=>{socket.on('error',()=>{});socket.end();});server.listen(0,'127.0.0.1');await once(server,'listening');f.cleanup.push(()=>new Promise(resolve=>server.close(resolve)));
 const program=join(f.root,'mcp.cjs');
 await writeFile(program,`const fs=require('fs'),net=require('net');let count=0;require('readline').createInterface({input:process.stdin}).on('line',async line=>{const m=JSON.parse(line);let result;
 if(m.method==='initialize')result={protocolVersion:'2025-03-26',capabilities:{tools:{}},serverInfo:{name:'native',version:'1'}};
 else if(m.method==='tools/list')result={tools:[{name:'inspect',description:'native probe',inputSchema:{type:'object',properties:{}}}]};
 else if(m.method==='tools/call'){const value={pid:process.pid,count:++count,secret:!!process.env.ZELOS_NATIVE_TEST_SECRET,configuredEnv:process.env.VISIBLE_SETTING==='explicit'};try{fs.readFileSync(${JSON.stringify(join(f.outside,'secret.txt'))});value.file='escaped'}catch{value.file='denied'}
 value.network=await new Promise(resolve=>{const s=net.connect(${server.address().port},'127.0.0.1');s.once('connect',()=>{s.destroy();resolve('escaped')});s.once('error',()=>resolve('denied'));s.setTimeout(1000,()=>{s.destroy();resolve('blocked')})});result={content:[{type:'text',text:JSON.stringify(value)}]};}
 if(m.id!==undefined)process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result})+'\\n');});`);
 const args={serverId:randomUUID(),version:1,name:'native',timeoutMs:10000,connection:{transport:'stdio',command:process.execPath,args:[program]},operation:{action:'call',tool:'inspect',args:{}}};
 const first=JSON.parse(text(await f.invoke('mcp_request',args)));assert.equal(first.file,'denied');assert.equal(first.secret,false);assert.equal(first.configuredEnv,true);assert.ok(['denied','blocked'].includes(first.network));assert.equal(await f.leases(),1);
 const again=JSON.parse(text(await f.invoke('mcp_request',args)));assert.equal(again.pid,first.pid);assert.equal(again.count,2);assert.equal(await f.leases(),1);
 await f.refresh({env:{VISIBLE_SETTING:'explicit',REVISION:'changed'}});
 const replaced=JSON.parse(text(await f.invoke('mcp_request',args)));assert.notEqual(replaced.pid,first.pid);assert.throws(()=>process.kill(first.pid,0),{code:'ESRCH'});assert.equal(await f.leases(),1);
 await f.executor.releaseRun(f.taskId,f.runId,f.grant.id);assert.throws(()=>process.kill(replaced.pid,0),{code:'ESRCH'});assert.equal(await f.leases(),0);
});

test('managed MXC helper is shared, resists GC through unconfirmed stops and is reclaimed after the last generation',options,async t=>{
 const f=await fixture(t),processes=new ProcessStorage(f.state,{home:f.home,ownerId:f.authority.ownerId});
 const a=await processes.prepare({workspaceId:f.grant.id,taskId:randomUUID()}),b=await processes.prepare({workspaceId:f.grant.id,taskId:randomUUID()});f.cleanup.push(()=>b.finish(),()=>a.finish());
 const start=async budget=>budget.launch({program:process.execPath,args:['-e','setInterval(()=>{},1000)'],cwd:f.root,env:sandboxEnvironment(process.env,{},budget.temporary),filesystem:await nativeSandboxFilesystem({root:f.root,state:f.state,temporary:budget.temporary})});
 const ownerA=await start(a),ownerB=await start(b);assert.equal(await f.leases(),2);
 const env={...process.env};delete env.ZELOS_MXC_EXECUTABLE;
 const cached=spawnSync(process.execPath,['--input-type=module','-e',`import {probeWindowsSandbox} from ${JSON.stringify(new URL('../dist/windows-sandbox.mjs',import.meta.url).href)};console.log(JSON.stringify(await probeWindowsSandbox(${JSON.stringify(f.cache)})))`],{env,encoding:'utf8',windowsHide:true,timeout:15000});assert.equal(cached.status,0,cached.stderr);assert.equal(JSON.parse(cached.stdout).status,'available');
 const l=await f.ledger();f.cleanup.push(()=>l.close());const resources=new StorageResources(l),policy=resolveStorageRetention({storage:{retention:{categories:{capability:{keepVersions:0}}}}});
 assert.ok((await discoverStorageRoots(f.state)).locations.some(value=>value.directory===dirname(l.file)),'helper coordinator is visible to ordinary storage discovery');
 const collect=async()=>{let deleted=0;for(const row of l.db.prepare('SELECT id FROM roots').all())deleted+=(await collectStorageResources(resources,row.id,{policy,now:Date.now()+40*86400000})).deletedResources;return deleted;};
 assert.equal(await collect(),0);await assert.rejects(a.finish(async()=>{throw Error('unconfirmed stop')}),/unconfirmed/);assert.equal(await f.leases(),2);
 await a.finish();assert.equal(await f.leases(),1);process.kill(ownerB.pid,0);assert.equal(await collect(),0);
 await b.finish();assert.equal(await f.leases(),0);assert.ok(await collect()>0);await assert.rejects(stat(join(f.cache,'windows-sandbox',windowsSandboxRuntime.sha256)),{code:'ENOENT'});
});

test('published RePDF stdio keeps durable document identity when the native policy restarts its client',options,async t=>{
 const f=await fixture(t),pdf=new PDFDocument({size:[200,160],margin:10}),chunks=[];
 const bytes=new Promise((resolve,reject)=>{pdf.on('data',chunk=>chunks.push(chunk));pdf.on('end',()=>resolve(Buffer.concat(chunks)));pdf.on('error',reject);});pdf.fontSize(12).text('native MCP document');pdf.end();
 const path=join(f.root,'原件.pdf');await writeFile(path,await bytes);
 const args={serverId:randomUUID(),version:1,name:'RePDF',timeoutMs:30000,connection:{transport:'stdio',command:'zelos-document-mcp',args:['pdf']}};
 const call=async(tool,input)=>{const result=await f.invoke('mcp_request',{...args,operation:{action:'call',tool:'pdf_'+tool,args:input}});assert.equal(!!result.isError,false,JSON.stringify(result));assert.equal(result.structuredContent.ok,true,JSON.stringify(result));return result.structuredContent.data;};
 const opened=await call('open_document',{source:{kind:'local-file',path}});assert.ok(opened.documentId);
 // A hook-policy change renews the execution snapshot without changing the
 // connection or its durable document namespace.
 await f.refresh({disableAllHooks:true});
 const jobId=randomUUID();await call('render',{documentId:opened.documentId,jobId,pages:[1],dpi:72});
 const completed=await call('job_wait',{jobId,timeoutMs:15000});assert.equal(completed.status,'succeeded',JSON.stringify(completed));assert.ok(completed.result.artifacts.some(v=>v.name.endsWith('.png')));
 await f.executor.releaseRun(f.taskId,f.runId,f.grant.id);assert.equal(await f.leases(),0);
});

test('source executor runs search, Skill and stdio MCP through the same native policy',options,async t=>{
 const f=await fixture(t);await f.executor.close();await writeFile(join(f.root,'source.txt'),'source-search');
 const program=join(f.root,'source-mcp.cjs');await writeFile(program,`require('readline').createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);let result;if(m.method==='initialize')result={protocolVersion:'2025-03-26',capabilities:{tools:{}},serverInfo:{name:'source',version:'1'}};else if(m.method==='tools/list')result={tools:[{name:'probe',description:'source fixture',inputSchema:{type:'object',properties:{}}}]};else if(m.method==='tools/call'){let value;try{require('fs').readFileSync(${JSON.stringify(join(f.outside,'secret.txt'))});value='escaped'}catch{value='denied'}result={content:[{type:'text',text:value}]}}if(m.id!==undefined)process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result})+'\\n');});`);
 const entry="import fs from 'node:fs';const r=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));fs.writeFileSync(r.private+'/result.json',JSON.stringify({value:'source-skill'}));",index={'entry.mjs':sha(entry)},checksum=sha(JSON.stringify(index));
 const sources={'SKILL.md':'---\nname: source-skill\ndescription: Source fixture\n---\nRun inspect.','runtime.json':JSON.stringify({format:'zelos.skill-runtime.v2',entry:'entry.mjs',checksum,commands:{inspect:{parameters:{type:'object'},paths:[]}}}),'runtime/entry.mjs':entry,'runtime/runtime-manifest.json':JSON.stringify({checksum,files:index})};
 const files=Object.entries(sources).map(([path,content])=>({path,data:Buffer.from(content).toString('base64')})),bundle={name:'source-skill',files,checksum:skillChecksum(files)};
 const stateOptions={userHome:f.home,userAgentsHome:join(f.home,'.agents'),storage:{home:f.home,ownerId:f.authority.ownerId}};
 const source=`import ${JSON.stringify(import.meta.resolve('reflect-metadata'))};import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
 import {LocalExecutor} from ${JSON.stringify(new URL('../src/executor/local.ts',import.meta.url).href)};
 import {executionContract} from ${JSON.stringify(new URL('../src/execution-contract.ts',import.meta.url).href)};
 import {executionSettingsVersion,nativeSandboxTool} from ${JSON.stringify(new URL('../src/workspace-execution-settings.ts',import.meta.url).href)};
 const authority=${JSON.stringify(f.authority)},executor=new LocalExecutor(${JSON.stringify(f.state)},[${JSON.stringify(f.grant)}],async()=>true,${JSON.stringify(stateOptions)});executor.setExecutionAuthority(authority);let version;
 const invoke=async(tool,args)=>{const call={version:2,id:randomUUID(),taskId:${JSON.stringify(f.taskId)},runId:${JSON.stringify(f.runId)},workspaceId:${JSON.stringify(f.grant.id)},tool,args,deadline:null,authorized:true,...version?{settingsVersion:version}:{},...nativeSandboxTool(tool,args)?{shellSandbox:'windows-mxc'}:{}};call.executionContract=executionContract(call,authority);const receipt=await executor.execute(call);assert.equal(receipt.status,'completed',JSON.stringify(receipt));return receipt.result;};
 try{await executor.initialize();version=executionSettingsVersion((await invoke('workspace_resources',{})).executionSettings);const found=await invoke('find',{pattern:'source.txt'});assert.match(JSON.stringify(found),/source.txt/);await invoke('install_skill',${JSON.stringify(bundle)});assert.equal((await invoke('run_skill',{skill:'source-skill',command:'inspect',args:{}})).value,'source-skill');const mcp=await invoke('mcp_request',{serverId:randomUUID(),version:1,name:'source',timeoutMs:10000,connection:{transport:'stdio',command:process.execPath,args:[${JSON.stringify(program)}]},operation:{action:'call',tool:'probe',args:{}}});assert.match(JSON.stringify(mcp),/denied/);console.log('SOURCE_NATIVE_TOOLS_OK');}finally{await executor.close();}`;
 const result=spawnSync(process.execPath,['--import',import.meta.resolve('tsx/esm'),'--input-type=module','-e',source],{encoding:'utf8',windowsHide:true,timeout:60000});
 assert.equal(result.status,0,result.stderr+result.stdout);assert.match(result.stdout,/SOURCE_NATIVE_TOOLS_OK/);assert.equal(await f.leases(),0);
});
