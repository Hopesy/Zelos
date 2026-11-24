import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,relative} from 'node:path';
import {randomUUID} from 'node:crypto';
import {activityProjection} from '../dist/a2a-activity.js';

test('activity projection bounds summaries, removes credentials and media, and retains native metrics',()=>{
  const event=(type,data)=>activityProjection({event_id:'9007199254740993',sequence:'9007199254740994',task_id:'task',type,created:new Date(0),data},['model-private','env-private']);
  const input={command:'run model-private env-private',refresh_token:'refresh-private',nested:{headers:{'X-Private':'header-private'}},image:{type:'image',data:'image-private'},audio:{type:'audio',data:'audio-private'},body:'x'.repeat(4000)};
  const item=event('tool_start',{id:'call',runId:'run',input:{text:JSON.stringify(input)}});
  assert.equal(item.eventId,'9007199254740993');assert.equal(item.callId,'call');assert.equal(item.input.truncated,true);
  assert.ok(item.input.text.length<=2000);assert.doesNotMatch(JSON.stringify(item),/model-private|env-private|refresh-private|header-private|image-private|audio-private/);
  const metric=event('model_request',{requestId:'request',runId:'run',input:{source:'pi-sdk-estimate',categories:{system:100,history:200,images:30},estimatedTokens:330,prompt:'hidden-prompt'},usage:{source:'provider-reported',input:3,cacheRead:5,cacheHitRatio:0.625},timing:{firstContentMs:7}});
  assert.equal(metric.request.input.estimatedTokens,330);assert.equal(metric.request.usage.cacheRead,5);assert.equal(metric.request.timing.firstContentMs,7);assert.doesNotMatch(JSON.stringify(metric),/hidden-prompt/);
  const compact=event('agent_compaction',{tokensBefore:8000,estimatedTokensAfter:1200,summary:'private-context',success:true,durationMs:20});
  assert.equal(compact.compaction.tokensBefore,8000);assert.equal(compact.compaction.estimatedTokensAfter,1200);assert.doesNotMatch(JSON.stringify(compact),/private-context/);
  assert.equal(event('state',{status:'completed',error:null}).error,undefined,'successful state retains its success styling');
  const retry=event('agent_retry',{attempt:2,maxAttempts:2,delayMs:2000,error:'Connection error. api_key=model-private',messageId:'retry-message'});
  assert.deepEqual(retry.retry,{attempt:2,maxAttempts:2,delayMs:2000,messageId:'retry-message'});
  assert.match(retry.error.text,/Connection error/);assert.doesNotMatch(JSON.stringify(retry),/model-private/);
});

