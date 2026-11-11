import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,mkdir,readdir,rename,writeFile,readFile,rm,access} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {randomUUID,randomBytes} from 'node:crypto';
import {CodemodeOutputs} from '../dist/codemode-outputs.js';import {desktopCodemode} from '../dist/agent-codemode.js';
import {storage} from '../dist/storage.js';
test('successful script output survives attachment failure and restart without replaying side effects',{timeout:20000},async()=>{
 const directory=await mkdtemp(join(tmpdir(),'zelos-output-recovery-')),path=join(tmpdir(),'pi-codemode-'+randomBytes(8).toString('hex')+'.txt'),secret='key-crosses-page-boundary',output='x'.repeat(8*1024*1024-5)+secret+'中文'.repeat(800000)+'done';
 await writeFile(path,output);const task={owner_id:randomUUID(),id:randomUUID()},config={dataDir:directory,encrypt:value=>Buffer.from(value).toString('base64'),decrypt:value=>Buffer.from(value,'base64').toString()},saved=new Map();let writes=0,effects=0,fail=true;
 const files={put:async(_owner,name,bytes)=>{writes++;if(fail&&writes===2)throw Error('disk temporarily unavailable');const value={id:randomUUID(),name,text:bytes.toString('utf8')};saved.set(name,value);return value;}};
 let service=new CodemodeOutputs(config,files);const tool=desktopCodemode({name:'codemode',execute:async()=>{effects++;return {content:[{type:'text',text:`[Full output: ${path} (read with offset/limit)]`}],details:{fullOutputPath:path}};}},async()=>{throw Error('legacy save must not run');},(id,path)=>service.capture(task,'run',id,path,[secret]));
 try{
  await assert.rejects(tool.execute('script',{code:'text(1)'},new AbortController().signal,()=>{},{}),/完整输出保存失败/);assert.equal(effects,1);let list=await service.list(task);assert.equal(list.length,1);assert.equal(list[0].files.length,1);assert.equal(list[0].source,undefined);assert.equal(list[0].secrets,undefined);await assert.rejects(access(path));
  const manifest=await readFile(join(directory,'runtime',task.owner_id,task.id,'codemode-output',list[0].id+'.json'),'utf8');assert.equal(manifest.includes(secret),false);
  await assert.rejects(service.recover({...task,owner_id:randomUUID()},list[0].id),/不存在/);
  fail=false;service=new CodemodeOutputs(config,files);const first=saved.values().next().value.id;const [a,b]=await Promise.all([service.recover(task,list[0].id),service.recover(task,list[0].id)]);assert.equal(a,b);assert.match(a,new RegExp(first));assert.equal(writes,3);assert.equal(effects,1);assert.equal((await service.list(task)).length,0);assert.equal([...saved.values()].map(v=>v.text).join(''),output.replace(secret,'[REDACTED]'));assert.equal(await service.recover(task,list[0].id),a);assert.equal(writes,3);
 }finally{await rm(path,{force:true});await rm(directory,{recursive:true,force:true});}
});

test('codemode quota rejection retains a recoverable source and verifies its identity before retry',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'co-')),path=join(tmpdir(),'pi-codemode-'+randomBytes(8).toString('hex')+'.txt'),original=path+'.original';
 await mkdir(join(directory,'state'));await writeFile(join(directory,'state','layout.json'),JSON.stringify({version:3,scope:'local'}));
 const limits=bytes=>JSON.stringify({storage:{budget:{limits:{taskMiB:bytes}}}});await writeFile(join(directory,'settings.json'),limits(1));const output='z'.repeat(2*1048576);await writeFile(path,output);
 const task={owner_id:randomUUID(),id:randomUUID()},config={dataDir:directory,encrypt:value=>Buffer.from(value).toString('base64'),decrypt:value=>Buffer.from(value,'base64').toString()};let saves=0;
 const service=new CodemodeOutputs(config,{put:async(_owner,name,bytes)=>{assert.equal(bytes.toString(),output);saves++;return {id:randomUUID(),name};}});
 try{
  await assert.rejects(service.capture(task,'run','call',path,[]),{code:'EXECUTION_UNCERTAIN'});const [pending]=await service.list(task);assert.ok(pending);assert.equal(saves,0);assert.equal(await readFile(path,'utf8'),output);
  assert.ok(!(await readdir(join(storage.session(directory,task),'codemode-output'))).some(name=>name.endsWith('.txt')));
  await writeFile(join(directory,'settings.json'),limits(4));await rename(path,original);await writeFile(path,'x'.repeat(output.length));await assert.rejects(service.recover(task,pending.id),{code:'EXECUTION_UNCERTAIN'});assert.equal(saves,0);assert.equal((await readFile(path,'utf8'))[0],'x');
  await rm(path);await rename(original,path);await service.recover(task,pending.id);assert.equal(saves,1);await assert.rejects(access(path),{code:'ENOENT'});assert.equal((await service.list(task)).length,0);
 }finally{await rm(path,{force:true});await rm(original,{force:true});await rm(directory,{recursive:true,force:true});}
});
