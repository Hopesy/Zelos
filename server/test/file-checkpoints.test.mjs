import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,rmdir,readdir,symlink,unlink} from 'node:fs/promises';import {join,resolve,relative,isAbsolute} from 'node:path';import {tmpdir} from 'node:os';import {randomUUID} from 'node:crypto';
import {FileCheckpoints} from '../dist/file-checkpoints.js';

async function fixture(fn){const directory=await mkdtemp(join(tmpdir(),'zelos-file-checkpoints-')),root=join(directory,'work'),storage=join(directory,'history');await mkdir(root);try{await fn({directory,root,storage,history:new FileCheckpoints(root,storage)});}finally{const inside=relative(resolve(tmpdir()),resolve(directory));assert.ok(inside.startsWith('zelos-file-checkpoints-')&&!inside.startsWith('..')&&!isAbsolute(inside));await rm(directory,{recursive:true,force:true,maxRetries:4,retryDelay:100});}}
test('file checkpoints restore actual bytes, creates and deletes, survive restart, and provide a reversible undo snapshot',()=>fixture(async({root,storage,history})=>{
 await mkdir(join(root,'empty'));await mkdir(join(root,'nested','deeper'),{recursive:true});await writeFile(join(root,'nested','deeper','a.txt'),'original');await writeFile(join(root,'image.bin'),Buffer.from([0,1,2,255]));
 const captured=await history.capture('原版本');await writeFile(join(root,'nested','deeper','a.txt'),'updated');await unlink(join(root,'image.bin'));await writeFile(join(root,'new.txt'),'new file');
 const restarted=new FileCheckpoints(root,storage),preview=await restarted.preview(captured.id);assert.deepEqual(preview.changes.map(c=>[c.path,c.kind]),[['image.bin','added'],['nested/deeper/a.txt','modified'],['new.txt','removed']]);
 const operation=randomUUID(),restored=await restarted.restore(captured.id,preview.version,operation);assert.equal(restored.restored,3);assert.equal(await readFile(join(root,'nested','deeper','a.txt'),'utf8'),'original');assert.deepEqual(await readFile(join(root,'image.bin')),Buffer.from([0,1,2,255]));await assert.rejects(readFile(join(root,'new.txt')),/ENOENT/);
 assert.deepEqual(await restarted.restore(captured.id,preview.version,operation),restored,'duplicate operation never executes again');
 const undo=await restarted.preview(restored.undo.id);await restarted.restore(restored.undo.id,undo.version,randomUUID());assert.equal(await readFile(join(root,'new.txt'),'utf8'),'new file');assert.equal(await readFile(join(root,'nested','deeper','a.txt'),'utf8'),'updated');await assert.rejects(readFile(join(root,'image.bin')),/ENOENT/);
 assert.equal((await restarted.list()).length,3);
}));
test('restore requires the previewed version and never overwrites subsequent user edits',()=>fixture(async({root,history})=>{
 await writeFile(join(root,'a'),'before');const saved=await history.capture('before');await writeFile(join(root,'a'),'agent');const preview=await history.preview(saved.id);await writeFile(join(root,'a'),'manual edit');
 await assert.rejects(history.restore(saved.id,preview.version,randomUUID()),/文件已变化/);assert.equal(await readFile(join(root,'a'),'utf8'),'manual edit');assert.equal((await history.list()).length,1);
}));
test('Git, dependencies, read-only inputs and symlink targets are not captured or overwritten',()=>fixture(async({directory,root,history})=>{
 for(const path of ['.git','node_modules','input']){await mkdir(join(root,path));await writeFile(join(root,path,'keep'),'before');}
 const outside=join(directory,'outside');await mkdir(outside);await writeFile(join(outside,'keep'),'outside');await symlink(outside,join(root,'linked'),'junction');await writeFile(join(root,'a'),'before');
 const saved=await history.capture('before');assert.equal(saved.files,1);assert.equal(saved.skipped,1);await writeFile(join(root,'a'),'after');for(const path of ['.git','node_modules','input'])await writeFile(join(root,path,'keep'),'after');
 const preview=await history.preview(saved.id);await history.restore(saved.id,preview.version,randomUUID());for(const path of ['.git','node_modules','input'])assert.equal(await readFile(join(root,path,'keep'),'utf8'),'after');assert.equal(await readFile(join(outside,'keep'),'utf8'),'outside');
}));
test('corrupt stored content fails before workspace mutation and retains an undo checkpoint',()=>fixture(async({root,storage,history})=>{
 await writeFile(join(root,'a'),'before');const saved=await history.capture('before');await writeFile(join(root,'a'),'after');const preview=await history.preview(saved.id),manifest=JSON.parse(await readFile(join(storage,'manifests',saved.id+'.json'),'utf8')),hash=manifest.files[0].hash;
 await writeFile(join(storage,'blobs',hash.slice(0,2),hash),'corrupted');const operation=randomUUID();await assert.rejects(history.restore(saved.id,preview.version,operation),/损坏/);assert.equal(await readFile(join(root,'a'),'utf8'),'after');assert.equal((await history.list()).length,2);await assert.rejects(history.restore(saved.id,preview.version,operation),/上次恢复未完成/);
}));
test('file/directory replacements and empty directories round-trip without recursive deletion',()=>fixture(async({root,history})=>{
 await writeFile(join(root,'switch'),'file');await mkdir(join(root,'empty'));const saved=await history.capture('file');await unlink(join(root,'switch'));await mkdir(join(root,'switch'));await writeFile(join(root,'switch','child'),'child');await rmdir(join(root,'empty'));const preview=await history.preview(saved.id);
 const result=await history.restore(saved.id,preview.version,randomUUID());assert.equal(await readFile(join(root,'switch'),'utf8'),'file');assert.deepEqual(await readdir(join(root,'empty')),[]);
 const undo=await history.preview(result.undo.id);await history.restore(result.undo.id,undo.version,randomUUID());assert.equal(await readFile(join(root,'switch','child'),'utf8'),'child');
}));
