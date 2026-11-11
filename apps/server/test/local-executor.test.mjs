import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve, isAbsolute } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { spawn,spawnSync } from 'node:child_process';
import {once} from 'node:events';
import {listExecutionStorage} from '../dist/storage-execution.mjs';
import {openStorageLedger} from '../dist/storage-ledger.mjs';
import {storageLocation} from '../dist/storage-governance.mjs';
import { LocalExecutor } from '../dist/executor/local.js';
import { LocalSnapshots } from '../dist/executor/snapshots.js';
import { localAgentTools } from '../dist/local-agent-tools.js';
import { AgentExecution } from '../dist/agent-execution.js';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { storeReceipt,loadReceipt } from '../dist/executor/content-store.js';
import {setTimeout as delay} from 'node:timers/promises';

process.env.PI_OFFLINE = '1';
test('a committed budget settlement with a lost acknowledgement closes every retained guard on retry',{skip:process.platform!=='win32',timeout:15000},async t=>{
 const {ShellStorage}=await import('../dist/executor/shell-storage.js');
 const {root,state,call,executor}=await fixture(t,async()=>true);await executor.initialize();
 const storage=new ShellStorage(state,{home:state,ownerId:'executor-'+createHash('sha256').update(resolve(state)).digest('hex')});
 const bundle=await storage.prepare(call('powershell',{}),root,process.env),guard=bundle.guards[1],stop=guard.stop;let lost=false;
 t.mock.method(guard,'stop',async(...args)=>{const value=await stop(...args);if(!lost){lost=true;throw Error('budget acknowledgement lost');}return value;});
 await assert.rejects(bundle.stop(async()=>{}),/budget acknowledgement lost/);
 assert.equal(storage.recovering.size,2);await storage.retryPending();assert.equal(storage.recovering.size,0);
 assert.equal((await listExecutionStorage(state,{kind:'desktop-shell'})).length,0);
});
for(const area of ['project','logs','temporary'])test(`desktop Shell stops real ${area} growth and settles only after Job exit`,{skip:process.platform!=='win32',timeout:30000},async t=>{
 const {root,state,executor,call}=await fixture(t,async()=>true);await mkdir(state,{recursive:true});
 await writeFile(join(state,'settings.json'),JSON.stringify({storage:{budget:{limits:{workspaceMiB:1,taskMiB:1},streamChunkMiB:1}}}));
 const code="const fs=require('fs'),path=require('path');fs.writeFileSync('writer.pid',String(process.pid));"+
   (area==='logs'?"process.stdout.write('x'.repeat(1200000));":`fs.writeFileSync(${area==='project'?"'retained.bin'":"path.join(process.env.TEMP,'retained.bin')"},Buffer.alloc(1200000));`)+"setInterval(()=>{},1000);";
 await writeFile(join(root,'writer.cjs'),code);
 const request=call('powershell',{command:'node writer.cjs'}),result=await executor.execute(request);
 assert.ok(result.status==='failed'||result.result?.isError,'quota violation must reach the caller');
 const pid=Number(await readFile(join(root,'writer.pid'),'utf8'));
 for(let i=0;i<200&&executor.commandLogs.groups.size;i++)await delay(20);
 assert.equal(executor.commandLogs.groups.size,0);assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});
 assert.equal((await listExecutionStorage(state,{kind:'desktop-shell'})).length,0);
 const path=area==='logs'?join(state,'command-logs',request.taskId,request.id+'.log'):area==='temporary'?join(state,'logs',request.taskId,'retained.bin'):join(root,'retained.bin');
 assert.equal((await readFile(path)).length,1200000);
 const ledger=await openStorageLedger((await storageLocation(state)).directory);
 try{const rows=ledger.db.prepare("SELECT * FROM operations WHERE external_context IS NOT NULL").all();assert.equal(rows.length,3);assert.ok(rows.every(row=>row.status!=='held'));assert.ok(rows.some(row=>row.status==='overdrawn'));}finally{ledger.close();}
});

