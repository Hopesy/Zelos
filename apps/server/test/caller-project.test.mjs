import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {join,resolve,relative,isAbsolute} from 'node:path';
import {tmpdir} from 'node:os';
import {ClientFactory,JsonRpcTransportFactory} from '@a2a-js/sdk/client';
import {SendMessageRequest,GetTaskRequest,TaskState} from '@a2a-js/sdk';
import JSZip from 'jszip';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
test('caller project HTTP submission, host verification, recheck, rerun and recovery retain the fixed contract',{timeout:90000},async t=>{
  const root=await mkdtemp(join(tmpdir(),'zelos-caller-project-'));
  Object.assign(process.env,{DATA_DIR:join(root,'data'),ZELOS_HOME:join(root,'home'),HOME:root,USERPROFILE:root,DATABASE_URL:'',NODE_ENV:'test',PI_OFFLINE:'1',
    ZELOS_IMAGE_PROFILE:'core',AGENT_MODEL:'fixture',AGENT_API_KEY:'fixture',AGENT_BASE_URL:'http://127.0.0.1:1/v1'});
  await import('./helpers/no-container-bootstrap.mjs');
  const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js'),{TasksService}=await import('../dist/tasks.js');
  const {ServiceAccounts}=await import('../dist/service-accounts.js'),{FilesService}=await import('../dist/files.js'),{Config}=await import('../dist/config.js');
  const {DeviceExecution}=await import('../dist/device-execution.js'),{ProjectSources}=await import('../dist/project-sources.js');
  const {ProjectDelivery,projectCompletionProblem}=await import('../dist/project-delivery.js');
  const {taskWorkspaceRoot}=await import('../dist/workspace-catalog.js'),{attachmentPreparer}=await import('../dist/agent-attachments.js');
  let app,db,tasks,base,client,credentials,files,service,parent,child,childRoot,contract,firstProof;
  const signal=new AbortController().signal;
  async function start(){app=await createApp(true,{headless:true});db=app.get(Database);tasks=app.get(TasksService);files=app.get(FilesService);
    await app.listen(0,'127.0.0.1');base=await app.getUrl();process.env.A2A_PUBLIC_URL=base;
    service=new ProjectDelivery(db,app.get(Config),files,app.get(DeviceExecution),{run:()=>{throw Error('caller delivery must use local schema verification');}});
    if(credentials)await connect();}
  const auth=async(url,init={})=>{const headers=new Headers(init.headers);headers.set('authorization','Bearer '+credentials.credential.token);return fetch(url,{...init,headers});};
  async function connect(){client=await new ClientFactory({transports:[new JsonRpcTransportFactory({fetchImpl:auth})]}).createFromUrl(base);}
  const request=(options,extra={})=>SendMessageRequest.fromJSON({message:{messageId:randomUUID(),role:'ROLE_USER',parts:[{text:'Caller project fixture'},{data:{type:'zelos.task.v1',...options}}],...extra},configuration:{returnImmediately:true}});
  await start();
  t.after(async()=>{await app?.close();const rel=relative(resolve(tmpdir()),resolve(root));assert.ok(rel.startsWith('zelos-caller-project-')&&!isAbsolute(rel)&&!rel.includes('..'));await rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});});
  await new ServiceAccounts(db).ensure('xdterminal-service',async value=>{credentials=value;},'full');await connect();
  const upload=async (name,bytes='fixture-original-content')=>{const form=new FormData();form.append('file',new Blob([bytes]),name);const res=await auth(base+'/api/a2a/files',{method:'POST',body:form});assert.equal(res.status,201);const value=await res.json();assert.equal(value.content_hash,sha(bytes));return {...value,sha256:value.content_hash};};
  const original=await upload('same-name.pdf'),alias=await upload('alias.pdf');
  const zip=new JSZip(),evidence=Buffer.from('complete original evidence');
  const index=Buffer.from(JSON.stringify({schemaVersion:'zelos.input-bundle.v1',files:[{path:'evidence.txt',bytes:evidence.length,sha256:sha(evidence)}]}));
  zip.file('bundle-manifest.json',index);zip.file('evidence.txt',evidence);
  const bundled=await upload('input.zip',await zip.generateAsync({type:'nodebuffer'}));
  const inputBundles=[{fileId:bundled.id,sha256:bundled.sha256,manifestSha256:sha(index)}];
  contract={format:'zelos.caller-output.v1',resultFile:'caller-result.json',sources:[original,alias].map(file=>({fileId:file.id,sha256:file.sha256,kind:'pdf',pageCount:3})),
    resultSchema:{type:'object',required:['pages'],properties:{pages:{type:'array',minItems:3,maxItems:3,items:{type:'integer'},uniqueItems:true}},additionalProperties:false}};
  const options={executionMode:'project',fileIds:[original.id,alias.id,bundled.id],inputBundles,projectDelivery:contract};
  await t.test('malformed scope, schema, missing attachments and changed digests create no tasks',async()=>{
    const before=(await db.one('SELECT count(*) AS n FROM tasks')).n;
    for(const [invalid,pattern] of [[{...options,executionMode:'single'},/project/],[{...options,scene:{id:'drawings'}},/resources/],[{...options,fileIds:[]},/fileIds/],
      [{...options,projectDelivery:{...contract,sources:[{...contract.sources[0],sha256:'a'.repeat(64)}]}},/摘要/],
      [{...options,projectDelivery:{...contract,resultSchema:{$ref:'https://invalid.example/schema'}}},/Schema/]])await assert.rejects(client.sendMessage(request(invalid)),pattern);
    assert.equal((await db.one('SELECT count(*) AS n FROM tasks')).n,before);
  });
  await t.test('invalid bundle references and integrity create no tasks',async()=>{
    const before=(await db.one('SELECT count(*) AS n FROM tasks')).n;
    for(const invalid of [
      {...options,fileIds:[original.id,alias.id]},
      {...options,inputBundles:[...inputBundles,...inputBundles]},
      {...options,inputBundles:[{...inputBundles[0],manifestSha256:'a'.repeat(64)}]},
      {...options,inputBundles:[{...inputBundles[0],sha256:'a'.repeat(64)}]},
      {...options,inputBundles:[{...inputBundles[0],fileId:original.id,sha256:original.sha256}]},
      {...options,fileIds:[...options.fileIds,randomUUID()]},
    ])await assert.rejects(client.sendMessage(request(invalid)));
    assert.equal((await db.one('SELECT count(*) AS n FROM tasks')).n,before);
  });
  await t.test('HTTP idempotency freezes the contract and requires source inventory before completion',async()=>{
    const req=request(options),task=await client.sendMessage(req);assert.equal((await client.sendMessage(req)).id,task.id);
    parent=await db.one('SELECT * FROM tasks WHERE id=$1',[task.id]);assert.match(parent.prompt,/zelos.caller-output.v1/);
    assert.match(await projectCompletionProblem(db,parent.id),/登记/);
    await db.query("UPDATE tasks SET status='completed' WHERE id=$1",[parent.id]);
    assert.equal((await client.getTask(GetTaskRequest.fromJSON({id:parent.id}))).status.state,TaskState.TASK_STATE_FAILED);
    await db.query('UPDATE a2a_tasks SET final_snapshot=NULL WHERE task_id=$1',[parent.id]);
    await db.query("UPDATE tasks SET status='running' WHERE id=$1",[parent.id]);parent=await db.one('SELECT * FROM tasks WHERE id=$1',[parent.id]);
    await assert.rejects(tasks.delegate(parent,randomUUID(),{mode:'parallel',background:true,tasks:[{title:'Missing source',prompt:'Missing source',workspace:'isolated',inputFileIds:[original.id]}]},signal),/先登记/);
    const registry=new ProjectSources(db,app.get(Config),files,app.get(DeviceExecution));
    await registry.register(parent,{sources:[...[original,alias].map(file=>({fileId:file.id,disposition:'process'})),{fileId:bundled.id,disposition:'reference',reason:'Complete original evidence'}]},signal);
    assert.equal(parent.project_sources.sources.filter(source=>source.disposition==='process').length,1,'same-byte aliases retain one original');
    const sourceSpec={title:'Complete original',prompt:'Three pages',sourceId:'sha256:'+original.sha256,workspace:'isolated',inputFileIds:[original.id]};
    for(const spec of [{...sourceSpec,readOnly:true},{...sourceSpec,agentDefinition:{name:'inspect-only',permissionMode:'plan'}}]){
      await assert.rejects(tasks.delegate(parent,randomUUID(),{background:true,mode:'parallel',tasks:[spec]},signal),/交付.*readOnly/);
      assert.equal((await db.one('SELECT count(*) AS n FROM tasks WHERE parent_task_id=$1',[parent.id])).n,0);
    }
    await assert.rejects(tasks.delegate({...parent,permission_mode:'plan'},randomUUID(),{background:true,mode:'parallel',tasks:[sourceSpec]},signal),/交付.*readOnly/);
    [child]=await tasks.delegate(parent,randomUUID(),{background:true,mode:'parallel',tasks:[{title:'Complete original',prompt:'Three pages',sourceId:'sha256:'+original.sha256,workspace:'isolated',inputFileIds:[original.id]}]},signal);
    child=await db.one('SELECT * FROM tasks WHERE id=$1',[child.id]);childRoot=taskWorkspaceRoot(join(root,'data'),child);
    assert.match(child.prompt,/zelos.caller-output.v1/);assert.match(child.prompt,/"pageCount":3/);assert.match(child.prompt,/"resultSchema"/);
    assert.ok(!child.prompt.includes(alias.id),'the child receives its attached original reference');
    await mkdir(join(childRoot,'input'),{recursive:true});await mkdir(join(childRoot,'deliverables'),{recursive:true});
    await attachmentPreparer(files,app.get(DeviceExecution),child,childRoot,false,false,signal)([original.id]);
    await db.query("UPDATE tasks SET status='completed' WHERE id=$1",[child.id]);
  });
  const writeResult=async pages=>{const value={schemaVersion:contract.format,sourceId:'sha256:'+original.sha256,scope:{kind:'pdf',pageCount:3},data:{pages},attachments:[]};
    await writeFile(join(childRoot,'deliverables','caller-result.json'),JSON.stringify(value));return value;};
  await t.test('host validates bytes and schema, snapshots revisions and invalidates a failed recheck',async()=>{
    await writeResult([1,2]);await assert.rejects(service.verify(parent,{taskId:child.id},signal),/Schema/);
    await writeResult([1,2,3]);firstProof=await service.verify(parent,{taskId:child.id},signal);
    assert.equal(firstProof.deliveryStatus,'verified');assert.equal(firstProof.scope.businessValidation,'receiver-required');assert.equal(await projectCompletionProblem(db,parent.id),null);
    const first=firstProof.files.find(file=>file.name==='caller-result.json'),frozen=await files.bytes(parent.owner_id,first.id);
    await writeResult([1]);await assert.rejects(service.verify(parent,{taskId:child.id},signal),/Schema/);
    assert.match(await projectCompletionProblem(db,parent.id),/交付核验/);assert.deepEqual(await files.bytes(parent.owner_id,first.id),frozen);
    await writeResult([1,2,3]);
    const put=files.put.bind(files);let superseded=false;
    files.put=async(...args)=>{const value=await put(...args);if(!superseded){superseded=true;await db.query('UPDATE tasks SET execution_epoch=execution_epoch+1 WHERE id=$1',[child.id]);}return value;};
    try{await assert.rejects(service.verify(parent,{taskId:child.id},signal),/状态已变化/);}finally{files.put=put;}
    assert.match(await projectCompletionProblem(db,parent.id),/交付核验/,'a verification from an earlier execution epoch stays unselected');
    firstProof=await service.verify(parent,{taskId:child.id},signal);
    await db.query("UPDATE tasks SET status='completed' WHERE id=$1",[parent.id]);
    const output=await auth(base+`/api/a2a/tasks/${parent.id}/project-output`);assert.equal(output.status,200);const manifest=await output.json();
    assert.equal(manifest.deliveryStatus,'complete');assert.equal(manifest.drawings.length,1);assert.equal(manifest.drawings[0].format,contract.format);
    const result=manifest.files.find(file=>file.path===manifest.drawings[0].result),download=await auth(base+'/api/a2a/files/'+result.fileId);
    assert.equal(sha(Buffer.from(await download.arrayBuffer())),result.sha256);assert.equal(result.role,'result');
  });
  await t.test('restart and directional rerun inherit the original caller contract',async()=>{
    const priorId=parent.id;await app.close();app=null;await start();
    const prior=await client.getTask(GetTaskRequest.fromJSON({id:priorId}));assert.equal(prior.status.state,TaskState.TASK_STATE_COMPLETED);
    const rerun=await client.sendMessage(request({executionMode:'project',rerunProject:{taskId:priorId,sourceIds:['sha256:'+original.sha256]}},{contextId:prior.contextId}));
    const saved=await db.one('SELECT request FROM a2a_tasks WHERE task_id=$1',[rerun.id]);assert.deepEqual(saved.request.projectDelivery,contract);
    assert.deepEqual(saved.request.inputBundles,inputBundles);
    const next=await db.one('SELECT * FROM tasks WHERE id=$1',[rerun.id]);assert.match(next.prompt,/caller-result.json/);assert.equal(next.project_run.previousTaskId,priorId);
    assert.match(await projectCompletionProblem(db,rerun.id),/交付核验/);
    const other=randomUUID();await assert.rejects(service.verify({...parent,owner_id:other},{taskId:child.id},signal),/本项目/);
  });
  await t.test('same-name distinct originals have separate children and versioned result identities',async()=>{
    const second=await upload('same-name.pdf',Buffer.alloc(20*1024*1024+1,66)),inputs=[original,second];
    const declaration={...contract,sources:inputs.map((file,index)=>({fileId:file.id,sha256:file.sha256,kind:'pdf',pageCount:index?2:3})),
      resultSchema:{...contract.resultSchema,properties:{pages:{type:'array',minItems:2,maxItems:3,items:{type:'integer'},uniqueItems:true}}}};
    const sent=await client.sendMessage(request({executionMode:'project',fileIds:inputs.map(file=>file.id),projectDelivery:declaration}));
    await db.query("UPDATE tasks SET status='running' WHERE id=$1",[sent.id]);const project=await db.one('SELECT * FROM tasks WHERE id=$1',[sent.id]);
    await new ProjectSources(db,app.get(Config),files,app.get(DeviceExecution)).register(project,{sources:inputs.map(file=>({fileId:file.id,disposition:'process'}))},signal);
    assert.equal(project.project_sources.sources.length,2);
    const specs=inputs.map(file=>({title:file.name,prompt:'All pages from this original',sourceId:'sha256:'+file.sha256,workspace:'isolated',inputFileIds:[file.id]}));
    await assert.rejects(tasks.delegate(project,randomUUID(),{mode:'parallel',background:true,tasks:[specs[0],{...specs[1],readOnly:true}]},signal),/交付.*readOnly/);
    assert.equal((await db.one('SELECT count(*) AS n FROM tasks WHERE parent_task_id=$1',[project.id])).n,0,'one invalid member rolls back the whole dispatch');
    const children=await tasks.delegate(project,randomUUID(),{mode:'parallel',background:true,tasks:specs},signal);assert.equal(children.length,2);
    await assert.rejects(tasks.delegate(project,randomUUID(),{mode:'parallel',background:true,tasks:[specs[0]]},signal),/已有子任务/);
    for(const source of declaration.sources){
      const row=await db.one("SELECT * FROM tasks WHERE parent_task_id=$1 AND subtask_spec->>'sourceId'=$2",[project.id,'sha256:'+source.sha256]);
      const workspace=taskWorkspaceRoot(join(root,'data'),row);await mkdir(join(workspace,'input'),{recursive:true});await mkdir(join(workspace,'deliverables'),{recursive:true});
      await attachmentPreparer(files,app.get(DeviceExecution),row,workspace,false,false,signal)(row.file_ids);
      await writeFile(join(workspace,'deliverables','caller-result.json'),JSON.stringify({schemaVersion:declaration.format,sourceId:'sha256:'+source.sha256,
        scope:{kind:'pdf',pageCount:source.pageCount},data:{pages:Array.from({length:source.pageCount},(_,index)=>index+1)},attachments:[]}));
      await db.query("UPDATE tasks SET status='completed' WHERE id=$1",[row.id]);await service.verify(project,{taskId:row.id},signal);
      if(source===declaration.sources[0])assert.match(await projectCompletionProblem(db,project.id),/交付核验/);
    }
    assert.equal(await projectCompletionProblem(db,project.id),null);await db.query("UPDATE tasks SET status='completed' WHERE id=$1",[project.id]);
    const manifest=await (await auth(base+`/api/a2a/tasks/${project.id}/project-output`)).json();assert.equal(manifest.drawings.length,2);
    assert.equal(new Set(manifest.drawings.map(drawing=>drawing.result)).size,2);
    assert.ok(manifest.files.some(file=>file.sha256===second.sha256&&file.bytes===20*1024*1024+1),'original snapshots retain the input capacity above the business-result limit');
    for(const drawing of manifest.drawings){const file=manifest.files.find(item=>item.path===drawing.result);const json=await (await auth(base+'/api/a2a/files/'+file.fileId)).json();assert.equal(json.sourceId,drawing.sourceId);}
  });
});
