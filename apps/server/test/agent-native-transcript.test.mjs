import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { recoverNativeTranscript,recoverNativeMedia,nativeImageFile } from '../dist/agent-native-transcript.js';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import { NativeUsageLedger } from '../dist/agent-native-usage.js';
import { AgentInputs } from '../dist/agent-inputs.js';

const usage={input:100,output:10,cacheRead:40,cacheWrite:0,totalTokens:150,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}};
const assistant=(text,extra={})=>({role:'assistant',content:[{type:'text',text}],api:'openai-completions',provider:'zelos',model:'fixture',stopReason:'stop',timestamp:Date.now(),usage,...extra});

test('visible custom images recover idempotently and reuse verified imported assets without exposing hidden messages',async()=>{
 const pg=new PGlite(),root=await mkdtemp(join(tmpdir(),'zelos-media-recovery-'));
 try{
  await pg.exec('CREATE TABLE events(id bigserial PRIMARY KEY,task_id text,type text,data jsonb,created timestamptz DEFAULT now()); CREATE TABLE files(id text,task_id text,owner_id text,name text,path text,content_hash text,created timestamptz DEFAULT now());');
  const db={query:(sql,args)=>pg.query(sql,args),rows:async(sql,args)=>(await pg.query(sql,args)).rows,one:async(sql,args)=>(await pg.query(sql,args)).rows[0]};
  let writes=0;const task={id:'task',owner_id:'owner'},files={put:async(owner,name,bytes)=>{writes++;const file={id:randomUUID(),task_id:task.id,owner_id:owner,name,path:join(root,randomUUID()),content_hash:createHash('sha256').update(bytes).digest('hex')};await writeFile(file.path,bytes);await pg.query('INSERT INTO files(id,task_id,owner_id,name,path,content_hash) VALUES($1,$2,$3,$4,$5,$6)',Object.values(file));return file;}};
  const manager=SessionManager.inMemory(root),part={type:'image',mimeType:'image/png',data:Buffer.from('durable-image').toString('base64')};
  manager.appendCustomMessageEntry('hidden',[part],false);manager.appendCustomMessageEntry('visible',[part],true);
  await recoverNativeMedia(db,files,task,manager,[]);await recoverNativeMedia(db,files,task,manager,[]);
  assert.equal(writes,1);assert.equal((await db.rows('SELECT * FROM events')).length,1);
  const saved=await db.one('SELECT * FROM files');await pg.query('UPDATE files SET name=$1 WHERE id=$2',['imported-image.png',saved.id]);
  assert.equal((await nativeImageFile(db,files,task,'different-message',0,part,saved.id)).id,saved.id);assert.equal(writes,1);
  await writeFile(saved.path,'corrupt');await nativeImageFile(db,files,task,'different-message',0,part,saved.id);assert.equal(writes,2);
 }finally{await pg.close();await rm(root,{recursive:true,force:true});}
});

test('native commit recovers missing frames, input links and tool results without replay or public secrets',async()=>{
  const pg=new PGlite();
  await pg.exec('CREATE TABLE messages(id text PRIMARY KEY,task_id text,role text,content text,created timestamptz); CREATE TABLE events(id bigserial PRIMARY KEY,task_id text,type text,data jsonb,created timestamptz DEFAULT now());');
  const db={rows:async(sql,args)=>(await pg.query(sql,args)).rows,transaction:fn=>pg.transaction(fn)};
  const manager=SessionManager.inMemory(process.cwd()),runId=randomUUID(),messageId=randomUUID(),userId=randomUUID();
  try{
    manager.appendCustomEntry('zelos:run',{taskId:'task',runId});
    manager.appendMessage({role:'user',content:'Original input',timestamp:Date.now(),zelosPresentation:{taskId:'task',runId,messageId:userId}});
    manager.appendMessage({role:'user',content:'Internal continuation',timestamp:Date.now(),zelosContinuation:true});
    manager.appendCustomMessageEntry('hidden','PRIVATE_STATE',false);
    manager.appendMessage(assistant('',{stopReason:'toolUse',zelosPresentation:{taskId:'task',runId,messageId},content:[
      {type:'thinking',thinking:'Kept reasoning',signature:'PRIVATE_SIGNATURE'},
      {type:'thinking',thinking:'PRIVATE_REDACTED',redacted:true},
      {type:'text',text:'secret-value completed'},
      {type:'toolCall',id:'call',name:'read',arguments:{path:'result.txt'}},
    ]}));
    manager.appendMessage({role:'toolResult',toolCallId:'call',toolName:'read',content:[{type:'text',text:'Recorded result'}],isError:false,timestamp:Date.now()});
    await pg.query("INSERT INTO events(task_id,type,data) VALUES('task','message_frame',$1)",[JSON.stringify({id:messageId,runId,version:3,final:false,blocks:[{index:0,type:'text',text:'partial'}]})]);
    const before=JSON.stringify(manager.getEntries());
    await recoverNativeTranscript(db,'task',manager,['secret-value']);
    const first=await db.rows("SELECT * FROM events WHERE task_id='task' ORDER BY id");
    const frame=first.filter(event=>event.type==='message_frame').at(-1).data;
    assert.equal(frame.id,messageId);assert.equal(frame.version,4);assert.equal(frame.final,true);assert.equal(frame.runId,runId);
    assert.match(JSON.stringify(frame),/Kept reasoning/);assert.match(JSON.stringify(first),/Recorded result/);
    assert.doesNotMatch(JSON.stringify(first),/PRIVATE_STATE|PRIVATE_SIGNATURE|PRIVATE_REDACTED|secret-value|Internal continuation/);
    const recoveredRows=await db.rows("SELECT * FROM messages WHERE task_id='task'");assert.equal(recoveredRows.length,2);assert.ok(recoveredRows.some(row=>row.role==='assistant'&&row.content.includes('completed')));
    assert.equal(first.filter(event=>event.type==='message_link').length,2);
    await recoverNativeTranscript(db,'task',manager,['secret-value']);
    assert.equal((await db.rows("SELECT * FROM events WHERE task_id='task'")).length,first.length,'idempotent replay');
    assert.equal(JSON.stringify(manager.getEntries()),before,'no native edits or tool replay');
    await recoverNativeTranscript(db,'imported-task',manager,[]);
    assert.equal((await db.rows("SELECT * FROM events WHERE task_id='imported-task'")).length,0,'import cannot impersonate an old task');
  }finally{await pg.close();}
});