test('executor initialization recovers a crashed Shell host before advertising new work',{skip:process.platform!=='win32',timeout:30000},async t=>{
 const {root,state,grant,call,executor,restart,cleanup}=await fixture(t,async()=>true);await executor.close();
 const childCode="require('fs').writeFileSync('background.pid',String(process.pid));require('fs').writeFileSync('saved.bin',Buffer.alloc(4096));setInterval(()=>{},1000);";
 await writeFile(join(root,'start.cjs'),`require('child_process').spawn(process.execPath,['-e',${JSON.stringify(childCode)}],{detached:true,stdio:'ignore',windowsHide:true}).unref();`);
 const source=`import {LocalExecutor} from ${JSON.stringify(new URL('../dist/executor/local.js',import.meta.url).href)};const executor=new LocalExecutor(${JSON.stringify(state)},[${JSON.stringify(grant)}],async()=>true);await executor.initialize();const result=await executor.execute(${JSON.stringify(call('powershell',{command:'node start.cjs'}))});process.send(result);setInterval(()=>{},1000);`;
 const host=spawn(process.execPath,['--input-type=module','-e',source],{stdio:['ignore','ignore','pipe','ipc'],windowsHide:true});host.stderr.resume();const exited=once(host,'exit');
 cleanup.push(async()=>{if(host.exitCode===null&&host.signalCode===null){host.kill();await exited;}});
 const [result]=await Promise.race([once(host,'message'),exited.then(()=>{throw Error('fixture host exited');})]);assert.equal(result.status,'completed',JSON.stringify(result));
 const records=await listExecutionStorage(state,{kind:'desktop-shell'});assert.equal(records.length,3);
 for(let i=0;i<150;i++){try{await readFile(join(root,'background.pid'));break;}catch{await delay(20);}}
 const pid=Number(await readFile(join(root,'background.pid'),'utf8'));process.kill(pid,0);
 const restarted=restart();
 await assert.rejects(restarted.initialize(),{code:'STORAGE_OPERATION_BUSY'});
 host.kill();await exited;await restarted.initialize();
 assert.equal((await listExecutionStorage(state,{kind:'desktop-shell'})).length,0);assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});
 assert.equal((await readFile(join(root,'saved.bin'))).length,4096);
});
test('task generation reuses one worker, releases only its run and refuses late effects after restart',{skip:process.platform!=='win32',timeout:45000},async t=>{
 const {root,state,executor,call,grant,restart}=await fixture(t,async()=>true);
 await writeFile(join(root,'write.cjs'),"console.log('worker-output');");
 const first=call('powershell',{command:'node write.cjs'}),run=first.runId;
 assert.equal((await executor.execute(first)).status,'completed');
 const [group]=executor.commandLogs.groups.values(),owner=(await group.session).owner;
 const next=await executor.execute(call('bash',{command:'node write.cjs'}));assert.equal(next.status,'completed',JSON.stringify(next));
 assert.equal(executor.commandLogs.groups.size,1);assert.equal((await [...executor.commandLogs.groups.values()][0].session).owner.pid,owner.pid);
 await executor.releaseRun(first.taskId,run,grant.id);assert.throws(()=>process.kill(owner.pid,0),{code:'ESRCH'});
 const late=await executor.execute(call('powershell',{command:"Set-Content late-effect bad"}));assert.equal(late.status,'failed');await assert.rejects(readFile(join(root,'late-effect')),{code:'ENOENT'});
 const newRun=call('powershell',{command:'node write.cjs'},{runId:'new-run'});assert.equal((await executor.execute(newRun)).status,'completed');
 const newer=(await [...executor.commandLogs.groups.values()][0].session).owner;
 await executor.releaseRun(first.taskId,run,grant.id);process.kill(newer.pid,0);
 await executor.close();
 const restarted=restart();
 const repeated=await restarted.execute(call('powershell',{command:"Set-Content restart-effect bad"}));assert.equal(repeated.status,'failed');await assert.rejects(readFile(join(root,'restart-effect')),{code:'ENOENT'});
});

test('release waits for active shell logs and leaves another task generation running',{skip:process.platform!=='win32',timeout:45000},async t=>{
 const {root,state,executor,call,grant}=await fixture(t,async()=>true);
 await writeFile(join(root,'wait.cjs'),"require('fs').writeFileSync(process.argv[2],String(process.pid));console.log('started');setInterval(()=>{},1000);");
 const first=call('powershell',{command:'node wait.cjs first.pid'},{subtaskInputs:['wait.cjs']}),second=call('powershell',{command:'node wait.cjs second.pid'},{taskId:randomUUID(),subtaskInputs:['wait.cjs']});
 // Different isolated tasks get different granted task roots. The production
 // scheduler must allow both generations to exist independently.
 const a=executor.execute(first),b=executor.execute(second);
 for(let n=0;n<400&&executor.commandLogs.groups.size<2;n++)await delay(20);
 assert.equal(executor.commandLogs.groups.size,2);
 const other=[...executor.commandLogs.groups.values()].find(group=>group.taskId===second.taskId),otherOwner=(await other.session).owner;
 await executor.releaseRun(first.taskId,first.runId,grant.id);await a;
 const manifest=JSON.parse(await readFile(join(state,'command-logs',first.taskId,first.id+'.json'),'utf8'));assert.equal(manifest.status,'interrupted');assert.match(manifest.hash,/^[a-f0-9]{64}$/);
 process.kill(otherOwner.pid,0);await executor.releaseRun(second.taskId,second.runId,grant.id);await b;
});

