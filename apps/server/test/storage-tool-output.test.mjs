import 'reflect-metadata';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,writeFile,readFile,readdir,rm,lstat} from 'node:fs/promises';
import {join,relative,resolve,isAbsolute} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {LocalExecutor} from '../dist/executor/local.js';
import {LocalDocuments} from '../dist/executor/documents.js';
import {LocalSnapshots} from '../dist/executor/snapshots.js';
import {putContent,getContent} from '../dist/executor/content-store.js';
import {saveDocumentImages} from '../dist/document-mcp-images.js';
import {reserveOwnedDirectoriesWrite} from '../dist/storage-owned-write.mjs';
import {writeImmutableStorageFile} from '../dist/storage-writes.mjs';
import {storageLocation} from '../dist/storage-governance.mjs';
import {openStorageLedger} from '../dist/storage-ledger.mjs';
import {McpService} from '../dist/mcp.js';
import {storage} from '../dist/storage.js';

const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
async function fixture(t,limits={},options={}){
 const parent=process.env.ZELOS_TEST_TEMP||tmpdir(),base=await mkdtemp(join(parent,'output-budget-'));
 const home=join(base,'home'),root=join(base,'project'),state=join(home,'state','executor');
 await mkdir(state,{recursive:true});await mkdir(root);
 await writeFile(join(home,'state','layout.json'),JSON.stringify({version:3,scope:'local'}));
 await writeFile(join(home,'settings.json'),JSON.stringify({storage:{cleanup:{enabled:false},budget:{limits}}}));
 const saved=process.env.ZELOS_STORAGE_CONTROL_DIR;delete process.env.ZELOS_STORAGE_CONTROL_DIR;
 const ownerId=randomUUID(),grant={id:randomUUID(),root,name:'output-budget'},taskId=randomUUID();
 const executor=new LocalExecutor(state,[grant],async()=>true,{...options,storage:{ownerId,home}});
 const call=(tool,args,extra={})=>({version:1,id:randomUUID(),taskId,runId:'output-budget',workspaceId:grant.id,tool,args,deadline:Date.now()+30000,...extra});
 const admit=request=>reserveOwnedDirectoriesWrite(home,{ownerId},{...request,targetRoot:state,accountPaths:[state]});
 const records=async()=>{const ledger=await openStorageLedger((await storageLocation(home)).directory);try{return ledger.db.prepare('SELECT * FROM operations').all();}finally{ledger.close();}};
 const clean=async()=>{const names=await readdir(base,{recursive:true});assert.deepEqual(names.filter(path=>/\.tmp$|\.write-lock$/.test(path)),[]);assert.ok((await records()).every(row=>row.status==='settled'));};
 t.after(async()=>{await executor.close();if(saved===undefined)delete process.env.ZELOS_STORAGE_CONTROL_DIR;else process.env.ZELOS_STORAGE_CONTROL_DIR=saved;
  const rel=relative(resolve(parent),base);assert.ok(rel&&!rel.startsWith('..')&&!isAbsolute(rel));assert.equal((await lstat(base)).isSymbolicLink(),false);await rm(base,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
 return {base,home,state,root,ownerId,grant,taskId,executor,call,admit,records,clean};
}
const completed=receipt=>assert.equal(receipt.status,'completed',JSON.stringify(receipt.error));

test('Pi write admission preserves existing bytes and snapshots before an over-budget replacement',async t=>{
 const f=await fixture(t,{workspaceMiB:1,taskMiB:1});
 await writeFile(join(f.root,'existing.txt'),'original');
 completed(await f.executor.execute(f.call('read',{path:'existing.txt'})));
 const refused=await f.executor.execute(f.call('write',{path:'existing.txt',content:'x'.repeat(1100000)}));
 assert.equal(refused.error?.code,'STORAGE_BUDGET_EXCEEDED');assert.equal(await readFile(join(f.root,'existing.txt'),'utf8'),'original');
 assert.equal((await readdir(f.state,{recursive:true})).some(path=>path.includes('artifact-snapshots')),false);
 completed(await f.executor.execute(f.call('write',{path:'existing.txt',content:'updated'})));
 assert.equal(await readFile(join(f.root,'existing.txt'),'utf8'),'updated');
 const snapshots=new LocalSnapshots(f.state,f.admit);assert.equal((await snapshots.get(f.grant.id,f.root,'existing.txt',hash('updated'))).toString(),'updated');await f.clean();
});

test('concurrent desktop tasks share workspace admission and publish only the fitting output',async t=>{
 const f=await fixture(t,{workspaceMiB:1});
 const results=await Promise.all(['a','b'].map(path=>f.executor.execute(f.call('write',{path,content:'x'.repeat(600000)},{taskId:randomUUID()}))));
 assert.equal(results.filter(value=>value.status==='completed').length,1);
 assert.equal(results.find(value=>value.status==='failed').error.code,'STORAGE_BUDGET_EXCEEDED');
 assert.equal((await readdir(f.root)).filter(name=>name==='a'||name==='b').length,1);await f.clean();
});

test('browser downloads use task budget before file publication and release rejected output reservations',async t=>{
 const f=await fixture(t,{taskMiB:1},{browser:async()=>({download:{id:randomUUID(),name:'large.bin',bytes:Buffer.alloc(1100000).toString('base64')}})});
 const receipt=await f.executor.execute(f.call('browser',{action:'downloads'}));
 assert.equal(receipt.error?.code,'STORAGE_BUDGET_EXCEEDED',JSON.stringify(receipt.error));
 assert.deepEqual(await readdir(join(f.root,'deliverables')).catch(()=>[]),[]);await f.clean();
});

test('modern and legacy input imports combine file limits and immutable retries reuse their bytes',async t=>{
 const f=await fixture(t,{taskFiles:1});const bytes=Buffer.from('input'),args={path:'.zelos/runtime/inputs/source.txt',base64:bytes.toString('base64'),hash:hash(bytes)};
 const first=await f.executor.execute(f.call('import_file',args));completed(first);
 completed(await f.executor.execute(f.call('import_file',args)));
 assert.deepEqual(await readFile(first.result.absolutePath),bytes);
 const refused=await f.executor.execute(f.call('import_file',{...args,path:'.zelos-input/legacy.txt'}));
 assert.equal(refused.error?.code,'STORAGE_BUDGET_EXCEEDED',JSON.stringify(refused.error));await f.clean();
});

test('compressed content uses actual stored bytes, deduplicates and preserves old snapshots on account pressure',async t=>{
 const f=await fixture(t,{accountMiB:1});const small=randomBytes(65536);
 const references=await Promise.all(Array.from({length:4},()=>putContent(f.state,small,f.admit)));
 for(const reference of references)assert.deepEqual(await getContent(f.state,reference),small);
 assert.equal((await f.records()).filter(row=>row.actual_bytes>0).length,1);
 const snapshots=new LocalSnapshots(f.state,f.admit);await snapshots.put(f.grant.id,f.root,'a',small);
 await assert.rejects(snapshots.put(f.grant.id,f.root,'a',randomBytes(1100000)),{code:'STORAGE_BUDGET_EXCEEDED'});
 assert.deepEqual(await snapshots.get(f.grant.id,f.root,'a',hash(small)),small);await f.clean();
});

test('real document worker inputs admit before creation and settle after success and cancellation cleanup',async t=>{
 const f=await fixture(t,{accountMiB:1});const documents=new LocalDocuments(f.state,f.admit),signal=new AbortController().signal;
 await assert.rejects(documents.execute('read_file',{},signal,{name:'too-large.txt',bytes:Buffer.alloc(1100000,65)}),{code:'STORAGE_BUDGET_EXCEEDED'});
 assert.deepEqual(await readdir(join(f.state,'document-inputs')).catch(()=>[]),[]);
 assert.match((await documents.execute('read_file',{},signal,{name:'small.txt',bytes:Buffer.from('known source')})).document.content,/known source/);
 const controller=new AbortController();
 const pending=documents.execute('read_file',{},controller.signal,{name:'cancel.txt',bytes:Buffer.alloc(600000,66)});void pending.catch(()=>{});
 for(let n=0;n<100;n++){if((await readdir(join(f.state,'document-inputs'),{recursive:true})).some(path=>path.endsWith('source.txt')))break;await delay(5);}
 assert.ok((await readdir(join(f.state,'document-inputs'),{recursive:true})).some(path=>path.endsWith('source.txt')));
 await delay(20);controller.abort();await assert.rejects(pending);
 assert.deepEqual(await readdir(join(f.state,'document-inputs')),[]);
 const rows=await f.records();assert.ok(rows.some(row=>row.outcome==='cancelled'));assert.ok(rows.every(row=>row.actual_bytes===0&&row.actual_files===0));await f.clean();
});

test('MCP image persistence validates the batch, uses quotas and reuses an identical call without duplicate files',async t=>{
 const f=await fixture(t,{taskMiB:1}),scope={ownerId:'image-owner',workspaceId:f.grant.id,taskId:f.taskId};
 const publish=(target,bytes)=>writeImmutableStorageFile(f.root,target,bytes,{admit:()=>reserveOwnedDirectoriesWrite(f.home,scope,
   {targetRoot:f.root,accountPaths:[f.root],workspacePaths:[f.root],taskPaths:[f.root],bytes:bytes.length,files:1})});
 const save=(result,id='stable')=>saveDocumentImages(result,id,path=>Promise.resolve(join(f.root,path)),{publish});
 const result={content:[{type:'image',mimeType:'image/png',data:Buffer.alloc(600000,7).toString('base64')}]};
 const saved=await save(result);assert.equal(saved.details.images.length,1);assert.deepEqual(await save(result),saved);
 assert.deepEqual(await readFile(join(f.root,saved.details.images[0].path)),Buffer.alloc(600000,7));
 await assert.rejects(save(result,'second'),{code:'STORAGE_BUDGET_EXCEEDED'});
 let calls=0;await assert.rejects(saveDocumentImages({content:[...result.content,{type:'image',mimeType:'image/jpeg',data:''}]},'invalid',async path=>path,{publish:async()=>{calls++;}}),/大小无效/);assert.equal(calls,0);
 await f.clean();
});

test('static preview snapshots honor account budget and keep previously published resources readable',async t=>{
 // The private executor owns a 1 MiB control reserve; retain the same 1 MiB payload allowance.
 const f=await fixture(t,{accountMiB:2});await writeFile(join(f.root,'index.html'),'<h1>retained</h1>');
 const first=await f.executor.execute(f.call('preview_snapshot',{entry:'index.html'}));completed(first);
 await writeFile(join(f.root,'index.html'),'<img src="large.png">');await writeFile(join(f.root,'large.png'),randomBytes(1100000));
 const refused=await f.executor.execute(f.call('preview_snapshot',{entry:'index.html'}));assert.equal(refused.error?.code,'STORAGE_BUDGET_EXCEEDED');assert.match(refused.error.message,/预算/);
 const old=await f.executor.execute(f.call('preview_resource',{path:'index.html',hash:first.result.resources[0].hash}));completed(old);
 assert.equal(Buffer.from(old.result.body,'base64').toString(),'<h1>retained</h1>');await f.clean();
});

test('server document MCP image publication uses the authenticated account and task budgets',async t=>{
 const f=await fixture(t,{taskMiB:1});
 const row={id:randomUUID(),version:1,target:'cloud',transport:'stdio',workspace_id:f.grant.id,timeout_ms:30000,
  connection:JSON.stringify({transport:'stdio',command:'zelos-document-mcp',args:['pdf'],env:{}})};
 const db={query:async sql=>({rows:sql.startsWith('SELECT id,execution_target')?[{id:f.grant.id,execution_target:'cloud'}]:[]}),
  one:async()=>({workspace_id:f.grant.id,parent_task_id:null,subtask_spec:null})};
 const service=new McpService(db,{dataDir:f.home,decrypt:value=>value},{},{mount:async()=>''},{});t.after(()=>service.onModuleDestroy());
 t.mock.method(service,'row',async()=>row);t.mock.method(service.oauth,'token',async()=>undefined);
 let size=200000;
 t.mock.method(service.runtime,'request',async()=>({content:[{type:'image',mimeType:'image/png',data:Buffer.alloc(size,4).toString('base64')}]}));
 const invoke=()=>service.invoke(f.ownerId,row,{action:'call',tool:'pdf_read_artifact',args:{}},{id:f.taskId,runId:'fixture',workspaceId:f.grant.id,callId:randomUUID()});
 const first=await invoke(),project=storage.workspace(f.home,f.ownerId,f.grant.id);
 assert.equal((await readFile(join(project,first.details.images[0].path))).length,200000);
 size=900000;await assert.rejects(invoke(),{code:'STORAGE_BUDGET_EXCEEDED'});
 const rows=(await f.records()).filter(value=>value.actual_bytes>0);
 assert.equal(rows.length,1);assert.deepEqual(JSON.parse(rows[0].scope),{ownerId:f.ownerId,workspaceId:f.grant.id,taskId:f.taskId});await f.clean();
});
