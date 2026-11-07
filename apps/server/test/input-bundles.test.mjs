import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,mkdir,rm,readdir,symlink,stat} from 'node:fs/promises';
import {join,resolve,relative,isAbsolute} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID,createHash} from 'node:crypto';
import JSZip from 'jszip';
import {watch} from 'node:fs';
import {inspectInputBundle,expandInputBundle} from '../dist/input-bundle-archive.mjs';
import {inputBundleManifest,bundleLimits} from '../dist/input-bundle-contract.js';
import {inspectInputBundles,taskInputBundles} from '../dist/input-bundles.js';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
async function fixture(t){
  const root=await mkdtemp(join(tmpdir(),'zelos-input-bundles-'));
  t.after(async()=>{const rel=relative(resolve(tmpdir()),resolve(root));assert.ok(rel.startsWith('zelos-input-bundles-')&&!isAbsolute(rel)&&!rel.includes('..'));await rm(root,{recursive:true,force:true});});
  return root;
}
async function archive(root,contents={'page-001/native.txt':'original text'},modify=()=>{}){
  const zip=new JSZip(),manifest={schemaVersion:'zelos.input-bundle.v1',files:Object.entries(contents).map(([path,bytes])=>({path,sha256:sha(bytes),bytes:Buffer.byteLength(bytes)}))};
  for(const [path,bytes] of Object.entries(contents))zip.file(path,bytes,{createFolders:false});
  modify(zip,manifest);
  const manifestBytes=Buffer.from(JSON.stringify(manifest));zip.file('bundle-manifest.json',manifestBytes,{createFolders:false});
  const bytes=await zip.generateAsync({type:'nodebuffer',platform:'UNIX'}),path=join(root,randomUUID()+'.zip');await writeFile(path,bytes);
  return {path,manifest,reference:{fileId:randomUUID(),sha256:sha(bytes),manifestSha256:sha(manifestBytes)}};
}

test('more than 100 evidence files retain their paths, hashes and stable recovery directory',async t=>{
  const root=await fixture(t),contents=Object.fromEntries(Array.from({length:140},(_,n)=>[`pages/${n+1}/text.txt`,`Evidence page ${n+1}`]));
  const bundle=await archive(root,contents),signal=new AbortController().signal;
  const inspected=await inspectInputBundle(bundle.path,bundle.reference,signal);assert.equal(inspected.manifest.files.length,140);
  const result=await expandInputBundle(bundle.path,bundle.reference,root,signal);assert.equal(result.files,140);
  assert.equal(await readFile(join(root,result.path,'pages/140/text.txt'),'utf8'),'Evidence page 140');
  const before=(await stat(join(root,result.path,'pages/140/text.txt'))).mtimeMs;
  assert.deepEqual(await expandInputBundle(bundle.path,bundle.reference,root,signal),result);
  assert.equal((await stat(join(root,result.path,'pages/140/text.txt'))).mtimeMs,before,'recovery verifies and reuses evidence');
  await writeFile(join(root,result.path,'pages/140/text.txt'),'modified evidence');
  await assert.rejects(expandInputBundle(bundle.path,bundle.reference,root,signal),/已变化/);
  assert.equal(await readFile(join(root,result.path,'pages/140/text.txt'),'utf8'),'modified evidence','changed input remains available for diagnosis');
});

test('corrupt payload is rejected before publication and partial files are removed',async t=>{
  const root=await fixture(t),bundle=await archive(root,undefined,(zip)=>zip.file('page-001/native.txt','wrong bytes!!',{createFolders:false}));
  // Match the declared size to isolate content integrity from central-directory checks.
  await assert.rejects(expandInputBundle(bundle.path,bundle.reference,root,new AbortController().signal),/校验|清单/);
  assert.deepEqual(await readdir(join(root,'input/bundles')).catch(()=>[]),[]);
});

test('interrupted extraction stage is reclaimed and an aborted request leaves no new directory',async t=>{
  const root=await fixture(t),bundle=await archive(root),stage=join(root,'input/bundles',`.${bundle.reference.fileId}.partial`);
  await mkdir(stage,{recursive:true});await writeFile(join(stage,'unfinished'),'partial');
  const result=await expandInputBundle(bundle.path,bundle.reference,root,new AbortController().signal);
  assert.deepEqual(await readdir(join(root,'input/bundles')),[bundle.reference.fileId]);
  assert.equal(await readFile(join(root,result.path,'page-001/native.txt'),'utf8'),'original text');
  const controller=new AbortController();controller.abort();await assert.rejects(expandInputBundle(bundle.path,bundle.reference,root,controller.signal),{name:'AbortError'});
});

