import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { taskScenes, resolveScene, sceneExecutionContext, matchingSceneSkills } from '../dist/task-scenes.js';
import { taskWorkspaceRoot } from '../dist/workspace-catalog.js';

test('scene catalog has complete usable templates and only matches explicit skill identities',()=>{
  assert.equal(taskScenes.length,26);assert.equal(taskScenes.reduce((total,scene)=>total+scene.templates.length,0),100);
  assert.equal(new Set(taskScenes.map(scene=>scene.id)).size,taskScenes.length);
  for(const scene of taskScenes) {
    assert.ok(scene.templates.length>=3);
    assert.equal(new Set(scene.templates.map(item=>item.id)).size,scene.templates.length);
    for(const item of scene.templates)assert.ok(item.prompt.length>80 && item.prompt.length<=32000);
  }
  const scene=resolveScene({id:'documents',templateId:'markdown-pdf'});
  assert.deepEqual(matchingSceneSkills(scene,['documents:documents','pdf','pdf-pretender','disabled-other']),['documents:documents','pdf']);
  const context=sceneExecutionContext(scene,['pdf']);
  assert.match(context,/MD 转 PDF/);assert.match(context,/以用户实际发送的正文/);assert.match(context,/可用技能：pdf/);assert.doesNotMatch(context,/可用技能：.*documents/);
  assert.match(sceneExecutionContext(scene,[]),/未匹配到已启用/);
  assert.equal(sceneExecutionContext(null,[]),'');
  const completeDrawing=resolveScene({id:'drawings',templateId:'recognize'});
  assert.equal(completeDrawing.projectDelivery.format,'zelos.caller-output.v1');
  assert.equal(completeDrawing.projectDelivery.resultSchema.properties.schemaVersion.const,'xdterminal.drawing-project-result.v4');
  assert.ok(completeDrawing.projectDelivery.resultSchema.$defs.draft.required.includes('connection_network'));
  assert.match(sceneExecutionContext(completeDrawing,[]),/zelos-project-source/);
  const screenDrawing=resolveScene({id:'drawings',templateId:'screen'});
  assert.equal(screenDrawing.projectDelivery,undefined);
  assert.throws(()=>resolveScene({id:'missing'}));assert.throws(()=>resolveScene({id:'documents',templateId:'dcf'}));
});

