import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,relative,isAbsolute} from 'node:path';
import {randomUUID} from 'node:crypto';
import JSZip from 'jszip';
import {createCanvas} from '@napi-rs/canvas';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {SendMessageRequest} from '@a2a-js/sdk';
import {answerTitleRequest} from './helpers/model-title-fixture.mjs';

test('actual Pi sessions coordinate whole originals and publish caller output through the existing tool pipeline',{timeout:120000},async t=>{
  const root=await mkdtemp(join(tmpdir(),'zelos-caller-pi-'));let db,app,originals=[],bundles=[],parentId;
  const calls=[],errors=[];
  const model=createServer(async(req,res)=>{
    try{
      let raw='';for await(const chunk of req)raw+=chunk;const body=JSON.parse(raw);if(answerTitleRequest(body,res))return;
      const messages=JSON.stringify(body.messages),isParent=body.messages.some(message=>message.role==='user'&&JSON.stringify(message.content).includes('CALLER_PARENT:'));
      const child=isParent?null:messages.match(/CALLER_CHILD_([ab])/),finished=body.messages.some(message=>message.role==='assistant'&&message.tool_calls?.some(call=>call.function.name==='finish_task'));
      let name,args;
      if(!finished&&child){
        const index=child[1]==='a'?0:1,source=originals[index],bundle=bundles[index],written=body.messages.some(message=>message.role==='assistant'&&message.tool_calls?.some(call=>call.function.name==='write'));
        const reads=body.messages.filter(message=>message.role==='assistant').flatMap(message=>message.tool_calls||[]).filter(call=>call.function.name==='read').length;
        if(reads===0){assert.ok(!body.messages.some(message=>JSON.stringify(message.content).includes('image_url')),'bundle images are loaded on demand');name='read';args={path:`input/bundles/${bundle.fileId}/pages/120.txt`};}
        else if(reads===1){assert.match(messages,new RegExp('evidence-'+index+'-120'));name='read';args={path:`input/bundles/${bundle.fileId}/overview.png`};}
        else if(!written){assert.ok(messages.includes('image_url'),'Pi read returns an image to the native provider');name='write';args={path:'deliverables/caller-result.json',content:JSON.stringify({schemaVersion:'zelos.caller-output.v1',sourceId:'sha256:'+source.content_hash,
          scope:{kind:'pdf',pageCount:source.pageCount},data:{pages:Array.from({length:source.pageCount},(_,n)=>n+1)},attachments:[]})};}
        else{name='finish_task';args={outcome:'completed',summary:'Complete original delivered',checks:[{label:'Caller JSON',passed:true,evidence:'deliverables/caller-result.json'}]};}
      }else if(!finished){
        const parent=await db.one('SELECT * FROM tasks WHERE id=$1',[parentId]);
        const children=await db.rows('SELECT * FROM tasks WHERE parent_task_id=$1',[parentId]);
        if(!parent.project_sources){name='register_project_sources';args={sources:[...originals.map(file=>({fileId:file.id,disposition:'process'})),...bundles.map(file=>({fileId:file.fileId,disposition:'reference',reason:'Converted evidence for the complete original'}))]};}
        else if(!children.length){
          const previous=calls.filter(call=>call.name==='spawn_agents').length;
          if(previous)assert.match(messages,/交付.*readOnly/,'the provider receives actionable rejection through the native tool result');
          name='spawn_agents';args={mode:'parallel',tasks:originals.map((file,index)=>({title:'Whole original '+index,prompt:`CALLER_CHILD_${index?'b':'a'}: Write the caller-result.json for this whole original and finish.`,
            workspace:'isolated',sourceId:'sha256:'+file.content_hash,inputFileIds:[file.id,bundles[index].fileId],...(previous===0&&index===1?{readOnly:true}:{})}))};
        }
        else if(children.some(row=>row.status!=='completed')){name='wait_for_agents';args={timeoutMs:1000};}
        else {const pending=children.find(row=>row.project_delivery?.deliveryStatus!=='verified');
          if(pending){name='verify_project_delivery';args={taskId:pending.id};}
          else{name='finish_task';args={outcome:'completed',summary:'Two complete originals verified',checks:[{label:'Whole originals',passed:true,evidence:'Both children passed host verification'}]};}}
      }
      if(name){calls.push({name,args});if(calls.length>45)throw Error('Unexpected repeated tool calls: '+JSON.stringify(calls.slice(-6)));}
      const delta=name?{role:'assistant',tool_calls:[{index:0,id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}}]}:{role:'assistant',content:'Caller project delivery complete'};
      res.writeHead(200,{'content-type':'text/event-stream'});res.end('data: '+JSON.stringify({id:randomUUID(),object:'chat.completion.chunk',created:1,model:body.model,
        choices:[{index:0,delta,finish_reason:name?'tool_calls':'stop'}]})+'\n\ndata: [DONE]\n\n');
    }catch(error){errors.push(error.message);res.writeHead(500);res.end(error.message);}
  });
  await new Promise(ok=>model.listen(0,'127.0.0.1',ok));
  t.after(async()=>{await app?.close();model.closeAllConnections();await new Promise(ok=>model.close(ok));
    const rel=relative(resolve(tmpdir()),resolve(root));assert.ok(rel.startsWith('zelos-caller-pi-')&&!isAbsolute(rel)&&!rel.includes('..'));await rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});});
  Object.assign(process.env,{DATA_DIR:join(root,'data'),ZELOS_HOME:join(root,'home'),HOME:root,USERPROFILE:root,DATABASE_URL:'',NODE_ENV:'test',PI_OFFLINE:'1',
    ZELOS_IMAGE_PROFILE:'core',AGENT_MODEL:'fixture',AGENT_API_KEY:'fixture',AGENT_BASE_URL:`http://127.0.0.1:${model.address().port}/v1`,AGENT_CONCURRENCY:'3'});
  await import('./helpers/no-container-bootstrap.mjs');
  const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js'),{TasksService}=await import('../dist/tasks.js');
  const {ServiceAccounts}=await import('../dist/service-accounts.js'),{A2AService}=await import('../dist/a2a-service.js');
  app=await createApp(true,{headless:true});db=app.get(Database);const tasks=app.get(TasksService),a2a=app.get(A2AService);let identity;
  await new ServiceAccounts(db).ensure('xdterminal-service',async value=>{identity=value;},'full');
  const context={tenant:'',state:new Map([['principal',{id:identity.credential.id,owner_id:identity.ownerId,permission_mode:'full'}]])};
  originals=await Promise.all(['a','b'].map(async(letter,index)=>({...await a2a.upload(identity.ownerId,'same-name.pdf',Buffer.from('protocol original '+letter)),pageCount:index?2:3})));
  const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
  for(let index=0;index<2;index++){
    const zip=new JSZip(),payload=Array.from({length:120},(_,n)=>({path:`pages/${n+1}.txt`,bytes:Buffer.from(`evidence-${index}-${n+1}`)}));
    payload.push({path:'overview.png',bytes:createCanvas(24,24).toBuffer('image/png')});
    for(const file of payload)zip.file(file.path,file.bytes,{createFolders:false});
    const manifest=Buffer.from(JSON.stringify({schemaVersion:'zelos.input-bundle.v1',files:payload.map(file=>({path:file.path,bytes:file.bytes.length,sha256:digest(file.bytes)}))}));
    zip.file('bundle-manifest.json',manifest);const bytes=await zip.generateAsync({type:'nodebuffer'}),uploaded=await a2a.upload(identity.ownerId,'evidence.zip',bytes);
    bundles.push({fileId:uploaded.id,sha256:digest(bytes),manifestSha256:digest(manifest)});
  }
  const submitted=await a2a.sendMessage(SendMessageRequest.fromJSON({message:{messageId:randomUUID(),role:'ROLE_USER',parts:[{text:'CALLER_PARENT: Coordinate two whole originals and verify each delivery.'},
    {data:{type:'zelos.task.v1',executionMode:'project',fileIds:[...originals.map(file=>file.id),...bundles.map(file=>file.fileId)],inputBundles:bundles,projectDelivery:{format:'zelos.caller-output.v1',
      sources:originals.map(file=>({fileId:file.id,sha256:file.content_hash,kind:'pdf',pageCount:file.pageCount})),
      resultSchema:{type:'object',required:['pages'],properties:{pages:{type:'array',minItems:2,maxItems:3,items:{type:'integer'},uniqueItems:true}},additionalProperties:false}}}}]},configuration:{returnImmediately:true}}),context);
  parentId=submitted.id;tasks.startQueue();let result;
  for(let n=0;n<900;n++){
    result=await db.one('SELECT * FROM tasks WHERE id=$1',[parentId]);
    if(['completed','failed','blocked','cancelled','interrupted'].includes(result.status))break;
    await delay(100);
  }
  assert.deepEqual(errors,[]);assert.equal(result.status,'completed',JSON.stringify({status:result.status,error:result.error,calls:calls.slice(-8)}));
  const children=await db.rows('SELECT * FROM tasks WHERE parent_task_id=$1',[parentId]);assert.equal(children.length,2);
  assert.ok(children.every(row=>row.permission_mode==='full'));
  assert.equal(calls.filter(call=>call.name==='spawn_agents').length,2,'one rejected batch followed by one corrected batch');
  const rejected=await db.rows("SELECT data FROM events WHERE task_id=$1 AND type='tool_end' AND data->>'name'='spawn_agents'",[parentId]);
  assert.equal(rejected.filter(row=>row.data.error).length,1);
  assert.ok(children.every(row=>row.prompt.includes('"resultSchema"')&&row.prompt.includes('zelos.caller-output.v1')));
  assert.deepEqual(children.map(row=>row.project_delivery.scope.pageCount).sort(),[2,3]);assert.equal(new Set(children.map(row=>row.subtask_spec.sourceId)).size,2);
  for(const row of [result,...children]){assert.ok(row.session_path);assert.match(await readFile(row.session_path,'utf8'),/tool/);}
  const receipts=await db.rows("SELECT data FROM events WHERE task_id=ANY($1::text[]) AND type='tool_receipt'",[[parentId,...children.map(row=>row.id)]]);
  for(const name of ['register_project_sources','spawn_agents','write','verify_project_delivery'])assert.ok(receipts.some(row=>row.data.name===name&&row.data.status==='completed'),name);
  assert.equal(calls.filter(call=>call.name==='read').length,4,'each native child reads its own text and image evidence');
  for(const row of [result,...children])assert.equal(row.agent_state.outcome,'completed','finish_task persists its outcome through the host execution state');
  const output=await tasks.projectOutput(identity.ownerId,parentId);assert.equal(output.deliveryStatus,'complete');assert.equal(output.drawings.length,2);
  assert.ok(output.drawings.every(row=>row.format==='zelos.caller-output.v1'));assert.equal(output.recognitionAccuracyVerified,false);
});
