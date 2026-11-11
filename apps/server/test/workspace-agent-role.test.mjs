import test from 'node:test';
import storage from '../storage-layout.cjs';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,mkdir,writeFile,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,relative,resolve,isAbsolute} from 'node:path';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {answerTitleRequest} from './helpers/model-title-fixture.mjs';

test('real Pi delegation freezes a selected role, preloads its skill and limits the worker tools',{timeout:60000},async t=>{
  const base=await mkdtemp(join(tmpdir(),'zelos-agent-role-')),requests=[];let root;
  const definition=body=>`---\nname: reviewer\ndescription: Review fixture\ntools: Read\nskills: [role-helper]\npermissionMode: plan\nmodel: inherit\n---\n${body}`;
  const model=createServer(async(req,res)=>{
    let raw='';for await(const chunk of req)raw+=chunk;const body=JSON.parse(raw);
    if(answerTitleRequest(body,res))return;
    requests.push(body);
    const user=JSON.stringify(body.messages.find(m=>m.role==='user')?.content),tools=body.messages.filter(m=>m.role==='tool');
    const respond=(name,args,text)=>{const delta=name?{role:'assistant',tool_calls:[{index:0,id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}}]}:{role:'assistant',content:text};res.writeHead(200,{'Content-Type':'text/event-stream'});res.end(`data: ${JSON.stringify({id:randomUUID(),object:'chat.completion.chunk',created:1,model:'fixture',choices:[{index:0,delta,finish_reason:name?'tool_calls':'stop'}],usage:{prompt_tokens:80,completion_tokens:10,total_tokens:90}})}\n\ndata: [DONE]\n\n`);};
    if(user.includes('ROLE_PARENT')){
      if(!tools.length){
        assert.doesNotMatch(JSON.stringify(body.messages),/ROLE_BODY_ONE/);
        await writeFile(join(root,'.zelos/agents/reviewer.md'),definition('ROLE_BODY_TWO'));
        return respond('delegate_tasks',{mode:'parallel',tasks:[{title:'Review',prompt:'ROLE_CHILD',agent:'reviewer',workspace:'isolated',inputFiles:['source.txt']}]});
      }
      if(tools.length===1)return respond('finish_task',{outcome:'completed',summary:'Worker verified',checks:[{label:'worker',passed:true,evidence:'Completed isolated read'}]});
      return respond(null,null,'Verified');
    }
    assert.match(user,/ROLE_CHILD/);
    assert.match(JSON.stringify(body.messages),/ROLE_BODY_ONE/);
    assert.doesNotMatch(JSON.stringify(body.messages),/ROLE_BODY_TWO/);
    assert.match(JSON.stringify(body.messages),/COMMON_PROJECT_RULE/);
    assert.match(JSON.stringify(body.messages),/ROLE_HELPER_BODY/);
    assert.ok(body.tools.some(tool=>tool.function.name==='read'));
    assert.ok(!body.tools.some(tool=>['write','bash','powershell','spawn_agents'].includes(tool.function.name)));
    if(!tools.length)return respond('read',{path:'input/source.txt'});
    assert.match(JSON.stringify(tools[0]),/SOURCE_FIXTURE/);
    return respond(null,null,'Source verified');
  });
  await new Promise(done=>model.listen(0,'127.0.0.1',done));
  Object.assign(process.env,{DATA_DIR:join(base,'data'),DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',PI_OFFLINE:'1',AGENT_MODEL:'fixture',AGENT_API_KEY:'role-fixture',AGENT_BASE_URL:`http://127.0.0.1:${model.address().port}/v1`});
  const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js');
  const app=await createApp(true),server=app.getHttpAdapter().getInstance(),db=app.get(Database);let cookie;
  t.after(async()=>{await app.close();model.closeAllConnections();await new Promise(done=>model.close(done));const rel=relative(resolve(tmpdir()),resolve(base));assert.ok(rel.startsWith('zelos-agent-role-')&&!isAbsolute(rel));await rm(base,{recursive:true,force:true,maxRetries:5});});
  const api=async(method,path,payload)=>{const r=await server.inject({method,url:'/api'+path,payload,headers:cookie?{cookie}:{}});assert.ok(r.statusCode<400,r.body);return r;};
  const account=await api('POST','/auth/register',{email:'role@test.example',password:randomUUID(),name:'Role'});cookie=account.headers['set-cookie'].split(';')[0];
  const workspace=(await api('POST','/workspaces',{name:'Role workspace'})).json();
  root=storage.workspace(process.env.DATA_DIR,account.json().id,workspace.id);
  await mkdir(join(root,'.zelos/agents'),{recursive:true});await mkdir(join(root,'.zelos/skills/role-helper'),{recursive:true});
  await writeFile(join(root,'AGENTS.md'),'COMMON_PROJECT_RULE');await writeFile(join(root,'source.txt'),'SOURCE_FIXTURE');
  await writeFile(join(root,'.zelos/agents/reviewer.md'),definition('ROLE_BODY_ONE'));
  await writeFile(join(root,'.zelos/skills/role-helper/SKILL.md'),'---\nname: role-helper\ndescription: Fixture skill\n---\nROLE_HELPER_BODY');
  const parent=(await api('POST','/tasks',{prompt:'ROLE_PARENT',workspaceId:workspace.id,permissionMode:'full'})).json();
  let final;
  for(let n=0;n<1500;n++){final=await db.one('SELECT * FROM tasks WHERE id=$1',[parent.id]);if(!['queued','running'].includes(final.status))break;await delay(20);}
  assert.equal(final.status,'completed',final.error||final.agent_state?.summary);
  const children=await db.rows('SELECT * FROM tasks WHERE parent_task_id=$1',[parent.id]);assert.equal(children.length,1);
  const child=children[0];assert.equal(child.status,'completed');assert.equal(child.permission_mode,'plan');assert.equal(child.model,'fixture');
  assert.match(child.subtask_spec.agentDefinition.prompt,/ROLE_BODY_ONE/);assert.equal(child.subtask_spec.workspaceLayout,3);
  assert.equal(await readFile(join(root,'.zelos/runtime/tasks',child.id,'input/source.txt'),'utf8'),'SOURCE_FIXTURE');
  assert.ok(requests.length>=4);
});
