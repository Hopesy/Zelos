import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {join,relative,resolve,isAbsolute} from 'node:path';
import {tmpdir} from 'node:os';
import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import './helpers/no-container-bootstrap.mjs';
import {installLocalProcessWorkspace} from './helpers/local-process-workspace.mjs';
import {answerTitleRequest} from './helpers/model-title-fixture.mjs';
import {taskWorkspaceRoot} from '../dist/workspace-catalog.js';
import {WorkspacesService} from '../dist/workspaces.js';

test('production workspace exposes its mounted shell directory',()=>{
  assert.equal(WorkspacesService.prototype.shellWorkingDirectory({id:'task'}),'/work');
});

test('Pi discovers local fixture Bash and produces a published result from a file larger than read pagination', {timeout:120000},async()=>{
  const root=await mkdtemp(join(tmpdir(),'zelos-local-process-')),requests=[],executions=[];
  let app,db,owner,taskId,cwd,restore,command;
  const remote=createServer(async(req,res)=>{
    let body='';for await(const chunk of req)body+=chunk;
    const request=JSON.parse(body);if(answerTitleRequest(request,res))return;requests.push(request);
    if(requests.length===1){
      const task=await db.one("SELECT * FROM tasks WHERE owner_id=$1 AND status='running'",[owner.id]);
      cwd=taskWorkspaceRoot(root,task);await mkdir(cwd,{recursive:true});
      const input=JSON.stringify(Array.from({length:3000},(_,value)=>({value})),null,2);
      assert.ok(Buffer.byteLength(input)>50*1024);await mkdir(join(cwd,'work'));await writeFile(join(cwd,'work','large.json'),input);
      // Keep shell, JavaScript literals and concatenated paths intact. The old
      // /work replacement duplicated the root inside this script.
      command=`node - "${cwd.replaceAll('\\','/')}" <<'ZELOS_SCRIPT'
const fs = require('node:fs');
const assert = require('node:assert/strict');
const rows = JSON.parse(fs.readFileSync(process.argv[2] + "/work/large.json", 'utf8'));
assert.equal(fs.readFileSync('./work/large.json', 'utf8'), fs.readFileSync(process.argv[2] + '/work/large.json', 'utf8'));
const result = {count: rows.length, sum: rows.reduce((n, r) => n + r.value, 0)};
fs.writeFileSync('result.json', JSON.stringify(result));
console.log(JSON.stringify(result));
ZELOS_SCRIPT
cd "${cwd.replaceAll('\\','/')}/work" && node -e "console.log(require('./large.json').length)"`;
    }
    const calls=[
      ['bash',{command}],
      ['read',{path:'result.json'}],['publish_file',{path:'result.json'}],
      ['finish_task',{outcome:'completed',summary:'本机命令与成果已验证',checks:[{label:'结果',passed:true,evidence:'3000 rows, sum 4498500'}]}],
    ],call=calls[requests.length-1];
    const delta=call?{role:'assistant',tool_calls:[{index:0,id:randomUUID(),type:'function',function:{name:call[0],arguments:JSON.stringify(call[1])}}]}:{role:'assistant',content:'完成'};
    res.writeHead(200,{'Content-Type':'text/event-stream'});res.end(`data: ${JSON.stringify({id:randomUUID(),object:'chat.completion.chunk',created:1,model:'fixture',choices:[{index:0,delta,finish_reason:call?'tool_calls':'stop'}]})}\n\ndata: [DONE]\n\n`);
  });
  await new Promise(done=>remote.listen(0,'127.0.0.1',done));
  Object.assign(process.env,{DATA_DIR:root,DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',PI_OFFLINE:'1',AGENT_PROVIDER:'openai-completions',AGENT_MODEL:'fixture',AGENT_API_KEY:'local-fixture-only',AGENT_BASE_URL:`http://127.0.0.1:${remote.address().port}/v1`});
  const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js');
  let cookie='';
  try{
    app=await createApp(true);db=app.get(Database);restore=installLocalProcessWorkspace(app,{dataDir:root,onExecution:e=>executions.push(e)});
    const http=app.getHttpAdapter().getInstance();
    const api=async(method,url,payload)=>{const r=await http.inject({method,url:'/api'+url,payload,headers:{cookie}});assert.ok(r.statusCode<400,r.body);return r;};
    const registered=await api('POST','/auth/register',{email:'local-process@test.example',name:'Owner',password:randomUUID()});owner=registered.json();cookie=registered.cookies.map(c=>`${c.name}=${c.value}`).join('; ');
    taskId=(await api('POST','/tasks',{prompt:'通过Bash处理large.json、读取并发布result.json',permissionMode:'full'})).json().id;
    const deadline=Date.now()+90000;let task;
    while(Date.now()<deadline){task=await db.one('SELECT * FROM tasks WHERE id=$1',[taskId]);if(!['queued','running'].includes(task.status))break;await delay(100);}
    const events=await db.rows('SELECT type,data FROM events WHERE task_id=$1 ORDER BY id',[taskId]);
    assert.equal(task.status,'completed',JSON.stringify(events.filter(e=>e.type==='tool_end')));
    assert.equal(executions.length,1);
    assert.equal(executions[0].command,command,'the execution transport preserves every command byte');
    assert.equal(executions[0].cwd,cwd);
    const bash=requests[0].tools.find(t=>t.function.name==='bash');assert.ok(bash);
    assert.ok(bash.function.description.includes(JSON.stringify(cwd.replaceAll('\\','/'))),'Pi receives the actual execution root');
    const system=requests[0].messages.filter(m=>['system','developer'].includes(m.role)).map(m=>typeof m.content==='string'?m.content:JSON.stringify(m.content)).join('\n');
    assert.ok(system.includes(`云端 bash 的持久工作目录是 ${JSON.stringify(cwd.replaceAll('\\','/'))}`),'system guidance agrees with the actual execution root');
    for(const name of ['run_code','install_dependencies','start_preview'])assert.ok(!requests[0].tools.some(t=>t.function.name===name));
    assert.deepEqual(JSON.parse(await readFile(join(cwd,'result.json'),'utf8')),{count:3000,sum:4498500});
    assert.ok(events.some(e=>e.type==='tool_end'&&e.data.name==='bash'&&!e.data.error));
    assert.ok(events.some(e=>e.type==='tool_receipt'&&e.data.status==='completed'));
    assert.ok(JSON.stringify(requests[1].messages).includes('4498500'),'the actual Bash result reaches the next Pi request');
    const files=await db.rows("SELECT * FROM files WHERE task_id=$1 AND name='result.json'",[taskId]);assert.ok(files.length);
    const download=await http.inject({method:'GET',url:`/api/files/${files.at(-1).id}/download`,headers:{cookie}});
    assert.equal(download.statusCode,200);assert.deepEqual(JSON.parse(download.body),{count:3000,sum:4498500});
  }finally{
    await app?.close();restore?.();
    if(app)assert.equal(app.get(WorkspacesService).shellWorkingDirectory,WorkspacesService.prototype.shellWorkingDirectory);
    remote.closeAllConnections();await new Promise(done=>remote.close(done));
    const inside=relative(resolve(tmpdir()),resolve(root));assert.ok(inside.startsWith('zelos-local-process-')&&!inside.includes('..')&&!isAbsolute(inside));await rm(root,{recursive:true,force:true,maxRetries:4});
  }
});
