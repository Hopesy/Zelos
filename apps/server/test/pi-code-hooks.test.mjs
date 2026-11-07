import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {Type} from 'typebox';
import {createAssistantMessageEventStream,getCurrentTools} from '@earendil-works/pi-ai';
import {emptyExecutionSettings,hooksSchema,mergeExecutionSettings,executionSettingsVersion,hookMatches,executionContext} from '../dist/workspace-execution-settings.js';
import {httpHook,cloudHttpHook,runWorkspaceHooks,cloudHookCode} from '../dist/workspace-hooks.js';
import {modelHookRunner} from '../dist/workspace-hook-model.js';
import {attachWorkspaceHooks} from '../dist/agent-workspace-hooks.js';
import {AgentExecution} from '../dist/agent-execution.js';
import {agentPolicy} from '../dist/agent-policy.js';

const location={event:'PreToolUse',source:'.claude/settings.json'};
const input={tool_name:'Bash',zelos_tool_name:'bash',tool_input:{command:'git status'}};
const hookSettings=hooks=>({...emptyExecutionSettings(),hooks});
const usage={input:2,output:3,cacheRead:0,cacheWrite:0,totalTokens:5,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}};
const model={id:'fixture',provider:'tenant',api:'openai-completions',name:'Fixture',reasoning:false,input:['text'],contextWindow:8192,maxTokens:1024,cost:usage.cost};
const message=(content,stopReason='stop')=>({role:'assistant',content,api:model.api,provider:model.provider,model:model.id,usage,stopReason,timestamp:Date.now()});
function harness(settings,extra={}){
 const events=[],receipts=new Map(),task={id:'task',owner_id:'owner',workspace_id:'workspace',permission_mode:'full',...extra};
 const db={query:async()=>({rows:[]}),rows:async()=>[],one:async(sql,args)=>sql.includes("type='tool_receipt'")&&sql.includes("data->>'key'=$2")?receipts.get(args[1]):null};
 const emit=async(type,data)=>{events.push({type,data});if(type==='tool_receipt')receipts.set(data.key,{data});};
 const execution=new AgentExecution(db,task,agentPolicy({}),emit,()=>{});execution.workspaceSettings=settings;execution.workspaceCwd='/work';
 return {execution,events,task,emit};
}

test('four hook schemas preserve scope and identity, pi-code matcher supports aliases and conditions',()=>{
 const hooks=[{...location,type:'command',command:'check',async:true},{...location,type:'http',url:'https://check.example/hooks',headers:{Authorization:'one'},allowedEnvVars:['TOKEN']},{...location,type:'prompt',prompt:'judge'},{...location,type:'agent',prompt:'inspect'}];
 assert.equal(hooksSchema.parse({PreToolUse:[{hooks:hooks.map(({event,source,...hook})=>hook)}]}).PreToolUse[0].hooks.length,4);
 assert.equal(hooksSchema.safeParse({Stop:[{hooks:[{type:'prompt',prompt:'x',async:true}]}]}).success,false);
 const low={...hookSettings(hooks),env:{LAYER:'personal'},permissions:{deny:['Read(.env)']},hookPolicy:{disableAllHooks:true}};
 const high={...hookSettings([{...hooks[1],headers:{Authorization:'two'}},hooks[0]]),env:{LAYER:'local'},permissions:{allow:['Read']},hookPolicy:{disableAllHooks:false,allowedHttpHookUrls:[]}};
 const merged=mergeExecutionSettings(low,high);
 assert.equal(merged.hooks.length,5);assert.equal(merged.env.LAYER,'local');assert.deepEqual(merged.permissions.deny,['Read(.env)']);assert.equal(merged.hookPolicy.disableAllHooks,false);
 assert.notEqual(executionSettingsVersion(low),executionSettingsVersion(merged));
 assert.equal(hookMatches({...hooks[0],matcher:'bash',if:'Bash(git *)'},'PreToolUse',input),true);
 assert.equal(hookMatches({...hooks[0],matcher:'Bash',if:'Bash(npm *)'},'PreToolUse',input),false);
});

