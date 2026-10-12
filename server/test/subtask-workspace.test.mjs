import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,mkdir,writeFile,readFile,rm,symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join,relative,resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { LocalExecutor } from '../dist/executor/local.js';
import { prepareSubtaskWorkspace } from '../dist/subtask-workspace.js';

test('isolated local commands really overlap, preserve temp environments and reject input/path mutation',async t=>{
 const base=await mkdtemp(join(tmpdir(),'zelos-subtask-scope-')),root=join(base,'workspace');await mkdir(root);
 const grant={id:randomUUID(),root,name:'test'},executor=new LocalExecutor(join(base,'state'),[grant],async()=>true);
 t.after(async()=>{await executor.close();assert.ok(relative(resolve(tmpdir()),resolve(base)).startsWith('zelos-subtask-scope-'));await rm(base,{recursive:true,force:true,maxRetries:5});});
 await writeFile(join(root,'source.txt'),'original');
 const ids=[randomUUID(),randomUUID()],call=(taskId,tool,args)=>({version:2,id:randomUUID(),taskId,runId:randomUUID(),workspaceId:grant.id,tool,args,deadline:null,authorized:true,subtaskInputs:['source.txt']});
 const rendezvous=join(base,'rendezvous');await mkdir(rendezvous);
 // Each process must see the other's started file before it can finish. Serial execution fails.
 const script=`import fs from 'node:fs'; import path from 'node:path'; const [shared,label]=process.argv.slice(2);fs.writeFileSync(path.join(shared,label),'started');const deadline=Date.now()+10000;while(fs.readdirSync(shared).length<2){if(Date.now()>deadline)throw Error('commands serialized');await new Promise(r=>setTimeout(r,50));}fs.writeFileSync('result.json',JSON.stringify({cwd:process.cwd(),temp:process.env.TEMP}));`;
 await writeFile(join(root,'worker.mjs'),script);
 const before=[process.env.TEMP,process.env.TMP,process.env.TMPDIR];
 const results=await Promise.all(ids.map((id,index)=>executor.execute({...call(id,'bash',{command:`node input/worker.mjs '${rendezvous.replaceAll('\\','/')}' ${index}`}),subtaskInputs:['source.txt','worker.mjs']})));
 for(const result of results){assert.equal(result.status,'completed',JSON.stringify(result.error));assert.equal(result.result.isError,undefined,JSON.stringify(result.result));}
 assert.deepEqual([process.env.TEMP,process.env.TMP,process.env.TMPDIR],before);
 for(const id of ids){const result=JSON.parse(await readFile(join(root,'.zelos-tasks',id,'result.json'),'utf8'));assert.equal(result.cwd,join(root,'.zelos-tasks',id));assert.equal(result.temp,join(base,'state','logs',id));
  const inputCall=(tool,args)=>({...call(id,tool,args),subtaskInputs:['source.txt','worker.mjs']});
  await executor.execute(inputCall('read',{path:'input/source.txt'}));const denied=await executor.execute(inputCall('edit',{path:'input/source.txt',oldText:'original',newText:'changed'}));assert.equal(denied.status,'failed');
  const escape=await executor.execute(inputCall('write',{path:'../../escape.txt',content:'bad'}));assert.equal(escape.status,'failed');}
 assert.equal(await readFile(join(root,'source.txt'),'utf8'),'original');
 const fixture=join(base,'mcp-fixture.mjs');await writeFile(fixture,(await readFile(new URL('./mcp-fixture.mjs',import.meta.url),'utf8')).replace("String(params.arguments.text)","params.arguments.text === '__cwd__' ? JSON.stringify({cwd:process.cwd(),pid:process.pid}) : String(params.arguments.text)"));
 const serverId=randomUUID(),mcpCall=(id,extra={})=>({...call(id,'mcp_request',{name:'scope fixture',serverId,version:1,timeoutMs:10000,connection:{transport:'stdio',command:process.execPath,args:[fixture,'--stdio'],env:{},...extra},operation:{action:'call',tool:'echo',args:{text:'__cwd__'}}}),subtaskInputs:['source.txt','worker.mjs']});
 const mcpResults=await Promise.all(ids.map(id=>executor.execute(mcpCall(id))));
 const sessions=mcpResults.map((result,index)=>{assert.equal(result.status,'completed',JSON.stringify(result.error));const session=JSON.parse(result.result.content[0].text);assert.equal(session.cwd,join(root,'.zelos-tasks',ids[index]));return session;});assert.notEqual(sessions[0].pid,sessions[1].pid,'each drawing owns its MCP process');
 assert.equal((await executor.execute(mcpCall(ids[0],{cwd:root}))).status,'failed','connector cwd must not restore the shared parent root');
 await assert.rejects(prepareSubtaskWorkspace(root,randomUUID(),['../outside.txt']),/路径/);
 await assert.rejects(prepareSubtaskWorkspace(root,randomUUID(),['.zelos-tasks']),/必须是文件/);
 if(process.platform!=='win32'){await symlink(base,join(root,'escape'));await assert.rejects(prepareSubtaskWorkspace(root,randomUUID(),['escape/x']),/符号链接/);}
});