test('completed shell commands retain detached writers until executor shutdown confirms tree exit',{skip:process.platform!=='win32',timeout:30000},async t=>{
 const {root,executor,call}=await fixture(t,async()=>true);
 const child="require('fs').writeFileSync('background.pid',String(process.pid));setInterval(()=>require('fs').appendFileSync('background.bin',Buffer.alloc(64)),30);";
 await writeFile(join(root,'start-background.cjs'),`require('child_process').spawn(process.execPath,['-e',${JSON.stringify(child)}],{detached:true,stdio:'ignore',windowsHide:true}).unref();console.log('started');`);
 const result=await executor.execute(call('bash',{command:'node start-background.cjs'}));assert.equal(result.status,'completed',JSON.stringify(result));assert.equal(result.result.isError,undefined);
 let pid;for(let i=0;i<150;i++){try{pid=Number(await readFile(join(root,'background.pid'),'utf8'));await readFile(join(root,'background.bin'));break;}catch{await delay(20);}}
 assert.ok(pid);process.kill(pid,0);await executor.close();assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});
 const saved=await readFile(join(root,'background.bin'));await delay(100);assert.deepEqual(await readFile(join(root,'background.bin')),saved);
});

test('a lost stop acknowledgement retains the generation until a confirmed release retry',{skip:process.platform!=='win32',timeout:30000},async t=>{
 const {executor,call,grant}=await fixture(t,async()=>true),request=call('powershell',{command:'Write-Output retained'});
 assert.equal((await executor.execute(request)).status,'completed');
 const [group]=executor.commandLogs.groups.values(),session=await group.session,stop=session.stop;let fail=true;
 t.mock.method(session,'stop',async()=>{const proof=await stop();if(fail){fail=false;throw Error('stop acknowledgement lost');}return proof;});
 await assert.rejects(executor.releaseRun(request.taskId,request.runId,grant.id),/stop acknowledgement lost/);
 assert.ok([...executor.commandLogs.groups.values()].includes(group),'unconfirmed owner remains reachable for retry');
 assert.equal((await executor.execute(call('powershell',{command:'Write-Output late'}))).status,'failed');
 await executor.releaseRun(request.taskId,request.runId,grant.id);
 assert.equal(executor.commandLogs.groups.size,0);assert.throws(()=>process.kill(session.owner.pid,0),{code:'ESRCH'});
});

