import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,readdir,rm,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,relative,resolve,isAbsolute} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {LocalExecutor} from '../dist/executor/local.js';
import {runtimeRoot} from '../dist/executor/runtime-storage.mjs';
import {skillChecksum} from '../dist/skill-bundle.js';
import {DeviceExecution} from '../dist/device-execution.js';
import {WebSocket} from 'ws';

test('desktop runtime stays outside the project, remains readable and preserves isolation and legacy paths',async t=>{
  const base=await mkdtemp(join(tmpdir(),'zelos-private-runtime-')),root=join(base,'project'),state=join(base,'state');
  await mkdir(root);await writeFile(join(root,'source.txt'),'original');
  await writeFile(join(root,'AGENTS.md'),'PROJECT_CONTEXT');
  const grant={id:randomUUID(),root,name:'fixture'},taskId=randomUUID(),runId=randomUUID();
  const executor=new LocalExecutor(state,[grant],async call=>call.tool==='mcp_request');
  t.after(async()=>{await executor.close();const rel=relative(resolve(tmpdir()),resolve(base));assert.ok(!isAbsolute(rel)&&rel.startsWith('zelos-private-runtime-'));await rm(base,{recursive:true,force:true});});
  const call=(tool,args,extra={})=>({version:2,id:randomUUID(),workspaceId:grant.id,taskId,runId,deadline:null,tool,args,...extra});
  const success=async request=>{const value=await executor.execute(request);assert.equal(value.status,'completed',JSON.stringify(value.error));return value.result;};
  const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
  const input='.zelos/runtime/inputs/fixture.txt',bytes=Buffer.from('attachment');
  const imported=await success(call('import_file',{path:input,base64:bytes.toString('base64'),hash:hash(bytes)}));
  assert.equal(imported.absolutePath,join(runtimeRoot(state,root),'inputs/fixture.txt'));
  assert.equal(await readFile(imported.absolutePath,'utf8'),'attachment');
  for(const path of [input,imported.absolutePath])assert.match(JSON.stringify(await success(call('read',{path}))),/attachment/);
  assert.equal((await executor.execute(call('write',{path:imported.absolutePath,content:'bad'}))).status,'failed');
  const files=[{path:'SKILL.md',data:Buffer.from('---\nname: fixture\ndescription: fixture\n---\nRULE').toString('base64')}];
  const skill=await success(call('install_skill',{name:'fixture',files,checksum:skillChecksum(files)}));
  assert.ok(skill.filePath.startsWith(runtimeRoot(state,root)));assert.match(await readFile(skill.filePath,'utf8'),/RULE/);
  t.mock.method(executor.mcp,'request',async()=>({content:[{type:'image',mimeType:'image/png',data:Buffer.from('png-bytes').toString('base64')}]}));
  const image=await success(call('mcp_request',{connection:{transport:'stdio',command:'zelos-document-mcp',args:['pdf']},
    operation:{action:'call',tool:'pdf_read_artifact',args:{}},serverId:randomUUID(),version:1,timeoutMs:30000,name:'PDF fixture'}));
  assert.ok(image.details.images[0].path.startsWith(runtimeRoot(state,root)));
  assert.equal(await readFile(image.details.images[0].path,'utf8'),'png-bytes');
  const legacyImage='output/'+relative(runtimeRoot(state,root),image.details.images[0].path).replaceAll('\\','/');
  assert.equal(await executor.path(grant,legacyImage),image.details.images[0].path);
  const child=randomUUID(),scope={taskId:child,runId:randomUUID(),subtaskInputs:['source.txt'],subtaskLayout:3};
  const info=await success(call('workspace_info',{},scope));
  assert.equal(info.cwd,join(runtimeRoot(state,root),'tasks',child));
  assert.equal(await readFile(join(info.cwd,'input/source.txt'),'utf8'),'original');
  const resources=await success(call('workspace_resources',{},scope));assert.equal(resources.instructions[0].content,'PROJECT_CONTEXT');
  assert.equal((await executor.execute(call('write',{path:'input/source.txt',content:'bad'},scope))).status,'failed');
  assert.equal((await executor.execute(call('read',{path:imported.absolutePath},scope))).status,'failed');
  const file=await success(call('write',{path:'result.txt',content:'delivered'},scope));assert.equal(file.localFile.path,'result.txt');
  const exported=await success(call('export_file',{path:'result.txt',hash:hash('delivered')},scope));assert.equal(Buffer.from(exported.base64,'base64').toString(),'delivered');
  assert.deepEqual((await readdir(root)).sort(),['AGENTS.md','source.txt']);
  await mkdir(join(root,'.zelos/runtime/skills/old'),{recursive:true});await writeFile(join(root,'.zelos/runtime/skills/old/SKILL.md'),'OLD_SNAPSHOT');
  assert.match(JSON.stringify(await success(call('read',{path:'.zelos/runtime/skills/old/SKILL.md'}))),/OLD_SNAPSHOT/);
  await writeFile(skill.filePath,'tampered');assert.equal((await executor.execute(call('read',{path:'source.txt'}))).status,'failed');
});

test('older executors cannot silently run an external-layout child in a legacy project folder',async()=>{
  const workspaceId=randomUUID(),socket={readyState:WebSocket.OPEN,send:()=>assert.fail('old executor must receive no call')};
  const devices=new DeviceExecution({one:async()=>({parent_task_id:randomUUID(),workspace_id:workspaceId,subtask_spec:{workspace:'isolated',workspaceLayout:3,inputFiles:[]}}),query:async()=>assert.fail('no effect receipt before compatibility check')});
  devices.target=async()=>({device_id:'fixture'});devices.sockets.set('fixture',socket);devices.unboundedExecutors.add(socket);
  await assert.rejects(devices.call('owner',{id:randomUUID(),taskId:randomUUID(),runId:randomUUID(),workspaceId,tool:'workspace_info',args:{}}),error=>error.code==='EXECUTOR_UPDATE_REQUIRED');
});

test('runtime storage does not follow junctions or accept paths to another project',async t=>{
  const base=await mkdtemp(join(tmpdir(),'zelos-private-runtime-')),root=join(base,'project'),state=join(base,'state'),outside=join(base,'outside');
  await mkdir(root);await mkdir(state);await mkdir(outside);await writeFile(join(outside,'secret'),'secret');
  const grant={id:randomUUID(),root,name:'fixture'},executor=new LocalExecutor(state,[grant],async()=>false);
  t.after(async()=>{await executor.close();assert.ok(relative(tmpdir(),base).startsWith('zelos-private-runtime-'));await rm(base,{recursive:true,force:true});});
  await mkdir(runtimeRoot(state,root),{recursive:true});
  await symlink(outside,join(runtimeRoot(state,root),'linked'),process.platform==='win32'?'junction':'dir');
  await assert.rejects(executor.path(grant,'.zelos/runtime/linked/new',true),/符号链接/);
  await assert.rejects(executor.path(grant,join(runtimeRoot(state,outside),'secret')),/超出/);
  await assert.rejects(executor.path(grant,'.zelos/runtime/../../../../outside/secret'),/超出/);
  assert.deepEqual(await readdir(outside),['secret']);
});
