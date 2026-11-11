import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {mkdtemp,mkdir,readFile,writeFile,rm,symlink,readdir,lstat} from 'node:fs/promises';
import {join,resolve,relative} from 'node:path';
import {tmpdir} from 'node:os';
import JSZip from 'jszip';
import {buildProjectOutput,projectOutputDocuments,projectOutputArchive,writeProjectOutput} from '../dist/project-output.js';
import {outputSchema} from '../dist/project-contracts.js';
import {reserveOwnedDirectoriesWrite} from '../dist/storage-owned-write.mjs';
import {storageLocation} from '../dist/storage-governance.mjs';
import {openStorageLedger} from '../dist/storage-ledger.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

// This fixture starts at the independently verified file boundary. Real
// recognition-result validation is exercised by project-delivery.test.mjs.
function fixture(){
  const projectTaskId=randomUUID(),taskId=randomUUID(),sourceHash=sha('original'),sourceId='sha256:'+sourceHash;
  const bytes=new Map(),files=['legacy/task/terminal-result.json','legacy/task/terminal-result.xlsx','legacy/task/raw/pages/page-001.png','input/original.pdf'].map((path,index)=>{
    const content=Buffer.from('verified file '+index),id=randomUUID();bytes.set(id,content);
    return {id,path,name:path.split('/').at(-1),sha256:sha(content),bytes:content.length,version:1};
  });
  const source={sourceId,sha256:sourceHash,bytes:8,scope:'whole-original',references:[{path:'original.pdf'}],disposition:'process'};
  const proof={schemaVersion:'zelos.drawing-delivery.v1',sourceId,taskId,executionEpoch:0,deliveryStatus:'verified',reviewStatus:'pending',recognitionAccuracyVerified:false,
    resultSha256:files[0].sha256,scope:{kind:'pdf',pageCount:1},verifierChecksum:'a'.repeat(64),files,warnings:[],verifiedAt:'2026-10-18T00:00:00Z'};
  const entry={...source,taskId,executionStatus:'completed',deliveryStatus:'verified',reviewStatus:'pending',delivery:proof};
  const archive={schemaVersion:'zelos.project-archive.v1',projectTaskId,executionStatus:'completed',deliveryStatus:'complete',reviewStatus:'pending',recognitionAccuracyVerified:false,
    sourceManifest:{schemaVersion:'zelos.project-sources.v1',revision:1,sources:[source]},run:null,entries:[entry],
    relations:{schemaVersion:'zelos.project-relations.v1',revision:0,reviewStatus:'pending',relations:[]},
    files:files.map(file=>({path:`drawings/${sourceHash}/${file.path}`,fileId:file.id,sourceId,taskId,version:file.version,sha256:file.sha256,bytes:file.bytes,role:file.path.endsWith('.json')||file.path.endsWith('.xlsx')?'result':'evidence'}))};
  return {archive,bytes,taskId,manifest:buildProjectOutput(archive),read:file=>Promise.resolve(bytes.get(file.fileId))};
}
async function temporary(t,beforeCleanup=async()=>{}){const root=await mkdtemp(join(tmpdir(),'zelos-output-'));t.after(async()=>{await beforeCleanup();assert.ok(relative(resolve(tmpdir()),resolve(root)).startsWith('zelos-output-'));await rm(root,{recursive:true,force:true,maxRetries:5});});return root;}

async function budgetFixture(t,limits={accountMiB:8}){
 const root=await temporary(t),home=join(root,'home'),project=join(root,'project');await mkdir(join(home,'state'),{recursive:true});await mkdir(project);
 await writeFile(join(home,'state','layout.json'),JSON.stringify({version:3,scope:'local'}));
 const settings=()=>writeFile(join(home,'settings.json'),JSON.stringify({storage:{cleanup:{enabled:false},budget:{limits}}}));await settings();
 const scope={ownerId:'owner',workspaceId:'workspace',taskId:'task'};
 const budget=manifest=>request=>reserveOwnedDirectoriesWrite(home,scope,{...request,targetRoot:join(project,manifest.rootDirectory),accountPaths:[home,join(project,manifest.rootDirectory)],workspacePaths:[join(project,manifest.rootDirectory)],taskPaths:[join(project,manifest.rootDirectory)]});
 const records=async()=>{const db=await openStorageLedger((await storageLocation(home)).directory);try{return db.db.prepare('SELECT * FROM operations').all();}finally{db.close();}};
 return {root,home,project,limits,settings,budget,records};
}