test('a full disk during release still stops the real Job and preserves a retryable error',{skip:process.platform!=='win32',timeout:30000},async t=>{
 const {executor,call,grant,state}=await fixture(t,async()=>true),request=call('powershell',{command:'Write-Output before-release'});
 assert.equal((await executor.execute(request)).status,'completed');
 const [group]=executor.commandLogs.groups.values(),session=await group.session,save=executor.commandLogs.save;
 const stub=t.mock.method(executor.commandLogs,'save',async function(path,value){
  if(value.released)throw Object.assign(Error('fixture disk full'),{code:'ENOSPC'});
  return save.call(this,path,value);
 });
 await assert.rejects(executor.releaseRun(request.taskId,request.runId,grant.id),{code:'ENOSPC'});
 assert.throws(()=>process.kill(session.owner.pid,0),{code:'ESRCH'});assert.equal(executor.commandLogs.groups.size,0);
 assert.equal((await executor.execute(call('powershell',{command:'Write-Output late'}))).status,'failed');
 stub.mock.restore();await executor.releaseRun(request.taskId,request.runId,grant.id);
 const hash=createHash('sha256').update(JSON.stringify([request.taskId,request.runId,grant.id])).digest('hex');
 assert.equal(JSON.parse(await readFile(join(state,'command-logs',request.taskId,'.released-'+hash+'.json'),'utf8')).released,true);
});
test('cancel and grant revocation reap writers from already completed shell calls',{skip:process.platform!=='win32',timeout:30000},async t=>{
 const {root,executor,call,grant}=await fixture(t,async()=>true);
 const writer="require('fs').writeFileSync('background.pid',String(process.pid));setInterval(()=>{},1000);";
 await writeFile(join(root,'start-background.cjs'),`require('child_process').spawn(process.execPath,['-e',${JSON.stringify(writer)}],{detached:true,stdio:'ignore',windowsHide:true}).unref();`);
 for(const reason of ['cancel','revoke']){
  const request=call('powershell',{command:'node start-background.cjs'});
  const result=await executor.execute(request);assert.equal(result.status,'completed',JSON.stringify(result));
  let pid;for(let i=0;i<200;i++){try{pid=Number(await readFile(join(root,'background.pid'),'utf8'));break;}catch{await delay(20);}}assert.ok(pid);process.kill(pid,0);
  if(reason==='cancel')executor.cancel(request.id);else executor.revokeGrant(grant.id);
  let stopped=false;for(let i=0;i<300;i++){try{process.kill(pid,0);await delay(20);}catch(error){assert.equal(error.code,'ESRCH');stopped=true;break;}}
  assert.equal(stopped,true,reason+' must stop the completed call background process');await rm(join(root,'background.pid'));
 }
});
test('large native shell output preserves full bytes under pipe backpressure',{skip:process.platform!=='win32',timeout:30000},async t=>{
 const {root,state,executor,call}=await fixture(t,async()=>true),expected=Buffer.from('中文输出\n'.repeat(131072));
 await writeFile(join(root,'output.cjs'),"process.stdout.write('中文输出\\n'.repeat(131072));");
 const request=call('bash',{command:'node output.cjs'}),result=await executor.execute(request);
 assert.equal(result.status,'completed',JSON.stringify(result));assert.notEqual(result.result.isError,true);
 assert.deepEqual(await readFile(join(state,'command-logs',request.taskId,request.id+'.log')),expected);
 assert.equal(result.result.details.truncation.truncated,true);
});
const hash = value => createHash('sha256').update(value).digest('hex');
const content = result => result.result?.content?.filter(c => c.type === 'text').map(c => c.text).join('\n');
test('compressed receipts and snapshots share verified objects; missing receipts never replay effects',async t=>{
  const {root,state,executor,call,grant}=await fixture(t);
  await writeFile(join(root,'large.txt'),'immutable-evidence\n'.repeat(3000));
  const request=call('read',{path:'large.txt'}),result=await executor.execute(request);
  assert.equal(result.status,'completed');
  const receipt=JSON.parse(await readFile(join(state,'receipts',request.id+'.json'),'utf8'));
  assert.equal(receipt.storageVersion,2);assert.deepEqual((await loadReceipt(state,receipt)).result,result.result);
  const repeated=await storeReceipt(state,{result:result.result});assert.equal(receipt.resultObject.hash,repeated.resultObject.hash);
  await rm(join(state,'objects','sha256',receipt.resultObject.hash.slice(0,2),receipt.resultObject.hash+'.gz'));
  await writeFile(join(root,'large.txt'),'changed source');
  await assert.rejects(executor.execute(request),/ENOENT/);
  const snapshots=new LocalSnapshots(state),small=Buffer.from('a');const digest=await snapshots.put(grant.id,root,'small.txt',small);
  assert.deepEqual(await snapshots.get(grant.id,root,'small.txt',digest,1),small);
});
async function fixture(t, approve = async () => false) {
  const dir = await mkdtemp(join(tmpdir(), 'zelos-executor-'));
  const root = join(dir, 'workspace'); await mkdir(root);
  const grant = { id: randomUUID(), name: 'fixture', root }, taskId = randomUUID(), state = join(dir, 'state');
  const executor = new LocalExecutor(state, [grant], approve);
  const instances = [executor], cleanup = [];
  const restart = () => { const next = new LocalExecutor(state, [grant], approve); instances.push(next); return next; };
  t.after(async()=>{
    for (const close of cleanup) await close();
    for (const instance of instances) await instance.close();
    const path=relative(resolve(tmpdir()),resolve(dir));assert.ok(path.startsWith('zelos-executor-')&&!isAbsolute(path)&&!path.startsWith('..'));
    await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  });
  const call = (tool, args = {}, extra = {}) => ({ version: 1, id: randomUUID(), taskId, runId: 'fixture', workspaceId: grant.id, tool, args, deadline: Date.now() + 20000, ...extra });
  return { dir, root, grant, executor, call, state, restart, cleanup };
}