test('selected scene reaches actual model requests and survives a follow-up', {timeout:90000}, async()=>{
  const directory=await mkdtemp(join(tmpdir(),'zelos-scenes-runtime-')),seen=[];
  const remote=createServer(async(req,res)=>{
    let raw='';for await(const part of req)raw+=part;
    const request=JSON.parse(raw);
    if(JSON.stringify(request.messages).includes('[ZELOS_SESSION_TITLE]')){res.writeHead(200,{'Content-Type':'text/event-stream'});res.end(`data: ${JSON.stringify({id:randomUUID(),object:'chat.completion.chunk',created:1,model:'fixture',choices:[{index:0,delta:{role:'assistant',content:'图纸识别与文档处理'},finish_reason:'stop'}],usage:{prompt_tokens:20,completion_tokens:5,total_tokens:25}})}\n\ndata: [DONE]\n\n`);return;}
    seen.push(request);res.writeHead(200,{'Content-Type':'text/event-stream'});
    const system=request.messages.filter(m=>['system','developer'].includes(m.role)).map(m=>typeof m.content==='string'?m.content:JSON.stringify(m.content)).join('\n');
    const location=system.match(/<skill name="extract-terminal-strip-drawings" location="([^"]+)"/)?.[1];
    const read=location&&!request.messages.some(m=>m.role==='tool');
    const delta=read?{role:'assistant',tool_calls:[{index:0,id:randomUUID(),type:'function',function:{name:'read',arguments:JSON.stringify({path:location.replace(/SKILL.md$/,'references/output-contract.md')})}}]}:{role:'assistant',content:'已收到当前正文。'};
    res.end(`data: ${JSON.stringify({id:randomUUID(),object:'chat.completion.chunk',created:1,model:'fixture',choices:[{index:0,delta,finish_reason:read?'tool_calls':'stop'}],usage:{prompt_tokens:20,completion_tokens:10,total_tokens:30}})}\n\ndata: [DONE]\n\n`);
  });
  await new Promise(done=>remote.listen(0,'127.0.0.1',done));
  Object.assign(process.env,{DATA_DIR:directory,DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',AGENT_API_KEY:'fixture',AGENT_MODEL:'fixture',AGENT_PROVIDER:'openai-completions',AGENT_BASE_URL:`http://127.0.0.1:${remote.address().port}/v1`,AGENT_HEADERS_JSON:'{}',PI_OFFLINE:'1'});
  const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js');
  const app=await createApp(true),server=app.getHttpAdapter().getInstance(),db=app.get(Database);
  let cookie='';
  const api=(method,path,payload)=>server.inject({method,url:'/api'+path,payload,headers:cookie?{cookie}:{}});
  const completed=async id=>{for(let n=0;n<250;n++){const value=(await api('GET','/tasks/'+id)).json();if(!['queued','running'].includes(value.status))return value;await delay(50);}throw Error('Scene task did not finish');};
  try {
    const registration=await api('POST','/auth/register',{email:'runtime@scenes.test',password:randomUUID(),name:'Runtime'});cookie=registration.cookies.map(c=>c.name+'='+c.value).join('; ');
    for(const [name,enabled] of [['documents',true],['pdf',false]])await db.query('INSERT INTO skills(id,owner_id,name,instructions,kind,enabled) VALUES($1,$2,$3,$4,$5,$6)',[randomUUID(),registration.json().id,name,'Fixture '+name,'skill',enabled]);
    const created=await api('POST','/tasks',{prompt:'只解释排版，不生成任何文件。',executionTarget:'cloud',scene:{id:'documents',templateId:'markdown-pdf'}});assert.equal(created.statusCode,201,created.body);
    let task=await completed(created.json().id);assert.equal(task.status,'completed',task.error);
    assert.equal(task.workspace.execution_target,'cloud');
    const system=JSON.stringify(seen[0].messages.filter(m=>['system','developer'].includes(m.role)));
    assert.match(system,/用户选择的工作场景：文档处理/);assert.match(system,/参考模板：MD 转 PDF/);assert.match(system,/可用技能：documents/);assert.doesNotMatch(system,/可用技能：[^。]*pdf/);
    assert.ok(seen[0].messages.some(m=>m.role==='user'&&JSON.stringify(m.content).includes('只解释排版')));
    assert.deepEqual(task.events.find(e=>e.type==='scene_ready').data.skills,['documents']);
    assert.equal((await api('POST',`/tasks/${task.id}/messages`,{prompt:'继续解释字体选择。'})).statusCode,201);
    task=await completed(task.id);assert.equal(task.status,'completed',task.error);
    assert.match(JSON.stringify(seen.at(-1).messages),/用户选择的工作场景：文档处理/);
    assert.match(JSON.stringify(seen.at(-1).messages),/继续解释字体选择/);
    // Selecting a scene in an existing idle conversation must reach the loader,
    // not merely append a template to the visible user message.
    assert.equal((await api('POST',`/tasks/${task.id}/messages`,{prompt:'请改为图纸复核，只解释流程。',scene:{id:'drawings',templateId:'review'},resourceChoices:[{kind:'skill',id:'builtin:extract-terminal-strip-drawings',name:'extract-terminal-strip-drawings'}]})).statusCode,201);
    task=await completed(task.id);assert.equal(task.status,'completed',task.error);
    const drawingSystem=JSON.stringify(seen.at(-1).messages.filter(m=>['system','developer'].includes(m.role)));
    assert.match(drawingSystem,/用户选择的工作场景：图纸识别/);
    assert.match(drawingSystem,/Extract Terminal Strip Drawings/);assert.match(drawingSystem,/import_mcp_pages.py/);
    assert.match(drawingSystem,/\.zelos\/runtime\/skills\/[a-f0-9]+\/extract-terminal-strip-drawings/);
    assert.doesNotMatch(drawingSystem,/用户选择的工作场景：文档处理/);
    assert.equal((drawingSystem.match(/<skill name=/g)||[]).length,1);
    assert.ok(task.events.some(event=>event.type==='tool_end'&&event.data.name==='read'&&!event.data.error));
    assert.equal((await api('POST',`/tasks/${task.id}/messages`,{prompt:'继续复核，不用重新选场景。'})).statusCode,201);
    task=await completed(task.id);assert.equal(task.status,'completed',task.error);
    assert.match(JSON.stringify(seen.at(-1).messages.filter(m=>['system','developer'].includes(m.role))),/Extract Terminal Strip Drawings/);
    assert.equal((await api('POST',`/tasks/${task.id}/messages`,{prompt:'请说明数字化图纸流程。',scene:{id:'digitize-drawings',templateId:'digitize'},resourceChoices:[{kind:'skill',id:'builtin:digitize-drawing',name:'digitize-drawing'}]})).statusCode,201);
    task=await completed(task.id);assert.equal(task.status,'blocked',task.error);
    assert.match(task.error,/登记全部原件/);
    const digitalSystem=JSON.stringify(seen.at(-1).messages.filter(m=>['system','developer'].includes(m.role)));
    assert.match(digitalSystem,/<skill name=\\"digitize-drawing\\"/);
    assert.doesNotMatch(digitalSystem,/Extract Terminal Strip Drawings|JSON\/Excel|terminal-result\.xlsx/);
    assert.equal(task.scene_context.id,'digitize-drawings');
    assert.ok(seen.at(-1).tools.some(tool=>tool.function?.name==='spawn_agents'));
    assert.ok(seen.at(-1).tools.some(tool=>tool.function?.name==='run_skill'));
    assert.equal((await api('POST',`/tasks/${task.id}/messages`,{prompt:'此次只做筛选准备说明。',scene:{id:'digitize-drawings',templateId:'screen'},resourceChoices:[{kind:'skill',id:'builtin:digitize-drawing',name:'digitize-drawing'}]})).statusCode,201);
    task=await completed(task.id);assert.equal(task.status,'completed',task.error);
    const plain=await api('POST','/tasks',{prompt:'普通任务不要加载图纸技能。'});
    task=await completed(plain.json().id);assert.equal(task.status,'completed',task.error);
    assert.doesNotMatch(JSON.stringify(seen.at(-1).messages),/Extract Terminal Strip Drawings|<skill name=/);
    assert.equal((await db.rows("SELECT name FROM skills WHERE name='extract-terminal-strip-drawings'")).length,0);
  } finally {
    await app.close();remote.closeAllConnections();await new Promise(done=>remote.close(done));
    const inside=relative(resolve(tmpdir()),resolve(directory));if(inside.startsWith('zelos-scenes-runtime-')&&!inside.startsWith('..')&&!isAbsolute(inside))await rm(directory,{recursive:true,force:true});
  }
});

test('task API preserves selected scene and edited text with account-scoped skills', {timeout:40000}, async()=>{
  const directory=await mkdtemp(join(tmpdir(),'zelos-scenes-'));
  Object.assign(process.env,{DATA_DIR:directory,DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',AGENT_API_KEY:'',AGENT_MODEL:''});
  const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js'),{TasksService}=await import('../dist/tasks.js'),{ModelsService}=await import('../dist/models.js');
  const app=await createApp(true),server=app.getHttpAdapter().getInstance(),db=app.get(Database);
  await app.get(TasksService).onModuleDestroy(); // Test persistence without scheduling any model work.
  app.get(ModelsService).require=async()=>({});
  let cookie='';
  const api=(method,path,payload,auth=cookie)=>server.inject({method,url:'/api'+path,payload,headers:auth?{cookie:auth}:{}});
  try {
    const catalog=await api('GET','/task-scenes');assert.equal(catalog.statusCode,200);assert.equal(catalog.json().length,26);
    assert.equal((await api('GET','/task-scenes/skills')).statusCode,401);
    assert.equal((await api('PATCH','/task-scenes/drawings/favorite',{favorite:true})).statusCode,401);
    const register=await api('POST','/auth/register',{email:'scenes@zelos.test',password:randomUUID(),name:'Scenes'});cookie=register.cookies.map(c=>c.name+'='+c.value).join('; ');const owner=register.json();
    const other=await api('POST','/auth/register',{email:'other-scenes@zelos.test',password:randomUUID(),name:'Other'},'');
    const otherCookie=other.cookies.map(c=>c.name+'='+c.value).join('; ');
    assert.equal((await api('PATCH','/task-scenes/missing/favorite',{favorite:true})).statusCode,400);
    assert.equal((await api('PATCH','/task-scenes/drawings/favorite',{favorite:'yes'})).statusCode,400);
    const bookmarked=await Promise.all(['drawings','finance'].map(id=>api('PATCH',`/task-scenes/${id}/favorite`,{favorite:true})));
    assert.ok(bookmarked.every(result=>result.statusCode===200));
    assert.deepEqual((await api('GET','/auth/me')).json().settings.sceneFavorites.sort(),['drawings','finance']);
    assert.deepEqual((await api('PATCH','/task-scenes/drawings/favorite',{favorite:true})).json().favorites.sort(),['drawings','finance']);
    assert.equal((await api('GET','/auth/me',undefined,otherCookie)).json().settings.sceneFavorites,undefined);
    await api('PATCH','/settings',{replyStyle:'concise',sceneFavorites:[]});
    assert.deepEqual((await api('GET','/auth/me')).json().settings.sceneFavorites.sort(),['drawings','finance']);
    assert.deepEqual((await api('PATCH','/task-scenes/finance/favorite',{favorite:false})).json().favorites,['drawings']);
    for(const [user,name,enabled] of [[owner.id,'documents',true],[owner.id,'pdf',false],[other.json().id,'pdf',true]])await db.query('INSERT INTO skills(id,owner_id,name,instructions,kind,enabled) VALUES($1,$2,$3,$4,$5,$6)',[randomUUID(),user,name,'Fixture skill','skill',enabled]);
    const related=(await api('GET','/task-scenes/skills')).json();assert.deepEqual(related.documents,['documents']);
    assert.deepEqual(related.drawings,['extract-terminal-strip-drawings']);
    assert.deepEqual(related['digitize-drawings'],['digitize-drawing']);
    const draft='保留我的原话。请只处理附件第 2 页。',key=randomUUID();
    const created=await api('POST','/tasks',{prompt:draft,scene:{id:'documents',templateId:'markdown-pdf'},idempotencyKey:key});assert.equal(created.statusCode,201,created.body);
    const task=created.json();assert.equal(task.prompt,draft);assert.equal(task.scene_context.name,'文档处理');assert.equal(task.scene_context.templateId,'markdown-pdf');assert.equal(task.permission_mode,'full');
    const projectSkill=join(taskWorkspaceRoot(directory,{...task,owner_id:owner.id}),'.pi','skills','pdf');
    await mkdir(projectSkill,{recursive:true});await writeFile(join(projectSkill,'SKILL.md'),'---\nname: pdf\ndescription: Workspace PDF fixture\n---\nRead only supplied PDFs.');
    const available=await api('GET','/task-scenes/skills?workspaceId='+task.workspace_id);assert.equal(available.statusCode,200,available.body);
    assert.deepEqual(available.json().documents,['documents','pdf']);
    const detail=(await api('GET','/tasks/'+task.id)).json();assert.equal(detail.messages[0].content,draft);assert.deepEqual(detail.scene_context,task.scene_context);
    const listed=(await api('GET','/tasks')).json();assert.equal(listed[0].scene_context.id,'documents');
    const duplicate=(await api('POST','/tasks',{prompt:draft,scene:{id:'finance'},idempotencyKey:key})).json();assert.equal(duplicate.id,task.id);assert.equal(duplicate.scene_context.id,'documents');
    await db.query("UPDATE tasks SET status='completed' WHERE id=$1",[task.id]);
    assert.equal((await api('POST',`/tasks/${task.id}/messages`,{prompt:'继续调整版式'})).statusCode,201);
    assert.equal((await api('GET','/tasks/'+task.id)).json().scene_context.id,'documents');
    for(const scene of [{id:'missing'},{id:'documents',templateId:'dcf'},{id:'documents',guidance:'untrusted'},{id:'drawings',requiredSkills:['other']}])assert.equal((await api('POST','/tasks',{prompt:'test',scene})).statusCode,400);
    const plain=(await api('POST','/tasks',{prompt:'普通任务'})).json();assert.equal(plain.scene_context,null);
    const cloud=await api('POST','/tasks',{prompt:'完整云端任务',executionTarget:'cloud'});
    assert.equal(cloud.statusCode,201,cloud.body);
    const workspace=(await api('GET','/workspaces/'+cloud.json().workspace_id)).json();
    assert.equal(workspace.execution_target,'cloud');
    const localId=randomUUID();
    await db.query("INSERT INTO workspace_catalog(id,owner_id,name,execution_target) VALUES($1,$2,'本地项目','desktop')",[localId,owner.id]);
    const rejected=await api('POST','/tasks',{prompt:'不能回退到本地',workspaceId:localId,executionTarget:'cloud'});
    assert.equal(rejected.statusCode,400);
    assert.match(rejected.json().message,/云端助手只能在云端工作空间/);
    const explicit=await api('POST','/tasks',{prompt:'指定云端空间',workspaceId:workspace.id,executionTarget:'cloud'});
    assert.equal(explicit.statusCode,201,explicit.body);assert.equal(explicit.json().workspace_id,workspace.id);
    const foreignSpace=(await api('GET','/workspaces',undefined,other.cookies.map(c=>c.name+'='+c.value).join('; '))).json()[0];
    assert.equal((await api('GET','/task-scenes/skills?workspaceId='+foreignSpace.id)).statusCode,404);
    assert.equal((await api('POST','/tasks',{prompt:'无权使用的空间',workspaceId:foreignSpace.id,executionTarget:'cloud'})).statusCode,404);
    const unchanged=await db.rows('SELECT name,enabled FROM skills WHERE owner_id=$1 ORDER BY name',[owner.id]);assert.deepEqual(unchanged,[{name:'documents',enabled:true},{name:'pdf',enabled:false}]);
  } finally {await app.close();const path=relative(resolve(tmpdir()),resolve(directory));if(path.startsWith('zelos-scenes-')&&!path.startsWith('..')&&!isAbsolute(path))await rm(directory,{recursive:true,force:true});}
});