test('response and summary usage recover once with original prices and dates; legacy and imported replies do not bill again',async()=>{
  const manager=SessionManager.inMemory(process.cwd()),recorded=new Map();
  const ledger=new NativeUsageLedger({recordedIds:async()=>new Set(recorded.keys()),record:async(owner,task,tokens,options)=>{if(!recorded.has(options.id))recorded.set(options.id,{owner,task,tokens,options});}},'owner','task');
  manager.appendCustomEntry('zelos:usage-pricing',{owner:'owner',task:'task',model:'fixture',provider:'openai-completions'});
  manager.appendMessage(assistant('Legacy already billed'));
  const pricing={source:'custom',currency:'USD',rates:{input:1,output:2,cacheRead:0.1,cacheWrite:1}};
  ledger.begin(manager,{model:'fixture',provider:'openai-completions',pricing});
  const id=manager.appendMessage(assistant('Persisted before database acknowledgement',{zelosBilling:{taskId:'task',pricing}}));
  manager.appendUsage('compaction','zelos','fixture',usage,JSON.stringify({pricing}));
  manager.appendUsage('workspace-hook','zelos','fixture',usage,JSON.stringify({pricing}));
  manager.appendCustomEntry('zelos:usage-pricing',{owner:'someone',task:'other',model:'fixture',provider:'openai-completions',version:2});
  manager.appendMessage(assistant('Foreign history'));
  await ledger.recover(manager);await ledger.recover(manager);
  assert.equal(recorded.size,3);
  assert.deepEqual(recorded.get(`native:task:${id}`).options.pricing,pricing);
  assert.equal(recorded.get(`native:task:${id}`).options.created,manager.getEntry(id).timestamp);
  assert.deepEqual([...recorded.values()].map(row=>row.options.purpose),['response','compaction','workspace-hook']);
});

test('custom and compacted inputs keep their native entry receipt; summaries defer new queue input',async()=>{
  const manager=SessionManager.inMemory(process.cwd()),events=[];
  const db={query:async(_sql,args)=>{events.push(JSON.parse(args[1]));return{rows:[]};},rows:async()=>[]};
  const session={sessionManager:manager,messages:[],isCompacting:false,
    sendCustomMessage:async message=>manager.appendCustomMessageEntry(message.customType,message.content,message.display,message.details),
    prompt:async()=>{},clearQueue:()=>{},isIdle:true};
  const inputs=new AgentInputs(db,'task',session),key=randomUUID();
  const result=await inputs.deliver({key,version:2,text:'',images:[],native:{kind:'custom',content:{customType:'notice',content:'Hidden event',display:false},options:{triggerTurn:true}}},false);
  assert.equal(result.handled,false);assert.equal(events[0].entryId,manager.getEntries()[0].id);
  assert.equal(events[0].handled,false);assert.equal(manager.getEntries().length,1,'no false handled receipt after compaction');
  session.isCompacting=true;assert.equal(await inputs.offer(true),false);
});

test('native nextTurn context is staged once across warm leases and acknowledged only after persistence',async()=>{
  const manager=SessionManager.inMemory(process.cwd()),staged=[],receipts=[];
  const input={key:randomUUID(),prompt:'Deferred context',mode:'followUp',native:{kind:'custom',content:{customType:'next',content:'NEXT_CONTEXT',display:false},options:{deliverAs:'nextTurn'}}};
  const db={rows:async()=>[{data:input}],query:async(_sql,args)=>{receipts.push(JSON.parse(args[1]));return{rows:[]};}};
  const session={sessionManager:manager,messages:[],isIdle:true,_pendingNextTurnMessages:[],clearQueue:()=>{},sendCustomMessage:async function(message){staged.push(message);this._pendingNextTurnMessages.push(message);}};
  const inputs=new AgentInputs(db,'task',session);
  assert.equal(await inputs.next(),undefined);assert.equal(staged.length,1);assert.equal(receipts.length,0);
  inputs.dispose();const next=new AgentInputs(db,'task',session);
  assert.equal(session._pendingNextTurnMessages.length,0,'dispose releases unconsumed native copies back to the durable outbox');
  assert.equal(await next.next(),undefined);await next.offer(true);assert.equal(staged.length,2);assert.equal(session._pendingNextTurnMessages.length,1,'reusing an idle SDK session must not duplicate pending nextTurn context');
  assert.equal(receipts.length,0,'in-memory queue is not a receipt');
  const restarted={...session,sendCustomMessage:async message=>{staged.push(message);}};
  assert.equal(await new AgentInputs(db,'task',restarted).next(),undefined);
  assert.equal(staged.length,3,'a new SDK instance reconstructs undelivered nextTurn context');
});