test('desktop view_image exposes crop/rotation through the real executor and persists visual evidence', async t => {
  const { root, executor, call, state, grant, restart } = await fixture(t);
  const path = Array.from({length: 6}, (_, i) => `图纸-${i}-${'a'.repeat(45)}`).join('/') + '/page.png';
  await mkdir(join(root, path, '..'), {recursive: true});
  const source = createCanvas(8, 6), ctx = source.getContext('2d');
  for(let y=0;y<6;y++)for(let x=0;x<8;x++) { ctx.fillStyle=`rgb(${x*30},${y*40},${(x+y)*15})`;ctx.fillRect(x,y,1,1); }
  const png = source.toBuffer('image/png');await writeFile(join(root, path), png);
  let envelope, calls=0, enabled=true;
  const devices = {call:async (_owner, request) => {
    calls++;envelope={...call(request.tool,request.args),...request};
    const receipt=await executor.execute(envelope);assert.equal(receipt.error,undefined,receipt.error?.message);return receipt.result;
  }};
  const task={id:call('read').taskId,owner_id:randomUUID(),workspace_id:grant.id};
  const definitions=localAgentTools(devices,{},task,process.platform,'fixture',async()=>{},()=>{},()=>enabled);
  const tool=definitions.find(item=>item.name==='view_image');assert.ok(tool,'desktop must expose the promised image tool');
  assert.ok(tool.outputSchema?.properties?.source,'codemode needs the structured image and coordinate contract');
  const region={x:2,y:1,width:3,height:2};
  const result=await tool.execute('crop', {path,region,rotate:90});
  assert.equal(result.details.width,2);assert.equal(result.details.height,3);
  assert.deepEqual(result.structuredContent.source,{sha256:hash(png),imageSha256:hash(Buffer.from(result.structuredContent.data,'base64')),
    width:8,height:6,coordinateSpace:'decoded-image-pixels',region,rotation:90,imageToSource:[0,1,2,-1,0,3]});
  const output=createCanvas(2,3);output.getContext('2d').drawImage(await loadImage(Buffer.from(result.structuredContent.data,'base64')),0,0);
  for(let v=0;v<3;v++)for(let u=0;u<2;u++)assert.deepEqual(output.getContext('2d').getImageData(u,v,1,1).data,ctx.getImageData(2+v,2-u,1,1).data);
  const observations=[];
  const execution=new AgentExecution({query:async()=>({}),one:async()=>null},{id:task.id,permission_mode:'full'},
    {retries:0,autoCompact:true},async(type,data)=>{if(type==='visual_observation')observations.push(data);},()=>{});
  await execution.wrap({name:'view_image',execute:async()=>result}).execute('visual-crop',{path,region,rotate:90});
  assert.equal(observations.length,1);assert.equal(observations[0].sha256,hash(png));
  assert.deepEqual(observations[0].imageToSource,[0,1,2,-1,0,3]);
  const restarted=restart();
  await writeFile(join(root,path),createCanvas(1,1).toBuffer('image/png'));
  assert.deepEqual((await restarted.execute(envelope)).result,JSON.parse(JSON.stringify(result)),'replay retains the observed version');
  await restarted.close();
  enabled=false;
  await assert.rejects(tool.execute('disabled',{path}),/视觉/);assert.equal(calls,1);
  assert.equal(localAgentTools(devices,{},task,process.platform,'fixture',async()=>{},()=>{},false).some(t=>t.name==='view_image'),false);
});

test('local view_image enforces image bounds, workspace grants and cancellation', async t => {
  const {root,dir,executor,call}=await fixture(t);
  const png=createCanvas(8,6).toBuffer('image/png');await writeFile(join(root,'page.png'),png);
  const first=await executor.execute(call('view_image',{path:'page.png'}));
  assert.equal(first.error,undefined,first.error?.message);assert.equal(first.result.structuredContent.data,png.toString('base64'));
  await mkdir(join(dir,'outside'));await writeFile(join(dir,'outside','page.png'),png);
  await symlink(join(dir,'outside'),join(root,'linked'),process.platform==='win32'?'junction':'dir');
  for(const args of [{path:'../outside/page.png'},{path:'linked/page.png'},
    {path:'page.png',region:{x:7,y:0,width:2,height:1}},{path:'page.png',rotate:45}]){
    const result=await executor.execute(call('view_image',args));assert.equal(result.status,'failed');assert.equal(result.result,undefined);
  }
  const aborted=await executor.execute(call('view_image',{path:'page.png'},{deadline:Date.now()-1}));assert.equal(aborted.status,'failed');
  executor.setGrants([]);assert.match((await executor.execute(call('view_image',{path:'page.png'}))).error.message,/授权/);
});
test('local tools retain Pi truncation, images, edit preparation and details', async t => {
  const { root, executor, call } = await fixture(t);
  await writeFile(join(root, 'large.txt'), Array.from({ length: 2505 }, (_, n) => 'line-' + (n + 1)).join('\n'));
  const first = await executor.execute(call('read', { path: 'large.txt' }));
  assert.match(content(first), /Use offset=2001/);
  assert.equal(first.result.details.truncation.outputLines, 2000);
  assert.equal(content(await executor.execute(call('read', { path: 'large.txt', offset: 2001, limit: 1 }))).startsWith('line-2001'), true);
  const edited = await executor.execute(call('edit', { path: 'large.txt', oldText: 'line-2505', newText: 'last' }));
  assert.equal(edited.error, undefined, edited.error?.message);
  assert.ok(edited.result.details.diff); assert.ok(edited.result.details.patch);
  assert.match(await readFile(join(root, 'large.txt'), 'utf8'), /last$/);
  const png = createCanvas(20, 20).toBuffer('image/png');
  await writeFile(join(root, 'image.bin'), png);
  const image = await executor.execute(call('read', { path: 'image.bin' }));
  assert.ok(image.result.content.some(c => c.type === 'image' && c.data));
  assert.equal(image.result.details.visualSource.sha256,hash(png));
  const observations=[];
  const execution=new AgentExecution({query:async()=>({}),one:async()=>null},{id:randomUUID(),permission_mode:'full'},
    {retries:0,autoCompact:true},async(type,data)=>{if(type==='visual_observation')observations.push(data);},()=>{});
  await execution.wrap({name:'read',execute:async()=>image.result}).execute('image-read',{path:'image.bin'});
  assert.equal(observations[0].sha256,hash(png));assert.equal(observations[0].path,'image.bin');
  await execution.wrap({name:'read',execute:async()=>({...image.result,content:[{type:'text',text:'image generated'}]})}).execute('text-only',{path:'image.bin'});
  assert.equal(observations.length,1,'text-only results never create a visual receipt');
});