test('authenticated persistent A2A activity feed',async t=>{
  const root=await mkdtemp(join(tmpdir(),'zelos-activity-'));
  Object.assign(process.env,{DATA_DIR:join(root,'data'),ZELOS_HOME:join(root,'home'),HOME:root,USERPROFILE:root,DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',PI_OFFLINE:'1',AGENT_MODEL:'fixture',AGENT_API_KEY:'model-private',AGENT_BASE_URL:'http://127.0.0.1:1/v1'});
  const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js'),{TasksService}=await import('../dist/tasks.js'),{McpService}=await import('../dist/mcp.js'),
    {SandboxService}=await import('../dist/sandbox.js'),{WorkspacesService}=await import('../dist/workspaces.js'),{PluginPackages}=await import('../dist/plugin-packages.js');
  for(const Type of [SandboxService,WorkspacesService,PluginPackages])t.mock.method(Type.prototype,'onApplicationBootstrap',async()=>{});
  t.mock.method(McpService.prototype,'recoverContainers',async()=>{});
  let app,db,tasks,http,base;
  const start=async()=>{app=await createApp(true,{headless:true});app.useLogger(['error']);await app.listen(0,'127.0.0.1');base=await app.getUrl();db=app.get(Database);tasks=app.get(TasksService);http=app.getHttpAdapter().getInstance();};
  const api=async(method,url,payload,headers={})=>{const r=await http.inject({method,url,payload,headers});return {status:r.statusCode,data:r.json(),cookies:r.cookies};};
  const register=async name=>{const user=await api('POST','/api/auth/register',{name,email:name+'@activity.test',password:'Activity-fixture-2026!'});assert.equal(user.status,201);
    const cookie=user.cookies.map(c=>c.name+'='+c.value).join('; '),token=await api('POST','/api/a2a/credentials',{name,permissionMode:'full'},{cookie});
    return {owner:user.data.id,cookie,token:token.data.token,credential:token.data.id};};
  const make=async(user,parent,coordination)=>{const id=randomUUID();await db.query("INSERT INTO tasks(id,owner_id,title,prompt,status,parent_task_id,coordination_id) VALUES($1,$2,'Activity','Fixture','completed',$3,$4)",[id,user.owner,parent||null,coordination||id]);return id;};
  const link=async(user,id)=>db.query('INSERT INTO a2a_tasks(task_id,owner_id,credential_id,context_id,request) VALUES($1,$2,$3,$4,$5)',[id,user.owner,user.credential,randomUUID(),JSON.stringify({executionMode:'project'})]);
  let a,b,id,child,other,next,eventIds;
  const feed=async(user,query='',task=id)=>{
    const r=await fetch(`${base}/api/a2a/tasks/${task}/activity${query}`,{headers:{authorization:'Bearer '+user.token}});
    return {status:r.status,data:await r.json(),cache:r.headers.get('cache-control')};
  };
  try{
    await start();a=await register('terminal');b=await register('trace');id=await make(a);await link(a,id);child=await make(a,id,id);other=await make(b);await link(b,other);
    await t.test('account and root membership checks precede history access',async()=>{
      const foreign=await make(b,id,id),wrongRun=await make(a,id,randomUUID()),unrelated=await make(a);
      for(const task of [foreign,wrongRun,unrelated])await tasks.event(task,'tool_start',{id:'hidden',name:'hidden'});
      assert.equal((await feed(b,'',id)).status,404);assert.equal((await feed(a,'',child)).status,404);
      assert.equal((await api('GET',`/api/a2a/tasks/${id}/activity`,undefined,{cookie:a.cookie})).status,401);
      const r=await feed(a);assert.equal(r.status,200);assert.deepEqual(r.data.items,[]);assert.match(r.cache,/no-store/);
    });
    await t.test('paging includes parent and child tool identities, receipts and native observations',async()=>{
      const rows=[];
      rows.push(await tasks.event(id,'tool_start',{id:'parent-call',runId:'parent-run',name:'read',input:{text:'{"path":"drawing.pdf","password":"private-value"}'}}));
      rows.push(await tasks.event(child,'tool_start',{id:'child-call',parentToolCallId:'parent-call',runId:'child-run',name:'mcp_echo',input:{text:'model-private'}}));
      rows.push(await tasks.event(child,'tool_receipt',{key:'mcp_echo:child-call',callId:'child-call',runId:'child-run',name:'mcp_echo',status:'started',result:'private-result'}));
      rows.push(await tasks.event(child,'tool_end',{id:'child-call',runId:'child-run',name:'mcp_echo',durationMs:42,error:true,output:{text:'Bearer private-token'}}));
      rows.push(await tasks.event(id,'model_request',{requestId:'request',runId:'parent-run',input:{categories:{system:1,images:2},estimatedTokens:3},usage:{cacheRead:7},timing:{firstContentMs:5}}));
      rows.push(await tasks.event(id,'agent_compaction',{runId:'parent-run',tokensBefore:8000,estimatedTokensAfter:900,success:true}));
      await tasks.event(id,'message_patch',{role:'assistant',text:'private-reasoning'});
      eventIds=rows.map(r=>String(r.id));
      const first=await feed(a,'?limit=2');assert.equal(first.status,200,JSON.stringify(first.data));assert.equal(first.data.items.length,2);assert.equal(first.data.hasMore,true);
      assert.equal(first.data.items[1].taskId,child);assert.equal(first.data.items[1].parentTaskId,id);assert.equal(first.data.items[1].callId,'child-call');assert.equal(first.data.items[1].parentCallId,'parent-call');
      assert.deepEqual((await feed(a,'?limit=2')).data,first.data,'replaying a cursor returns the same page');
      const second=await feed(a,'?limit=2&after='+first.data.nextCursor),third=await feed(a,'?limit=2&after='+second.data.nextCursor);
      assert.equal(second.data.items[0].receipt.status,'started');assert.equal(second.data.items[1].durationMs,42);assert.equal(second.data.items[1].error,true);
      assert.equal(third.data.items[0].request.usage.cacheRead,7);assert.equal(third.data.items[1].compaction.estimatedTokensAfter,900);assert.equal(third.data.hasMore,false);
      assert.deepEqual([...first.data.items,...second.data.items,...third.data.items].map(x=>x.eventId),eventIds);
      assert.doesNotMatch(JSON.stringify([first,second,third]),/private-value|model-private|private-token|private-result|private-reasoning/);next=third.data.nextCursor;
    });
    await t.test('model retry reason and delay enter the authenticated feed',async()=>{
      const row=await tasks.event(id,'agent_retry',{attempt:1,maxAttempts:2,delayMs:1000,error:'terminated model-private'});
      const page=await feed(a,'?after='+next);assert.deepEqual(page.data.items.map(item=>item.eventId),[String(row.id)]);
      assert.equal(page.data.items[0].retry.delayMs,1000);assert.match(page.data.items[0].error.text,/terminated/);
      assert.doesNotMatch(JSON.stringify(page),/model-private/);next=page.data.nextCursor;
    });
    await t.test('late lower event IDs and concurrent observers have stable persisted positions',async()=>{
      // Reserve a lower event ID, expose a newer committed event, then materialise
      // the earlier event. This is the visibility order possible in concurrent PG transactions.
      const reserved=await tasks.event(id,'fixture_reserved',{}),newer=await tasks.event(id,'tool_end',{id:'newer',name:'read'});
      const before=await feed(a,'?after='+next);assert.deepEqual(before.data.items.map(x=>x.eventId),[String(newer.id)]);
      await db.query("UPDATE events SET type='tool_end',data=$2 WHERE id=$1",[reserved.id,JSON.stringify({id:'late',name:'read'})]);
      const [left,right]=await Promise.all([feed(a,'?after='+before.data.nextCursor),feed(a,'?after='+before.data.nextCursor)]);
      assert.deepEqual(left.data,right.data);assert.deepEqual(left.data.items.map(x=>x.eventId),[String(reserved.id)]);next=left.data.nextCursor;
      assert.equal((await feed(a,'?after='+next)).data.items.length,0);
      for(const query of ['?limit=0','?limit=201','?limit=1.5','?limit=1&limit=2','?after=bad','?after='])assert.equal((await feed(a,query)).status,400,query);
      assert.equal((await feed(b,'?after='+next,other)).status,400);
    });
    await t.test('restart, completed-task late receipts and credential revocation',async()=>{
      await app.close();await start();
      assert.equal((await feed(a,'?after='+next)).data.items.length,0);
      const receipt=await tasks.event(child,'tool_receipt',{key:'mcp_echo:child-call',callId:'child-call',runId:'child-run',status:'resolved',resolution:{outcome:'applied',note:'checked'}});
      const late=await feed(a,'?after='+next);assert.equal(late.data.items[0].eventId,String(receipt.id));assert.equal(late.data.items[0].receipt.resolution.outcome,'applied');next=late.data.nextCursor;
      const rows=await db.rows('SELECT sequence::text AS sequence,event_id::text AS event_id FROM a2a_activity WHERE root_task_id=$1 ORDER BY sequence',[id]);assert.equal(new Set(rows.map(r=>r.event_id)).size,rows.length);
      assert.equal((await api('DELETE','/api/a2a/credentials/'+a.credential,undefined,{cookie:a.cookie})).status,200);
      assert.equal((await feed(a,'?after='+next)).status,401);
    });
    await t.test('backup and restore preserve cursor mapping while issuing fresh credentials',async()=>{
      await app.close();app=undefined;
      const {createBackup,inspectBackup,restoreBackup}=await import('../dist/backup.js');
      const bytes=await createBackup(join(root,'data'),'','Activity-backup-2026'),bundle=await inspectBackup(bytes,'Activity-backup-2026');
      assert.ok(bundle.rows.a2a_activity.length>0);
      process.env.DATA_DIR=join(root,'restored');await restoreBackup(bytes,'Activity-backup-2026',process.env.DATA_DIR,'');await start();
      const {A2AAuth}=await import('../dist/a2a-auth.js');a.token=(await app.get(A2AAuth).create(a.owner,'restored','full')).token;
      assert.equal((await feed(a,'?after='+next)).data.items.length,0);
      const event=await tasks.event(id,'state',{status:'completed'});assert.equal((await feed(a,'?after='+next)).data.items[0].eventId,String(event.id));
    });
  }finally{await app?.close();assert.ok(relative(resolve(tmpdir()),resolve(root)).startsWith('zelos-activity-'));await rm(root,{recursive:true,force:true,maxRetries:3});}
});
