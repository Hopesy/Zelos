import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,relative,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';

test('scene delivery binds inspected path sources, freezes scope and uses the existing verifier',{timeout:90000},async t=>{
  const directory=await mkdtemp(join(tmpdir(),'zelos-scene-delivery-'));
  Object.assign(process.env,{DATA_DIR:directory,DATABASE_URL:'',NODE_ENV:'test',PI_OFFLINE:'1',AGENT_MODEL:'fixture',AGENT_API_KEY:'fixture',AGENT_BASE_URL:'http://127.0.0.1:1/v1'});
  const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js'),{Config}=await import('../dist/config.js');
  const {TasksService}=await import('../dist/tasks.js'),{FilesService}=await import('../dist/files.js'),{DeviceExecution}=await import('../dist/device-execution.js');
  const {ProjectSources}=await import('../dist/project-sources.js'),{prepareSubtaskWorkspace}=await import('../dist/subtask-workspace.js');
  const {ProjectDelivery,projectCompletionProblem}=await import('../dist/project-delivery.js');
  const {WorkspacesService}=await import('../dist/workspaces.js');
  const {taskWorkspaceRoot}=await import('../dist/workspace-catalog.js'),{taskCallerDelivery}=await import('../dist/caller-delivery.js');
  const app=await createApp(true),db=app.get(Database),tasks=app.get(TasksService);clearInterval(tasks.timer);
  t.after(async()=>{await app.close();assert.ok(relative(resolve(tmpdir()),resolve(directory)).startsWith('zelos-scene-delivery-'));await rm(directory,{recursive:true,force:true,maxRetries:5});});
  const owner=randomUUID(),id=randomUUID();
  await db.query('INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,$3,$4)',[owner,'scene-delivery@test.example','Fixture','unused']);
  const scene={id:'plugin-drawings',workflow:'terminal-recognition',skills:[],projectDelivery:{format:'zelos.caller-output.v1',resultFile:'caller-result.json',
    resultSchema:{type:'object',required:['pages'],properties:{pages:{type:'array',minItems:2,maxItems:2,uniqueItems:true,items:{enum:[1,2]}}},additionalProperties:false}}};
  await db.query("INSERT INTO tasks(id,owner_id,title,prompt,status,source,permission_mode,scene_context) VALUES($1,$2,'Scene project','Whole originals','running','manual','full',$3)",[id,owner,JSON.stringify(scene)]);
  const parent=await db.one('SELECT * FROM tasks WHERE id=$1',[id]),root=taskWorkspaceRoot(directory,parent);await mkdir(root,{recursive:true});
  for(const name of ['原图.pdf','alias.pdf'])await writeFile(join(root,name),'two complete pages');
  const signal=new AbortController().signal,registry=new ProjectSources(db,app.get(Config),app.get(FilesService),app.get(DeviceExecution));
  const specs=['原图.pdf','alias.pdf'].map(path=>({path,disposition:'process',document:{kind:'pdf',pageCount:2}}));
  await assert.rejects(registry.register(parent,{sources:[{path:'原图.pdf',disposition:'process'}]},signal),/预检/);
  await assert.rejects(registry.register(parent,{sources:[specs[0],{...specs[1],document:{kind:'pdf',pageCount:3}}]},signal),/范围声明冲突/);
  const manifest=await registry.register(parent,{sources:specs},signal),source=manifest.sources[0];
  assert.equal(manifest.sources.length,1);assert.equal(source.references.length,2);
  const contract=await taskCallerDelivery(db,parent);assert.equal(contract.sources.length,2);assert.equal(contract.scopeBasis,'scene-preflight-declared');
  const [row]=await tasks.delegate(parent,randomUUID(),{background:true,mode:'parallel',tasks:[{title:'Whole original',prompt:'Two pages',workspace:'isolated',inputFiles:['原图.pdf'],sourceId:source.sourceId}]},signal);
  const child=await db.one('SELECT * FROM tasks WHERE id=$1',[row.id]);
  assert.match(child.prompt,/"pageCount":2/);assert.match(child.prompt,/caller-result.json/);assert.ok(!child.prompt.includes('alias.pdf'));
  assert.deepEqual(child.scene_context.projectDelivery,scene.projectDelivery);
  await assert.rejects(registry.register(parent,{sources:specs.map(item=>({...item,document:{kind:'pdf',pageCount:3}}))},signal),/更换原图清单/);
  const childRoot=await prepareSubtaskWorkspace(root,child.id,['原图.pdf'],signal,undefined,source,3,taskWorkspaceRoot(directory,child));
  await mkdir(join(childRoot,'deliverables'));
  const result={schemaVersion:'zelos.caller-output.v1',sourceId:source.sourceId,scope:{kind:'pdf',pageCount:2},data:{pages:[1]},attachments:[]};
  const save=()=>writeFile(join(childRoot,'deliverables/caller-result.json'),JSON.stringify(result));await save();
  await db.query("UPDATE tasks SET status='completed' WHERE id=$1",[child.id]);
  const delivery=new ProjectDelivery(db,app.get(Config),app.get(FilesService),app.get(DeviceExecution),app.get(WorkspacesService));
  await assert.rejects(delivery.verify(parent,{taskId:child.id},signal),/Schema/);
  result.data.pages=[1,2];result.scope.pageCount=1;await save();
  await assert.rejects(delivery.verify(parent,{taskId:child.id},signal),/完整页范围/);
  result.scope.pageCount=2;await save();const proof=await delivery.verify(parent,{taskId:child.id},signal);
  assert.equal(proof.deliveryStatus,'verified');assert.equal(proof.scope.scopeBasis,'scene-preflight-declared');
  assert.equal(await projectCompletionProblem(db,parent.id),null);
  const frozen=proof.files.find(file=>file.name==='caller-result.json');assert.deepEqual(JSON.parse((await app.get(FilesService).bytes(owner,frozen.id)).toString()),result);
  assert.equal(await readFile(join(root,'原图.pdf'),'utf8'),'two complete pages');
  await t.test('desktop executor verifies the same contract inside its granted isolated workspace',async()=>{
    const {LocalExecutor}=await import('../dist/executor/local.js');
    const grant={id:randomUUID(),name:'source grant',root},executor=new LocalExecutor(join(directory,'desktop-state'),[grant],async()=>true);
    try {
      const desktopId=randomUUID(),runId=randomUUID();
      const call=async(tool,args)=>(await executor.execute({version:1,id:randomUUID(),taskId:desktopId,runId,workspaceId:grant.id,tool,args,
        subtaskInputs:['原图.pdf'],subtaskSource:source,subtaskLayout:3,deadline:Date.now()+30000}));
      const write=await call('write',{path:'deliverables/caller-result.json',content:JSON.stringify(result)});assert.equal(write.status,'completed',JSON.stringify(write));
      const request={directory:'deliverables',sourcePath:'input/原图.pdf',sha256:source.sha256,bytes:source.bytes,callerContract:contract};
      const {callerContract,...undeclared}=request;
      const missing=await call('verify_project_delivery',undeclared);assert.equal(missing.status,'failed');assert.match(missing.error.message,/缺少核验合同/);
      const ambiguous=await call('verify_project_delivery',{...request,contract:'zelos.digitized-drawing.v1'});assert.equal(ambiguous.status,'failed');
      const checked=await call('verify_project_delivery',request);assert.equal(checked.status,'completed',JSON.stringify(checked));
      assert.equal(checked.result.delivery_valid,true);assert.equal(checked.result.verifierChecksum,proof.verifierChecksum);
      assert.equal(checked.result.scope.scopeBasis,'scene-preflight-declared');
      const outside=await call('verify_project_delivery',{...request,directory:'../outside'});assert.equal(outside.status,'failed');
      await call('write',{path:'deliverables/caller-result.json',content:JSON.stringify({...result,scope:{kind:'pdf',pageCount:1}})});
      const changed=await call('verify_project_delivery',request);assert.equal(changed.status,'failed');assert.match(changed.error.message,/完整页范围/);
    } finally {await executor.close();}
  });
});