test('export preallocates the complete missing revision before reading sources, and replay writes no extra data',async t=>{
 const {manifest,read}=fixture(),f=await budgetFixture(t,{accountFiles:2});let reads=0;
 await assert.rejects(writeProjectOutput(f.project,manifest,async file=>{reads++;return read(file);},undefined,f.budget(manifest)),{code:'STORAGE_BUDGET_EXCEEDED'});
 assert.equal(reads,0);assert.equal((await f.records()).length,0);await assert.rejects(readFile(join(f.project,manifest.manifestPath)),{code:'ENOENT'});
 f.limits.accountFiles=100;await f.settings();
 await writeProjectOutput(f.project,manifest,read,undefined,f.budget(manifest));
 const documents=projectOutputDocuments(manifest),expected=manifest.files.reduce((n,file)=>n+file.bytes,0)+[...documents.values()].reduce((n,value)=>n+value.length,0)+documents.get('manifest.json').length;
 const rows=await f.records();assert.equal(rows.length,1);assert.equal(rows[0].actual_bytes,expected);assert.equal(rows[0].actual_files,manifest.files.length+documents.size+1);
 await writeProjectOutput(f.project,manifest,()=>{throw Error('replay uses verified published bytes');},undefined,f.budget(manifest));assert.equal((await f.records()).length,1);
});

test('interrupted output counts retained partial files, preserves the entrypoint and resumes only missing files',async t=>{
 const {archive,manifest,read}=fixture(),f=await budgetFixture(t);await writeProjectOutput(f.project,manifest,read,undefined,f.budget(manifest));
 const next=buildProjectOutput({...archive,executionStatus:'blocked',deliveryStatus:'incomplete'},2);let reads=0;
 await assert.rejects(writeProjectOutput(f.project,next,async file=>{if(++reads===2)throw Error('fixture disconnect');return read(file);},undefined,f.budget(next)),/disconnect/);
 assert.equal(JSON.parse(await readFile(join(f.project,manifest.manifestPath),'utf8')).revision,manifest.revision);
 let rows=await f.records();assert.equal(rows[1].status,'settled');assert.equal(rows[1].actual_bytes,next.files[0].bytes);assert.equal(rows[1].actual_files,1);
 await writeProjectOutput(f.project,next,read,undefined,f.budget(next));rows=await f.records();
 let bytes=0,files=0;for(const name of await readdir(join(f.project,next.rootDirectory),{recursive:true})){const info=await lstat(join(f.project,next.rootDirectory,name));if(info.isFile()){bytes+=info.size;files++;}assert.doesNotMatch(name,/\.tmp$|\.write-lock$|\.publish.lock$/);}
 assert.equal(rows.reduce((n,row)=>n+row.actual_bytes,0),bytes);assert.equal(rows.reduce((n,row)=>n+row.actual_files,0),files);
});

test('concurrent exports serialize publication and keep the newer manifest',async t=>{
 const {archive,manifest,read}=fixture(),f=await budgetFixture(t),next=buildProjectOutput({...archive,executionStatus:'blocked'},2);
 let release,started;const gate=new Promise(done=>release=done),ready=new Promise(done=>started=done);
 const newer=writeProjectOutput(f.project,next,async file=>{started();await gate;return read(file);},undefined,f.budget(next));
 await ready;const older=writeProjectOutput(f.project,manifest,read,undefined,f.budget(manifest));const rejected=assert.rejects(older,/较新的交付索引/);release();await newer;await rejected;
 assert.equal(JSON.parse(await readFile(join(f.project,next.manifestPath),'utf8')).revision,next.revision);assert.equal((await f.records()).length,1);
});