test('declared archive and manifest digests are independently enforced',async t=>{
  const root=await fixture(t),bundle=await archive(root);
  await assert.rejects(inspectInputBundle(bundle.path,{...bundle.reference,sha256:'a'.repeat(64)}),/SHA256/);
  await assert.rejects(inspectInputBundle(bundle.path,{...bundle.reference,manifestSha256:'a'.repeat(64)}),/清单 SHA256/);
});

test('cancellation after staging starts removes the unpublished evidence directory',async t=>{
  const root=await fixture(t),bundle=await archive(root,{'view.bin':Buffer.alloc(2*1024*1024,7)}),controller=new AbortController();
  const checked=await inspectInputBundle(bundle.path,bundle.reference);await mkdir(join(root,'input/bundles'),{recursive:true});
  const watcher=watch(join(root,'input/bundles'),(event,name)=>{if(String(name).endsWith('.partial'))controller.abort();});
  try{await assert.rejects(expandInputBundle(bundle.path,bundle.reference,root,controller.signal,checked),{name:'AbortError'});}
  finally{watcher.close();}
  assert.deepEqual(await readdir(join(root,'input/bundles')),[]);
});

test('manifest paths remain portable and bounded, including directory/file and Unicode aliases',()=>{
  const record=path=>({path,sha256:'a'.repeat(64),bytes:1});
  for(const paths of [['../outside'],['/absolute'],['C:/escape'],['a\\b'],['NUL.txt'],['a.'],['a','a/b'],['A/x','a/y'],['é/a','e\u0301/b'],['bundle-manifest.json/x'],['BUNDLE-MANIFEST.JSON'],['a\u007fb']])
    assert.equal(inputBundleManifest.safeParse({schemaVersion:'zelos.input-bundle.v1',files:paths.map(record)}).success,false,JSON.stringify(paths));
  assert.equal(inputBundleManifest.safeParse({schemaVersion:'zelos.input-bundle.v1',files:[{...record('a'),bytes:bundleLimits.file+1}]}).success,false);
  assert.equal(inputBundleManifest.safeParse({schemaVersion:'zelos.input-bundle.v1',files:Array.from({length:5},(_,n)=>({...record('a'+n),bytes:bundleLimits.file}))}).success,false);
});

test('unlisted payload, missing files, traversal, symlink and case aliases fail admission',async t=>{
  const root=await fixture(t);
  for(const edit of [zip=>zip.file('extra.txt','extra',{createFolders:false}),zip=>zip.remove('page-001/native.txt'),
    zip=>zip.file('../escape','escape',{createFolders:false}),zip=>zip.file('link','outside',{unixPermissions:0o120777,createFolders:false}),
    zip=>zip.file('PAGE-001/NATIVE.TXT','original text',{createFolders:false})]){
    const bundle=await archive(root,undefined,edit);await assert.rejects(inspectInputBundle(bundle.path,bundle.reference));
  }
});

test('expanded input rejects added files and workspace symlinks',async t=>{
  const root=await fixture(t),bundle=await archive(root),signal=new AbortController().signal;
  const result=await expandInputBundle(bundle.path,bundle.reference,root,signal);
  await writeFile(join(root,result.path,'extra'),'unexpected');await assert.rejects(expandInputBundle(bundle.path,bundle.reference,root,signal),/已变化/);
  const other=await fixture(t),linked=await fixture(t);await mkdir(join(linked,'input'));
  try{await symlink(other,join(linked,'input/bundles'),'junction');}catch(error){if(error.code==='EPERM')return t.skip('symlink creation requires OS support');throw error;}
  await assert.rejects(expandInputBundle(bundle.path,bundle.reference,linked,signal),/符号链接/);
  assert.deepEqual(await readdir(other),[]);
});

test('host resolves declarations only from owned coordination and explicitly attached bundle IDs',async()=>{
  const [id,second,parent,owner,child]=Array.from({length:5},()=>randomUUID()),reference={fileId:id,sha256:'a'.repeat(64),manifestSha256:'b'.repeat(64)},seen=[];
  const db={query:async(sql,params)=>{seen.push(params);return {rows:[{request:{inputBundles:[reference,{...reference,fileId:second}]}}]};}};
  assert.deepEqual(await taskInputBundles(db,{id:child,parent_task_id:parent,coordination_id:parent,owner_id:owner,file_ids:[id,second],subtask_spec:{inputFileIds:[id]}}),[reference]);
  assert.deepEqual(seen,[[parent,owner]]);
  assert.deepEqual(await taskInputBundles(db,{id:child,parent_task_id:parent,owner_id:owner,file_ids:[id],subtask_spec:{}}),[]);
  const files={get:async()=>{throw Error('unexpected lookup');}};
  await assert.rejects(inspectInputBundles(files,owner,[reference],[]),/fileIds/);
});