test('Windows Python output preserves Chinese text through Bash and persisted logs', { skip: process.platform !== 'win32' }, async t => {
  if (spawnSync('py', ['-3', '--version']).status !== 0) return t.skip('Python launcher unavailable');
  const { root, executor, call } = await fixture(t, async () => true);
  await writeFile(join(root, 'unicode.py'), 'print("肇庆工程：端子排图，电压220千伏")\n', 'utf8');
  const request = call('bash', { command: 'py -3 unicode.py' }, { authorized: true });
  const result = await executor.execute(request);
  assert.equal(result.error, undefined, result.error?.message);
  assert.match(content(result), /肇庆工程：端子排图，电压220千伏/);
  assert.doesNotMatch(content(result), /\uFFFD/);
  const log = await readFile(join(executor.stateDir, 'command-logs', request.taskId, request.id + '.log'), 'utf8');
  assert.match(log, /肇庆工程：端子排图，电压220千伏/);
});

test('Windows Bash preserves long Unicode heredocs and executes commands after them', { skip: process.platform !== 'win32' }, async t => {
  const { root, executor, call } = await fixture(t, async () => true);
  const payload = Array.from({ length: 112 }, (_, i) => `${i}: 端子排中文路径 ${'x'.repeat(60)} $literal \\wire "value"`).join('\n');
  const command = `cat > long-input.txt <<'ZELOS_END'\n${payload}\nZELOS_END\nprintf 'tail-complete' > tail.txt`;
  assert.ok(command.length > 8192 && command.length < 12000);
  const result = await executor.execute(call('bash', { command }, { authorized: true }));
  assert.equal(result.error, undefined, result.error?.message);
  assert.notEqual(result.result.isError, true, content(result));
  assert.equal(await readFile(join(root, 'long-input.txt'), 'utf8'), payload + '\n');
  assert.equal(await readFile(join(root, 'tail.txt'), 'utf8'), 'tail-complete');
});
test('writes require current read versions, with no filesystem escape through traversal or junctions', async t => {
  const { root, dir, executor, call } = await fixture(t);
  await writeFile(join(root, 'proof.txt'), 'original');
  assert.match((await executor.execute(call('write', { path: 'proof.txt', content: 'bad' }))).error.message, /尚未读取/);
  await executor.execute(call('read', { path: 'proof.txt' }));
  await writeFile(join(root, 'proof.txt'), 'user changed');
  assert.match((await executor.execute(call('edit', { path: 'proof.txt', edits: [{ oldText: 'user changed', newText: 'bad' }] }))).error.message, /版本已变化/);
  assert.equal(await readFile(join(root, 'proof.txt'), 'utf8'), 'user changed');
  await executor.execute(call('read', { path: 'proof.txt' }));
  const good = await executor.execute(call('write', { path: 'proof.txt', content: 'updated' }));
  assert.equal(good.result.localFile.hash, hash('updated'));
  await mkdir(join(dir, 'outside')); await writeFile(join(dir, 'outside/private.txt'), 'private');
  await symlink(join(dir, 'outside'), join(root, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
  for (const path of ['../outside/private.txt', 'linked/private.txt']) assert.ok((await executor.execute(call('read', { path }))).error);
  assert.ok((await executor.execute(call('write', { path: 'linked/new.txt', content: 'bad' }))).error);
  assert.ok((await executor.execute(call('read', { path: 'proof.txt', offset: 0 }))).error);
});
test('durable receipts replay results but never repeat completed or uncertain effects', async t => {
  const { root, executor, call, state, grant, restart } = await fixture(t);
  const request = call('write', { path: 'once.txt', content: 'first' });
  const first = await executor.execute(request);
  await writeFile(join(root, 'once.txt'), 'external change');
  const restarted = restart();
  assert.deepEqual(await restarted.execute(request), JSON.parse(JSON.stringify(first)));
  assert.equal(await readFile(join(root, 'once.txt'), 'utf8'), 'external change');
  await assert.rejects(restarted.execute({ ...request, args: { path: 'once.txt', content: 'changed' } }), /冲突/);
  const interrupted = call('write', { path: 'uncertain.txt', content: 'must not run' });
  const digest = hash(JSON.stringify([interrupted.taskId, interrupted.runId, interrupted.workspaceId, interrupted.tool, interrupted.args]));
  await writeFile(join(state, 'receipts', interrupted.id + '.json'), JSON.stringify({ digest, status: 'started' }));
  assert.equal((await restarted.execute(interrupted)).error.code, 'EXECUTION_UNCERTAIN');
  await assert.rejects(readFile(join(root, 'uncertain.txt')), { code: 'ENOENT' });
  await restarted.close();
});
test('local approval, cancellation, full logs and task-scoped continuation are enforced', { timeout: 30000 }, async t => {
  let allowed = false;
  const { executor, call, root } = await fixture(t, async () => allowed);
  assert.match((await executor.execute(call('bash', { command: 'echo nope > denied.txt' }))).error.message, /拒绝/);
  await assert.rejects(readFile(join(root, 'denied.txt')), { code: 'ENOENT' });
  allowed = true;
  const shell = process.platform === 'win32' ? 'powershell' : 'bash';
  const command = process.platform === 'win32' ? '1..2505 | ForEach-Object { "line-$_" }' : 'seq 1 2505';
  const result = await executor.execute(call(shell, { command, timeout: 10 }));
  assert.equal(result.error, undefined, result.error?.message);
  const path = result.result.details.fullOutputPath;
  assert.ok(path); assert.equal(result.result.details.truncation.outputLines, 2000);
  const continued = await executor.execute(call('read', { path, limit: 1 }));
  assert.equal(continued.error, undefined, continued.error?.message);
  assert.match(content(continued), /Use offset=2/);
  const crossed = await executor.execute(call('read', { path }, { taskId: randomUUID() }));
  assert.ok(crossed.error);
  const slow = call(shell, { command: process.platform === 'win32' ? "Write-Output 'started'; Start-Sleep -Seconds 10" : 'echo started; sleep 10' });
  const done = executor.execute(slow, update => { if (JSON.stringify(update).includes('started')) executor.cancel(slow.id); });
  assert.equal((await done).error.code, 'EXECUTION_UNCERTAIN');
});

test('native shell error results survive desktop transport and replay without repeating effects', async t => {
  const { executor, call, root } = await fixture(t, async () => true);
  const shell = process.platform === 'win32' ? 'powershell' : 'bash';
  const command = process.platform === 'win32'
    ? "Add-Content -LiteralPath once.txt -Value once; Write-Output 'command failed'; exit 2"
    : "echo once >> once.txt; echo 'command failed'; exit 2";
  const envelope = call(shell, { command, timeout: 5 }), receipts = [];
  const db = { query: async () => ({}), one: async sql => sql.startsWith('SELECT allowed') ? null : receipts.length ? { data: receipts.at(-1) } : null };
  const run = () => new AgentExecution(db, { id: envelope.taskId, permission_mode: 'full' }, { retries: 0, autoCompact: true }, async (type, value) => { if (type === 'tool_receipt') receipts.push(value); }, () => {});
  const tool = { name: shell, execute: async () => (await executor.execute(envelope)).result };
  const first = await run().wrap(tool).execute(envelope.id, envelope.args);
  assert.equal(first.isError, true); assert.equal(first.structuredContent.exit_code, 2);
  assert.equal(receipts.at(-1).status, 'failed');
  assert.deepEqual(await run().wrap(tool).execute(envelope.id, envelope.args), first);
  assert.deepEqual((await executor.execute(envelope)).result, JSON.parse(JSON.stringify(first)));
  assert.equal((await readFile(join(root, 'once.txt'), 'utf8')).trim(), 'once');
});
test('workspace grants can be revoked, and bounded exports verify the registered revision', async t => {
  const { executor, call, root } = await fixture(t);
  await writeFile(join(root, 'file.txt'), 'revision');
  const info = (await executor.execute(call('stat_file', { path: 'file.txt' }))).result;
  const exported = (await executor.execute(call('export_file', { path: info.path, hash: info.hash }))).result;
  assert.equal(Buffer.from(exported.base64, 'base64').toString(), 'revision');
  await writeFile(join(root, 'file.txt'), 'changed');
  assert.ok((await executor.execute(call('export_file', { path: info.path, hash: info.hash }))).error);
  executor.setGrants([]);
  assert.match((await executor.execute(call('ls'))).error.message, /授权/);
});

test('local artifact snapshots survive edits, deletion and restart without weakening current-version checks', async t => {
  const { executor, call, root, state, grant, restart } = await fixture(t);
  const first = await executor.execute(call('write', { path: 'draft.txt', content: 'first\n' }));
  assert.equal(first.error, undefined);
  assert.equal(first.result.localChanges[0].kind, 'created');
  await executor.execute(call('read', { path: 'draft.txt' }));
  const edit = await executor.execute(call('edit', { path: 'draft.txt', oldText: 'first', newText: 'second' }));
  assert.ok(edit.result.details.diff);
  assert.ok(edit.result.localChanges[0].lines.some(line => line.kind === 'remove' && line.text === 'first'));
  const old = first.result.localFile;
  assert.ok((await executor.execute(call('stat_file', { path: old.path, hash: old.hash }))).error);
  await rm(join(root, 'draft.txt'));
  const restarted = restart();
  const readOld = await restarted.execute(call('export_file', { path: old.path, hash: old.hash }));
  assert.equal(readOld.error, undefined, readOld.error?.message);
  assert.equal(Buffer.from(readOld.result.base64, 'base64').toString(), 'first\n');
  const staged = await restarted.execute(call('stage_file', { source: old.path, hash: old.hash, path: '.zelos/inputs/jobs/old.txt' }));
  assert.equal(staged.error, undefined, staged.error?.message);
  assert.equal(await readFile(join(root, '.zelos/inputs/jobs/old.txt'), 'utf8'), 'first\n');
  assert.ok((await restarted.execute(call('stage_file', { source: old.path, hash: old.hash, path: 'overwrite.txt' }))).error);
  assert.ok((await restarted.execute(call('stage_file', { source: '../outside.txt', hash: old.hash, path: '.zelos-input/jobs/bad.txt' }))).error);
  assert.ok((await restarted.execute(call('export_file', { path: 'different.txt', hash: old.hash }))).error);
  restarted.setGrants([{ ...grant, id: randomUUID() }]);
  assert.ok((await restarted.execute(call('export_file', { path: old.path, hash: old.hash }))).error);
  await restarted.close();
});

test('explicit publishing captures shell output; snapshots validate bytes and are scoped to workspace and path', async t => {
  const { executor, call, root, state, grant } = await fixture(t);
  await writeFile(join(root, 'published.txt'), 'shell result');
  const info = (await executor.execute(call('snapshot_file', { path: 'published.txt' }))).result;
  await writeFile(join(root, 'published.txt'), 'changed outside');
  assert.equal(Buffer.from((await executor.execute(call('export_file', info))).result.base64, 'base64').toString(), 'shell result');
  const snapshots = new LocalSnapshots(state);
  assert.equal(await snapshots.get(randomUUID(), root, info.path, info.hash), undefined);
  assert.equal(await snapshots.get(grant.id, root, 'other.txt', info.hash), undefined);
  await assert.rejects(snapshots.get(grant.id, root, info.path, '../bad'), /哈希/);
  const file = await snapshots.location(grant.id, root, info.path, info.hash);
  await writeFile(file, 'corrupt');
  assert.match((await executor.execute(call('export_file', info))).error.message, /快照校验失败/);
});

test('cloud change persistence failure halts the Agent after a completed native write', async () => {
  let calls = 0, halted = '';
  const devices = { call: async () => { calls++; return { content: [], details: {}, localChanges: [{ path: 'file.txt', kind: 'created', beforeBytes: 0, afterBytes: 1, lines: [{ kind: 'add', text: 'x' }] }] }; } };
  const definitions = localAgentTools(devices, {}, { id: randomUUID(), owner_id: randomUUID(), workspace_id: randomUUID() }, process.platform, 'run', async () => { throw Error('fixture database failure'); }, reason => { halted = reason; });
  await assert.rejects(definitions.find(tool => tool.name === 'write').execute('write-once', { path: 'file.txt', content: 'x' }), error => error.code === 'EXECUTION_UNCERTAIN');
  assert.equal(calls, 1); assert.match(halted, /不能重复写入/);
});