test('notification and model failure hooks observe events without overriding decisions; elicitation stays gated',async()=>{
 const notification={...location,event:'Notification',matcher:'idle_prompt',type:'command',command:'observe',statusMessage:'记录状态'};
 assert.equal(hookMatches(notification,'Notification',{notification_type:'idle_prompt'}),true);
 assert.equal(hookMatches(notification,'Notification',{notification_type:'permission_prompt'}),false);
 for(const event of ['Notification','StopFailure']){
  const hook={...notification,event,...(event==='StopFailure'?{matcher:undefined}:{})},fixture=harness(hookSettings([hook]));
  const calls=[];const control=attachWorkspaceHooks({...fixture,desktop:true,workspaces:{},devices:{call:async(_owner,request)=>{calls.push(request);return {exitCode:0,stdout:JSON.stringify({continue:false,decision:'block',reason:'observer result',hookSpecificOutput:{additionalContext:'observer context'}}),stderr:''};}}});
  fixture.execution.state.outcome='completed';
  try{
   const output=await fixture.execution.workspaceHooks(event,{notification_type:'idle_prompt'},'finish');
   assert.deepEqual(output,{context:[],warnings:[]});assert.equal(fixture.execution.state.outcome,'completed');assert.equal(calls.length,1);
   assert.equal(fixture.events.filter(item=>item.type==='tool_receipt'&&item.data.status==='completed').length,1);
   assert.match(fixture.events.find(item=>item.type==='tool_start').data.input.text,/记录状态/);
  }finally{await control.close();}
 }
 await assert.rejects(runWorkspaceHooks(hookSettings([{...notification,event:'Elicitation'}]),'Elicitation',{},async()=>{throw Error('must not execute');}),/MCP 交互/);
});

