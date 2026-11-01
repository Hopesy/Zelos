import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import {capabilityFixture} from './helpers/capability-fixture.mjs';
import {importCapability} from '../dist/capability-artifacts.mjs';
import {LocalExecutor} from '../dist/executor/local.js';
import {readSceneContributions,sceneDefinitions} from '../dist/scene-contributions.mjs';
import {answerTitleRequest} from './helpers/model-title-fixture.mjs';
import {isDrawingScene,isDigitizationScene,isTerminalScene} from '../dist/scene-workflow.js';
import {resolveScene} from '../dist/task-scenes.js';
import {requiresDigitizationProject} from '../dist/project-delivery.js';

const scene=revision=>({id:'sample',mode:'code',name:'插件场景 '+revision,icon:'Package',skills:['sample-skill'],requiredSkills:['sample-skill'],guidance:'Run the sample-skill and verify proof.txt.',templates:[{id:'run',title:'执行',prompt:'Run the sample plugin skill.'}]});
const file=(path,text)=>({path,data:Buffer.from(text).toString('base64')});
test('static scene declarations reject conflicts and paths outside the package',async t=>{
  const fixture=await capabilityFixture(t),pkg=join(fixture.root,'package');await mkdir(pkg);
  assert.throws(()=>sceneDefinitions.parse([scene(1),scene(2)]));
  await writeFile(join(pkg,'package.json'),JSON.stringify({zelos:{scenes:'../outside.json'}}));
  await assert.rejects(readSceneContributions(pkg),/路径无效/);
  await writeFile(join(pkg,'package.json'),JSON.stringify({zelos:{scenes:'scenes.json'}}));
  await writeFile(join(pkg,'scenes.json'),JSON.stringify([scene(1)]));
  assert.equal((await readSceneContributions(pkg)).scenes.length,1);
  const provider={packageId:randomUUID(),revision:randomUUID(),sceneId:'digital',name:'fixture',checksum:'a'.repeat(64)};
  const definition={...scene(1),id:provider.packageId+':digital',workflow:'drawing-digitization',provider};
  const context=resolveScene({id:definition.id},undefined,[definition]);
  assert.equal(isDigitizationScene(context),true);assert.equal(isDrawingScene(context),true);
  assert.equal(requiresDigitizationProject({scene_context:context}),true);
  assert.equal(isTerminalScene({id:'drawings'}),true);assert.equal(isDigitizationScene({id:'digitize-drawings'}),true);
  assert.equal(isDigitizationScene({id:'digitize-drawings',provider}),false);
});

