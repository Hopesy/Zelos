import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { userCommand } from '../dist/agent-user-command.js';
import { answerTitleRequest } from './helpers/model-title-fixture.mjs';

test('direct command syntax preserves multiline input and distinguishes !! from ordinary prose', () => {
  assert.deepEqual(userCommand('! echo 1\necho 2'), { command:'echo 1\necho 2', excludeFromContext:false });
  assert.deepEqual(userCommand(' !! echo private'), { command:'echo private', excludeFromContext:true });
  assert.equal(userCommand('Please run !echo'),undefined); assert.equal(userCommand('!!!'),undefined);
});

test('direct commands use real local/cloud execution, inline permission and native context exclusion', {timeout:180000}, async t => {
  const directory=await mkdtemp(join(tmpdir(),'zelos-user-command-')), root=join(directory,'workspace');await mkdir(root);
  const requests=[];
  const model=createServer(async(req,res)=>{let raw='';for await(const c of req)raw+=c;const body=JSON.parse(raw);if(answerTitleRequest(body,res))return;requests.push(body);
    res.writeHead(200,{'Content-Type':'text/event-stream'});res.end(`data: ${JSON.stringify({id:randomUUID(),object:'chat.completion.chunk',created:1,model:'fixture',choices:[{index:0,delta:{role:'assistant',content:'已收到后续问题。'},finish_reason:'stop'}]})}\n\ndata: [DONE]\n\n`);});
  await new Promise(done=>model.listen(0,'127.0.0.1',done));
  Object.assign(process.env,{DATA_DIR:join(directory,'data'),DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',PI_OFFLINE:'1',AGENT_MODEL:'fixture',AGENT_API_KEY:'command-model-secret',AGENT_BASE_URL:`http://127.0.0.1:${model.address().port}/v1`,...(process.env.USER_COMMAND_DOCKER?{SANDBOX_IMAGE:process.env.USER_COMMAND_DOCKER}:{})});
  const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js'),{DeviceExecution}=await import('../dist/device-execution.js');
  const app=await createApp(true), server=app.getHttpAdapter().getInstance(),db=app.get(Database),devices=app.get(DeviceExecution);let worker,cookie;
  await app.listen(0,'127.0.0.1');const origin=await app.getUrl();
  const api=async(method,path,payload,expected=200)=>{const r=await server.inject({method,url:'/api'+path,payload,headers:cookie?{cookie}:{}});assert.equal(r.statusCode,expected,r.body.slice(0,500));return r;};
  const wait=async(fn)=>{for(let n=0;n<1500;n++){const value=await fn();if(value)return value;await delay(30);}throw Error('Timed out');};
  const task=async id=>(await api('GET','/tasks/'+id)).json();
  const settled=id=>wait(async()=>{const row=await task(id);return !['queued','running'].includes(row.status)&&row;});
  try{
    const registered=await api('POST','/auth/register',{email:'command@test.example',password:'Command-test-2026',name:'Command'},201);cookie=registered.headers['set-cookie'].split(';')[0];
    const device=await devices.register(registered.json().id,{name:'Commands',platform:process.platform});
    const workspace=await devices.bind(registered.json().id,device.id,{id:randomUUID(),name:'Commands'});
    worker=spawn(process.execPath,[resolve('dist/executor/worker.js')],{stdio:['ignore','ignore','pipe','ipc'],windowsHide:true,env:{...process.env,ELECTRON_RUN_AS_NODE:'1'}});
    worker.stderr.resume();worker.send({type:'start',settings:{origin,token:device.token,stateDir:join(directory,'state'),grants:[{id:workspace.id,root,name:'Commands'}]}});await wait(()=>devices.online(device.id));
    for(const target of ['local',...(process.env.USER_COMMAND_DOCKER?['cloud']:[])]) await t.test(target,async()=>{
      const win=target==='local'&&process.platform==='win32',shell=win?'powershell':'bash',workspaceId=target==='local'?workspace.id:undefined;
      const echo=value=>win?`[Console]::Out.Write('${value}')`:`printf '%s' '${value}'`;
      const create=async(prompt,permissionMode='full')=>(await api('POST','/tasks',{prompt,workspaceId,permissionMode},201)).json();
      const follow=async(id,prompt)=>{await api('POST',`/tasks/${id}/messages`,{prompt,idempotencyKey:randomUUID()},201);return settled(id);};
      const before=requests.length;
      const command=await create('! '+echo('VISIBLE_'+target),'default');
      const pending=await wait(async()=>{const value=await task(command.id);return value.agent_state?.question&&value;});
      assert.equal(pending.agent_state.question.kind,'permission');assert.equal(requests.length,before);
      assert.ok(!pending.events.some(e=>e.type==='tool_receipt'&&e.data.status==='completed'));
      await api('POST',`/tasks/${command.id}/answer`,{questionId:pending.agent_state.question.id,answer:'总是允许'},201);
      const done=await settled(command.id);assert.equal(done.status,'completed',done.error);assert.equal(requests.length,before);
      assert.equal(done.messages.filter(m=>m.role==='assistant').length,0,'a direct command must not fabricate an LLM avatar/message');
      const end=done.events.find(e=>e.type==='tool_end');assert.equal(end.data.name,shell);assert.equal(end.data.error,false);
      const manifest=(await api('GET',end.data.result.url)).json();assert.ok(manifest.commandLog);
      assert.equal((await api('GET',manifest.commandLog.url+'/download')).body,'VISIBLE_'+target);
      const hidden=await follow(command.id,'!! '+echo('EXCLUDED_'+target));assert.equal(hidden.status,'completed',hidden.error);assert.equal(requests.length,before);
      assert.equal(hidden.events.filter(e=>e.type==='question').length,1,'always grant survives later commands');
      const native=await db.one('SELECT session_path FROM tasks WHERE id=$1',[command.id]);
      const entries=(await readFile(native.session_path,'utf8')).trim().split('\n').map(JSON.parse);
      const bash=entries.filter(e=>e.type==='message'&&e.message.role==='bashExecution');assert.equal(bash.length,2);assert.equal(bash[1].message.excludeFromContext,true);
      await follow(command.id,'解释前面的执行结果');assert.equal(requests.length,before+1);
      assert.match(JSON.stringify(requests.at(-1)),new RegExp('VISIBLE_'+target));assert.doesNotMatch(JSON.stringify(requests.at(-1)),new RegExp('EXCLUDED_'+target));
      const failed=await create('! '+echo('ERROR_'+target)+'; exit 7');const failure=await settled(failed.id);assert.equal(failure.status,'blocked');assert.match(failure.agent_state.summary,/退出码 7/);
      const stopped=await create('! '+echo('STOP_'+target)+(win?'; Start-Sleep -Seconds 30':'; sleep 30'));
      await wait(async()=> (await task(stopped.id)).events.some(e=>e.type==='tool_update'&&e.data.output?.text.includes('STOP_'+target)));
      await api('POST',`/tasks/${stopped.id}/steer`,{prompt:'不能混入运行命令',mode:'steer',idempotencyKey:randomUUID()},409);
      await api('POST',`/tasks/${stopped.id}/cancel`,{},201);const cancelled=await settled(stopped.id);assert.equal(cancelled.status,'cancelled');
      assert.ok(cancelled.events.some(e=>e.type==='tool_end'&&e.data.result));
      const receipts=cancelled.events.filter(e=>e.type==='tool_receipt').length;
      await api('POST',`/tasks/${stopped.id}/resume`,{idempotencyKey:randomUUID()},201);const resumed=await settled(stopped.id);assert.match(resumed.error,/不会自动重放/);
      assert.equal(resumed.events.filter(e=>e.type==='tool_receipt').length,receipts);
      const planned=await settled((await create('! '+echo('PLAN_DENIED'),'plan')).id);assert.equal(planned.status,'failed');assert.match(planned.error,/退出计划模式/);
      assert.ok(!planned.events.some(e=>e.type==='tool_start'));assert.equal(requests.length,before+1);
      for(const id of [command.id,failed.id,stopped.id,planned.id])await api('DELETE','/tasks/'+id);
    });
  } finally{
    if(worker&&worker.exitCode===null&&!worker.signalCode){const exit=once(worker,'exit');worker.kill();await exit;}
    await app.close();model.closeAllConnections();await new Promise(done=>model.close(done));
    const inside=relative(resolve(tmpdir()),resolve(directory));assert.ok(inside.startsWith('zelos-user-command-')&&!inside.startsWith('..')&&!isAbsolute(inside));await rm(directory,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  }
});