test('HTTP runs with explicit env, bounded output, cancellation and URL policy on both execution paths',async t=>{
 const received=[];
 const server=createServer(async(req,res)=>{let body='';for await(const chunk of req)body+=chunk;received.push({headers:req.headers,body:JSON.parse(body)});
  if(req.url==='/redirect'){res.writeHead(302,{location:'/ok'});res.end();return;}
  if(req.url==='/big'){res.end('x'.repeat(70000));return;}
  res.end(JSON.stringify({hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:'allow'}}));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
 const url=`http://127.0.0.1:${server.address().port}`;
 const hook={...location,type:'http',url:url+'/ok',headers:{Authorization:'Bearer ${TOKEN}','X-Hidden':'$HOST_PRIVATE'},allowedEnvVars:['TOKEN']};
 const result=await httpHook(hook,input,{TOKEN:'tenant-token',HOST_PRIVATE:'host-value'});assert.equal(result.exitCode,0);
 assert.equal(received[0].headers.authorization,'Bearer tenant-token');assert.equal(received[0].headers['x-hidden'],'');assert.deepEqual(received[0].body,input);
 assert.throws(()=>cloudHookCode(hook,input,{}),/command hook/);
 const oldMode=process.env.NODE_ENV,oldLoopback=process.env.ZELOS_TEST_ALLOW_LOOPBACK;process.env.NODE_ENV='test';process.env.ZELOS_TEST_ALLOW_LOOPBACK='true';
 try{assert.equal((await cloudHttpHook(hook,input,{TOKEN:'cloud-token'})).exitCode,0);assert.equal(received.at(-1).headers.authorization,'Bearer cloud-token');}
 finally{for(const [key,value]of Object.entries({NODE_ENV:oldMode,ZELOS_TEST_ALLOW_LOOPBACK:oldLoopback}))if(value===undefined)delete process.env[key];else process.env[key]=value;}
 assert.equal((await httpHook({...hook,url:url+'/redirect'},input,{})).failed,true);
 assert.equal((await httpHook({...hook,url:url+'/big'},input,{})).failed,true);
 const signal=AbortSignal.abort(Error('cancel fixture'));await assert.rejects(httpHook(hook,input,{},signal),/cancel fixture/);
 let calls=0;const blocked=await runWorkspaceHooks({...hookSettings([hook]),hookPolicy:{allowedHttpHookUrls:[]}},'PreToolUse',input,async()=>{calls++;return result;});assert.equal(blocked.decision,'deny');assert.equal(calls,0);
 const disabled=await runWorkspaceHooks({...hookSettings([hook]),hookPolicy:{disableAllHooks:true}},'PreToolUse',input,async()=>{calls++;return result;});assert.deepEqual(disabled,{context:[],warnings:[]});assert.equal(calls,0);
});

test('prompt hooks use each task runtime, preserve literal input and account for usage',async()=>{
 const seen=[],billed=[];
 const make=(tenant,answer)=>modelHookRunner({runtime:()=>({getModel:()=>model,getAvailable:async()=>[model],completeSimple:async(_model,context)=>{seen.push({tenant,context});await new Promise(resolve=>setTimeout(resolve,5));return message([{type:'text',text:JSON.stringify(answer)}]);}}),model:()=>model,tools:()=>[],authorize:async()=>{},usage:async(_model,value)=>billed.push({tenant,value})});
 const hook={...location,type:'prompt',prompt:'Check $ARGUMENTS'},payload={...input,tool_input:{command:'echo $$ $&'}};
 const [a,b]=await Promise.all([make('a',{ok:true})(hook,payload),make('b',{ok:false,reason:'denied'})(hook,payload)]);
 assert.equal(JSON.parse(a.stdout).ok,true);assert.equal(JSON.parse(b.stdout).ok,false);assert.equal(billed.length,2);assert.ok(seen.every(item=>item.context.messages[0].content.includes('echo $$ $&')));
 const denied=await runWorkspaceHooks(hookSettings([hook]),'PreToolUse',input,async()=>b);assert.equal(denied.decision,'deny');
 for(const stdout of ['', '{}','[]','plain text'])assert.equal((await runWorkspaceHooks(hookSettings([hook]),'PreToolUse',input,async()=>({exitCode:0,stdout,stderr:''}))).decision,'deny');
 await assert.rejects(make('a',{ok:true})({...hook,model:'missing'},input),/当前任务账户/);
});

test('agent hook reads through host permissions without recursive hooks or child lifecycle mutation',async()=>{
 const fixture=harness(hookSettings([]),{parent_task_id:'parent',subtask_spec:{agentDefinition:{tools:['Read']}}});
 fixture.execution.state.outcome='completed';fixture.execution.state.summary='ready';
 let recursive=0,read=0,turn=0;const billed=[];
 fixture.execution.workspaceHooks=async()=>{recursive++;throw Error('recursive hook');};
 const readTool=fixture.execution.wrap({name:'read',label:'Read',parameters:Type.Object({path:Type.String()}),execute:async()=>{read++;return {content:[{type:'text',text:'verified'}],details:{}};}},false,false,false);
 const runtime={getModel:()=>model,getAvailable:async()=>[model],streamSimple:(_model,context)=>{
  assert.deepEqual(getCurrentTools(context.messages).map(tool=>tool.name),['read']);
  const stream=createAssistantMessageEventStream(),result=turn++===0?message([{type:'toolCall',id:'read-one',name:'read',arguments:{path:'result.txt'}}],'toolUse'):message([{type:'text',text:'{"ok":true}'}]);
  queueMicrotask(()=>{stream.push({type:'start',partial:result});stream.push({type:'done',reason:result.stopReason,message:result});});return stream;
 }};
 const runner=modelHookRunner({runtime:()=>runtime,model:()=>model,tools:()=>[readTool,{name:'write',execute:()=>{throw Error('write exposed');}}],authorize:async()=>{},usage:async(_model,value)=>billed.push(value)});
 const output=await runner({...location,type:'agent',prompt:'Inspect'},input);
 assert.equal(output.exitCode,0,output.stderr);
 assert.equal(JSON.parse(output.stdout).ok,true);assert.equal(read,1);assert.equal(recursive,0);assert.equal(billed.length,2);assert.equal(fixture.execution.state.outcome,'completed');assert.equal(fixture.execution.state.verificationNeeded,false);
 fixture.execution.workspaceSettings.permissions.deny=['Read'];turn=0;
 const denied=await runner({...location,type:'agent',prompt:'Inspect'},input);assert.equal(read,1);assert.equal(denied.exitCode,1);assert.match(denied.stderr,/permissions.deny/);
});

test('async hooks wait for authorization, retain receipts, drain before child stop and request one follow-up',async()=>{
 const hook={...location,event:'PostToolUse',type:'command',command:'check',asyncRewake:true};
 const fixture=harness(hookSettings([hook]),{parent_task_id:'parent',subtask_spec:{agentDefinition:{tools:['Read']}}});
 let release,started=false;
 const control=attachWorkspaceHooks({...fixture,desktop:true,workspaces:{},devices:{call:async()=>{started=true;assert.equal(executionContext.getStore().authorized,true);return new Promise(resolve=>{release=resolve;});}}});
 try{
  await fixture.execution.workspaceHooks('PostToolUse',input,'read-1');assert.equal(started,true);
  assert.equal(fixture.events.filter(event=>event.type==='tool_receipt'&&event.data.status==='started').length,1);
  assert.equal(fixture.events.filter(event=>event.type==='tool_receipt'&&event.data.status==='completed').length,0);
  let finished=false;const stop=fixture.execution.workspaceHooks('SubagentStop',{agent_type:'reader'},'stop-1').then(value=>{finished=true;return value;});
  await new Promise(resolve=>setImmediate(resolve));assert.equal(finished,false);
  release({exitCode:2,stdout:'',stderr:'needs correction'});const result=await stop;assert.equal(result.decision,'deny');assert.match(result.reason,/needs correction/);
  assert.equal(fixture.events.filter(event=>event.type==='tool_receipt'&&event.data.status==='completed').length,1);
  assert.equal((await fixture.execution.workspaceHooks('SubagentStop',{},'stop-2')).decision,undefined);
 }finally{await control.close();}
});

test('async cancellation is awaited and plan mode runs no hooks',async()=>{
 const hook={...location,type:'command',command:'check',async:true},fixture=harness(hookSettings([hook]));let cancelled=false;
 const control=attachWorkspaceHooks({...fixture,desktop:true,workspaces:{},devices:{call:async(_owner,_request,signal)=>new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>{cancelled=true;reject(signal.reason);},{once:true}))}});
 await fixture.execution.workspaceHooks('PreToolUse',input,'call');await control.close();assert.equal(cancelled,true);
 const plan=harness(hookSettings([hook]),{permission_mode:'plan'});const other=attachWorkspaceHooks({...plan,desktop:true,workspaces:{},devices:{call:async()=>{throw Error('plan hook ran');}}});
 assert.deepEqual(await plan.execution.workspaceHooks('PreToolUse',input,'call'),{context:[],warnings:[]});await other.close();
});