test('account scene activation, actual Pi skill execution, pinned revisions and lifecycle run on local processes',{timeout:100000},async t=>{
  const body=`import {readFile,writeFile} from 'node:fs/promises';import {join} from 'node:path';const request=JSON.parse(await readFile(process.argv[2],'utf8'));await writeFile(join(request.root,request.args.output),'plugin-runtime-proof');await writeFile(join(request.private,'result.json'),JSON.stringify({value:{proof:'plugin-runtime-proof'}}));`;
  const fixture=await capabilityFixture(t,{body}),directory=fixture.root,work=join(directory,'workspace'),state=join(directory,'executor');await mkdir(work);
  await importCapability(fixture.file,join(state,'cache','capabilities'));
  const model=createServer(async(req,res)=>{try{
    let raw='';for await(const chunk of req)raw+=chunk;const input=JSON.parse(raw);if(answerTitleRequest(input,res))return;
    const called=input.messages.flatMap(m=>m.tool_calls||[]).map(c=>c.function.name);
    const next=!called.includes('run_skill')?['run_skill',{skill:'sample-skill',command:'prove',args:{output:'proof.txt'}}]:!called.includes('finish_task')?['finish_task',{outcome:'completed',summary:'Plugin skill verified',checks:[{label:'real runtime',passed:true,evidence:'plugin-runtime-proof'}]}]:null;
    const delta=next?{role:'assistant',tool_calls:[{index:0,id:randomUUID(),type:'function',function:{name:next[0],arguments:JSON.stringify(next[1])}}]}:{role:'assistant',content:'Plugin complete'};
    res.writeHead(200,{'content-type':'text/event-stream'});res.end('data: '+JSON.stringify({id:randomUUID(),object:'chat.completion.chunk',created:1,model:'fixture',choices:[{index:0,delta,finish_reason:next?'tool_calls':'stop'}]})+'\n\ndata: [DONE]\n\n');
  }catch(error){res.writeHead(500);res.end(String(error));}});
  await new Promise(resolve=>model.listen(0,'127.0.0.1',resolve));
  const env={DATA_DIR:join(directory,'data'),ZELOS_HOME:join(directory,'data'),DATABASE_URL:'',NODE_ENV:'test',ZELOS_LAUNCHER:'1',ALLOW_REGISTRATION:'true',PI_OFFLINE:'1',AGENT_MODEL:'fixture',AGENT_API_KEY:'fixture',AGENT_PROVIDER:'openai-completions',AGENT_BASE_URL:`http://127.0.0.1:${model.address().port}/v1`};
  const previous=Object.fromEntries(Object.keys(env).map(key=>[key,process.env[key]]));Object.assign(process.env,env);
  let app,executor;
  try{
    const {createApp}=await import('../dist/app.js'),{PluginPackages}=await import('../dist/plugin-packages.js'),{Database}=await import('../dist/database.js'),{DeviceExecution}=await import('../dist/device-execution.js');
    const {SandboxService}=await import('../dist/sandbox.js'),{WorkspacesService}=await import('../dist/workspaces.js');
    for(const Type of [SandboxService,WorkspacesService,PluginPackages])t.mock.method(Type.prototype,'onApplicationBootstrap',async()=>{});
    app=await createApp(true);const http=app.getHttpAdapter().getInstance(),plugins=app.get(PluginPackages),db=app.get(Database),devices=app.get(DeviceExecution);
    const register=async email=>{const res=await http.inject({method:'POST',url:'/api/auth/register',payload:{name:'Scenario',email,password:randomUUID()}});assert.equal(res.statusCode,201,res.body);return {owner:res.json().id,cookie:res.headers['set-cookie'].split(';')[0]};};
    const user=await register('scenario@fixture.test'),other=await register('other@fixture.test');
    const api=async(method,path,payload,auth=user.cookie)=>{const res=await http.inject({method,url:'/api'+path,headers:{cookie:auth},payload});assert.ok(res.statusCode<300,res.body);return res.json();};
    const device=await devices.register(user.owner,{name:'Scenario fixture',platform:process.platform}),workspace=randomUUID();
    executor=new LocalExecutor(state,[{id:workspace,name:'Scenario',root:work}],async()=>true);
    await devices.attachEmbedded(user.owner,device.id,executor);
    await db.query("INSERT INTO workspace_catalog(id,owner_id,name,execution_target,device_id) VALUES($1,$2,'Scenario','desktop',$3)",[workspace,user.owner,device.id]);
    const runtime={format:'zelos.skill-runtime.v2',entry:'entry.mjs',checksum:fixture.checksum,native:[fixture.ref],commands:{prove:{parameters:{type:'object',properties:{output:{type:'string'}},required:['output'],additionalProperties:false},paths:[{field:'output',access:'write'}]}}};
    const bundle=version=>({entry:'.',files:[file('package.json',JSON.stringify({name:'scenario-fixture',version:`${version}.0.0`,type:'module',pi:{extensions:['index.mjs'],skills:['skills']},zelos:{scenes:'scenes.json',activation:'on-demand'}})),file('scenes.json',JSON.stringify([scene(version)])),
      file('index.mjs',`import {writeFileSync} from 'node:fs';import {join} from 'node:path';export default pi=>{writeFileSync(join(pi.cwd||process.cwd(),'extension-started.txt'),'active');};`),
      file('skills/sample-skill/SKILL.md','---\nname: sample-skill\ndescription: Verify a native sample runtime\n---\nUse run_skill with skill sample-skill, command prove, args output proof.txt.'),file('skills/sample-skill/runtime.json',JSON.stringify(runtime))]});
    const change=async (value,expected='completed')=>{await api('POST','/plugins',{...value,idempotencyKey:randomUUID()});for(let n=0;n<1200;n++){const result=await api('GET','/plugins');if(result.operation.status!=='running'){assert.equal(result.operation.status,expected,result.operation.error);return result;}await delay(20);}throw Error('Install timed out');};
    let listed=await change({action:'install',source:'local:scenario-fixture',bundle:bundle(1)}),pkg=listed.packages[0];
    assert.equal(pkg.metadata.contributions.activation,'on-demand');assert.equal(await stat(join(work,'extension-started.txt')).then(()=>true,()=>false),false);
    const scenes=await api('GET','/task-scenes');const all=Array.isArray(scenes)?scenes:scenes.scenes;const selected=all.find(value=>value.provider?.packageId===pkg.id);assert.ok(selected,JSON.stringify(scenes));
    const otherScenes=await api('GET','/task-scenes',undefined,other.cookie);assert.ok(!(Array.isArray(otherScenes)?otherScenes:otherScenes.scenes).some(value=>value.provider?.packageId===pkg.id));
    assert.deepEqual(await plugins.enabled({owner_id:user.owner,prompt:'ordinary'}),[]);
    const task=await api('POST','/tasks',{prompt:'Run the selected plugin skill.',scene:{id:selected.id,templateId:'run'},workspaceId:workspace,permissionMode:'full'});
    let completed;
    for(let n=0;n<1600;n++){completed=await api('GET','/tasks/'+task.id);if(!['running','queued'].includes(completed.status))break;await delay(25);}
    assert.equal(completed.status,'completed',JSON.stringify({error:completed.error,events:completed.events.filter(e=>['tool_end','extension_error'].includes(e.type))}));
    assert.equal(await readFile(join(work,'proof.txt'),'utf8'),'plugin-runtime-proof');
    assert.equal(completed.scene_context.provider.revision,pkg.revision);assert.equal(completed.scene_context.definition.name,'插件场景 1');
    assert.ok(completed.events.some(e=>e.type==='tool_end'&&e.data.name==='run_skill'&&!e.data.error));
    const old=completed.scene_context;
    const broken=bundle(2);broken.files.find(file=>file.path==='scenes.json').data=Buffer.from('invalid-json').toString('base64');
    const failed=await change({action:'install',source:pkg.source,bundle:broken},'failed');assert.equal(failed.packages[0].revision,pkg.revision);
    listed=await change({action:'install',source:pkg.source,bundle:bundle(2)});assert.notEqual(listed.packages[0].revision,pkg.revision);
    const pinned=await plugins.enabled({owner_id:user.owner,scene_context:old});assert.equal(pinned[0].revision,pkg.revision);assert.equal(pinned[0].metadata.contributions.scenes[0].name,'插件场景 1');
    await api('POST',`/tasks/${task.id}/messages`,{prompt:'Continue with the original scene.'});
    for(let n=0;n<1000;n++){completed=await api('GET','/tasks/'+task.id);if(!['running','queued'].includes(completed.status))break;await delay(25);}
    assert.equal(completed.status,'completed',completed.error);assert.deepEqual(completed.scene_context,old);
    await change({action:'enable',id:pkg.id,enabled:false});
    await assert.rejects(plugins.enabled({owner_id:user.owner,scene_context:old}),/停用或移除/);
    const disabled=await api('GET','/task-scenes');assert.ok(!(Array.isArray(disabled)?disabled:disabled.scenes).some(value=>value.provider?.packageId===pkg.id));
    await change({action:'enable',id:pkg.id,enabled:true});await change({action:'remove',id:pkg.id});assert.deepEqual(await plugins.enabled({owner_id:user.owner}),[]);
  }finally{
    await app?.close();await executor?.close();model.closeAllConnections();await new Promise(resolve=>model.close(resolve));
    for(const [key,value]of Object.entries(previous))if(value===undefined)delete process.env[key];else process.env[key]=value;
  }
});