test('fixed directory, standalone documents and ZIP share byte-identical versioned output',async t=>{
  const {archive,manifest,read}=fixture(),root=await temporary(t);
  outputSchema.parse(manifest);assert.deepEqual(buildProjectOutput(archive),manifest);
  assert.equal(manifest.manifestPath,`deliverables/${archive.projectTaskId}/manifest.json`);
  assert.equal(manifest.drawings[0].result,`drawings/${archive.entries[0].sha256.slice(0,16)}/terminal-result.json`);
  assert.ok(manifest.files.some(file=>file.path.includes('/attachments/')&&file.originalPath==='input/original.pdf'));
  await writeProjectOutput(root,manifest,read);await writeProjectOutput(root,manifest,read);
  const documents=projectOutputDocuments(manifest),fixed=await readFile(join(root,manifest.manifestPath));
  assert.deepEqual(fixed,documents.get('manifest.json'));
  const chunks=[];for await(const chunk of projectOutputArchive(manifest,read))chunks.push(chunk);
  const zip=await JSZip.loadAsync(Buffer.concat(chunks));
  assert.deepEqual(await zip.file(manifest.manifestPath).async('nodebuffer'),fixed);
  for(const file of manifest.files){
    const path=`${manifest.revisionDirectory}/${file.path}`;
    assert.deepEqual(await zip.file(path).async('nodebuffer'),await readFile(join(root,path)));
    assert.match(documents.get('checksums.sha256').toString(),new RegExp(file.sha256+'  '+file.path.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));
  }
  assert.equal(JSON.parse(documents.get('summary.json')).totals.verified,1);
  assert.equal(manifest.recognitionAccuracyVerified,false);
});

test('failed export retains the previous entrypoint; replay finishes and older versions cannot replace it',async t=>{
  const {archive,manifest,read}=fixture(),root=await temporary(t);await writeProjectOutput(root,manifest,read);
  const next=buildProjectOutput({...archive,executionStatus:'blocked',deliveryStatus:'incomplete'},2);
  let count=0;await assert.rejects(writeProjectOutput(root,next,async file=>{if(++count===2)throw Error('injected disconnect');return read(file);}),/disconnect/);
  assert.equal(JSON.parse(await readFile(join(root,manifest.manifestPath),'utf8')).revision,manifest.revision);
  await writeProjectOutput(root,next,read);
  assert.equal(JSON.parse(await readFile(join(root,next.manifestPath),'utf8')).revision,next.revision);
  await assert.rejects(writeProjectOutput(root,manifest,read),/较新的交付索引/);
  const changed=next.files[0];await writeFile(join(root,next.revisionDirectory,changed.path),'tampered');
  await assert.rejects(writeProjectOutput(root,next,read),/内容发生变化/);
});

test('invalid bytes, forged paths and directory junctions never publish a manifest',async t=>{
  const {manifest,read}=fixture(),root=await temporary(t);
  await assert.rejects(writeProjectOutput(root,manifest,()=>Promise.resolve(Buffer.from('wrong'))),/SHA256/);
  await assert.rejects(readFile(join(root,manifest.manifestPath)),{code:'ENOENT'});
  await assert.rejects(writeProjectOutput(root,{...manifest,manifestPath:'outside.json'},read),/身份或路径/);
  const outside=await temporary(t),linked=await temporary(t);await symlink(outside,join(linked,'deliverables'),process.platform==='win32'?'junction':'dir');
  await assert.rejects(writeProjectOutput(linked,manifest,read),/符号链接|目录联接/);
  const controller=new AbortController();controller.abort();await assert.rejects(writeProjectOutput(outside,manifest,read,controller.signal));
});