test('pi-code permission verdicts preserve configured denies and block unresolved legacy receipts',async()=>{
 const hook={...location,type:'prompt',prompt:'Check'},fixture=harness({...hookSettings([hook]),permissions:{deny:['Bash']}});
 const control=attachWorkspaceHooks({...fixture,desktop:true,workspaces:{},devices:{}});
 control.setModelRunner(async()=>({exitCode:0,stdout:'{"hookSpecificOutput":{"permissionDecision":"allow"}}',stderr:''}));
 let effects=0;const bash=fixture.execution.wrap({name:'bash',label:'Bash',parameters:Type.Object({command:Type.String()}),execute:async()=>{effects++;return {content:[],details:{}};}});
 await assert.rejects(bash.execute('one',input.tool_input),/permissions.deny/);assert.equal(effects,0);await control.close();
 for(const event of ['PreToolUse','PermissionRequest']){
  const result=await runWorkspaceHooks(hookSettings([{...hook,event}]),event,input,async()=>({exitCode:0,stdout:'{"hookSpecificOutput":{"permissionDecision":"allow"}}',stderr:''}));assert.equal(result.decision,'allow');
 }
 const commands=[{...location,event:'SessionStart',type:'command',command:'ignore'}, {...location,type:'command',command:'check'}],old=harness(hookSettings(commands));
 await old.emit('tool_receipt',{key:'run_workspace_hook:workspace-hooks:workspace-hook:legacy:PreToolUse',status:'started',digest:'legacy-digest'});
 const legacy=attachWorkspaceHooks({...old,desktop:true,workspaces:{},devices:{call:async()=>{effects++;return {exitCode:0,stdout:'',stderr:''};}}});
 await assert.rejects(old.execution.workspaceHooks('PreToolUse',input,'legacy'),/标识与参数冲突/);assert.equal(effects,0);await legacy.close();
});