test('partial projects retain missing originals and reuse the verified source identity',()=>{
  const {archive}=fixture(),missing={...archive.sourceManifest.sources[0],sha256:'b'.repeat(64),sourceId:'sha256:'+'b'.repeat(64),references:[{path:'other.pdf'}]};
  archive.sourceManifest.sources.push(missing);
  archive.entries.push({...missing,executionStatus:'failed',deliveryStatus:'unverified',reviewStatus:'pending',error:'verifier failed'});
  archive.executionStatus='blocked';archive.deliveryStatus='incomplete';
  const manifest=buildProjectOutput(archive),summary=JSON.parse(projectOutputDocuments(manifest).get('summary.json'));
  assert.equal(summary.totals.unverified,1);assert.equal(summary.drawings[1].output,null);assert.equal(manifest.drawings.length,1);
  assert.equal(manifest.deliveryStatus,'incomplete');
  const old=structuredClone(archive);old.entries[0].reusedFromTaskId=randomUUID();old.files.forEach(file=>file.reusedFromTaskId=old.entries[0].reusedFromTaskId);
  assert.equal(buildProjectOutput(old).drawings[0].directory,manifest.drawings[0].directory);
});

test('desktop output copies immutable child snapshots locally and checks host authorization',async t=>{
  const {LocalExecutor}=await import('../dist/executor/local.js');
  const {LocalSnapshots}=await import('../dist/executor/snapshots.js');
  let executor;
  const {archive,bytes,taskId}=fixture(),manifest=buildProjectOutput(archive),root=await temporary(t,()=>executor?.close()),state=join(root,'state'),workspace=join(root,'project');
  await mkdir(workspace);const grant={id:randomUUID(),name:'Project',root:workspace};executor=new LocalExecutor(state,[grant],async()=>false);
  const call=(tool,args={},extra={})=>({version:2,id:randomUUID(),taskId:archive.projectTaskId,runId:'fixture',workspaceId:grant.id,tool,args,deadline:null,...extra});
  const scope={taskId,subtaskInputs:[],subtaskLayout:3};
  const info=await executor.execute(call('workspace_info',{},scope));assert.equal(info.status,'completed');
  const snapshots=new LocalSnapshots(state),sources=[];
  for(const file of manifest.files){
    await snapshots.put(grant.id,info.result.cwd,file.originalPath,bytes.get(file.fileId));
    sources.push({fileId:file.fileId,workspaceId:grant.id,...scope,path:file.originalPath});
  }
  assert.match((await executor.execute(call('project_output',{manifest,sources}))).error.message,/授权/);
  const result=await executor.execute(call('project_output',{manifest,sources},{authorized:true}));
  assert.equal(result.status,'completed',JSON.stringify(result));
  assert.equal(JSON.parse(await readFile(join(workspace,manifest.manifestPath),'utf8')).revision,manifest.revision);
  assert.deepEqual(await readFile(join(workspace,manifest.revisionDirectory,manifest.drawings[0].result)),bytes.get(manifest.files.find(file=>file.path===manifest.drawings[0].result).fileId));
});


test('digitized drawings publish the same hashed archive with their page index and CAD assets',async()=>{
  const {archive,read}=fixture();
  const proof=archive.entries[0].delivery;
  proof.scope.contract='zelos.digitized-drawing.v1';
  proof.files[0].path='legacy/task/digitization-result.json';
  proof.files[1].path='legacy/task/pages/1/rebuilt.dxf';
  const output=buildProjectOutput(archive);
  assert.equal(output.drawings[0].format,'zelos.digitized-drawing.v1');
  assert.ok(output.drawings[0].result.endsWith('/digitization-result.json'));
  assert.equal(output.drawings[0].spreadsheet,undefined);
  assert.ok(output.files.some(file=>file.path.endsWith('/pages/1/rebuilt.dxf')));
  const chunks=[];for await(const chunk of projectOutputArchive(output,read))chunks.push(chunk);
  const zip=await JSZip.loadAsync(Buffer.concat(chunks));
  const saved=JSON.parse(await zip.file(output.manifestPath).async('string'));
  assert.deepEqual(saved,output);
  delete proof.scope.contract;
  assert.throws(()=>buildProjectOutput(archive),/标准结果 JSON/);
});
