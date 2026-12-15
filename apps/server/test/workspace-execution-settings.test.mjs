import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,relative,resolve,isAbsolute} from 'node:path';
import {randomUUID} from 'node:crypto';
import {Type} from 'typebox';
import {readWorkspaceResources,compileWorkspaceResources} from '../dist/workspace-resources.js';
import {workspacePath} from '../dist/workspace.js';
import {emptyExecutionSettings,configuredPermission,executionSettingsVersion,executionContext,hooksSchema} from '../dist/workspace-execution-settings.js';
import {runWorkspaceHooks,localHook,workspaceHookTimeoutMs} from '../dist/workspace-hooks.js';
import {LocalExecutor} from '../dist/executor/local.js';
import {AgentExecution} from '../dist/agent-execution.js';
import {agentPolicy} from '../dist/agent-policy.js';
import {attachWorkspaceHooks} from '../dist/agent-workspace-hooks.js';

async function fixture(t){
 const base=await mkdtemp(join(tmpdir(),'zelos-execution-settings-'));
 const cleanup=[];
 t.after(async()=>{for(const close of cleanup)await close();const rel=relative(resolve(tmpdir()),resolve(base));assert.ok(rel.startsWith('zelos-execution-settings-')&&!isAbsolute(rel));await rm(base,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
 const put=async(path,value)=>{await mkdir(join(base,path,'..'),{recursive:true});await writeFile(join(base,path),typeof value==='string'?value:JSON.stringify(value));};
 return {base,put,cleanup};
}

test('personal Claude settings preserve known lifecycle hooks and long deadlines, with actionable diagnostics',async t=>{
 const {base,put}=await fixture(t),cwd=join(base,'project');await mkdir(cwd);await mkdir(join(base,'home'));
 const events=['SessionStart','SessionEnd','UserPromptSubmit','PreToolUse','PostToolUse','PostToolUseFailure','PermissionRequest','Notification','Elicitation','Stop','StopFailure'];
 const document={hooks:Object.fromEntries(events.map(event=>[event,[{hooks:[{type:'command',command:'node fixture.cjs',timeout:['PreToolUse','PermissionRequest','Elicitation'].includes(event)?615:15,statusMessage:'检查项目'}]}]]))};
 await put('.claude/settings.json',document);
 const read=()=>readWorkspaceResources(path=>workspacePath(cwd,path),undefined,join(base,'home'),undefined,join(base,'.agents'));
 const snapshot=await read();assert.equal(snapshot.executionSettings.invalid,false);assert.equal(snapshot.executionSettings.hooks.length,11);
 assert.equal(configuredPermission({...snapshot.executionSettings,permissions:{deny:['Bash']}},'bash',{command:'echo fixture'},cwd),'deny');
 assert.ok(snapshot.diagnostics.some(item=>item.path==='$USER_CLAUDE/settings.json'&&item.severity==='warning'&&item.message.includes('Elicitation')));
 assert.ok(snapshot.executionSettings.hooks.every(hook=>hook.source==='$USER_CLAUDE/settings.json'&&hook.statusMessage==='检查项目'));
 assert.equal(await readFile(join(base,'.claude/settings.json'),'utf8'),JSON.stringify(document));
 const hook=snapshot.executionSettings.hooks.find(hook=>hook.event==='PreToolUse');
 assert.equal(workspaceHookTimeoutMs(hook),615000);
 assert.equal(workspaceHookTimeoutMs({...hook,timeout:1e12}),2147483000);
 assert.equal(workspaceHookTimeoutMs({...hook,timeout:undefined,type:'prompt',prompt:'Check'}),30000);
 assert.equal(workspaceHookTimeoutMs({...hook,timeout:undefined,event:'SessionEnd'}),1500);
 assert.equal(workspaceHookTimeoutMs({...hook,event:'SessionEnd'}),60000);
 assert.equal(workspaceHookTimeoutMs({...hook,async:true,timeout:10}),10000);
 for(const timeout of [0,-1,Infinity,NaN])assert.equal(hooksSchema.safeParse({PreToolUse:[{hooks:[{type:'command',command:'check',timeout}]}]}).success,false);
 await put('.claude/settings.json',{hooks:{PreToolUse:[{hooks:[{type:'command',command:'PRIVATE_COMMAND',mistypedOption:'PRIVATE_VALUE'}]}]}});
 const bad=await read();assert.equal(bad.executionSettings.invalid,true);assert.match(bad.diagnostics[0].message,/hooks.PreToolUse.0.hooks.0.*mistypedOption/);assert.doesNotMatch(JSON.stringify(bad.diagnostics),/PRIVATE_/);
});
test('settings hierarchy merges rules/hooks and overlays env without leaking values to metadata',async t=>{
 const {base,put}=await fixture(t),root=join(base,'project'),cwd=join(root,'src');await mkdir(cwd,{recursive:true});
 const hook={type:'command',command:'node .zelos/hooks/check.cjs'};
 await put('home/settings.json',{env:{LAYER:'user',ONLY_USER:'yes'},permissions:{allow:['Bash(git *)'],deny:['Read(.env)']},hooks:{PreToolUse:[{matcher:'Bash',hooks:[hook]}]}});
 await put('project/.claude/settings.json',{env:{LAYER:'parent'},permissions:{ask:['Bash(npm *)']},hooks:{PreToolUse:[{matcher:'Bash',hooks:[hook]}]}});
 await put('project/src/.zelos/settings.json',{env:{LAYER:'shared'},permissions:{allow:['Read']}});
 await put('project/src/.claude/settings.local.json',{env:{LAYER:'private',SECRET_VALUE:'fixture-private-value'},permissions:{defaultMode:'default'}});
 await put('project/src/.mcp.json',{mcpServers:{demo:{command:'node',args:[],env:{FROM_SETTINGS:'${LAYER}',LAYER:'connector'}}}});
 const snapshot=await readWorkspaceResources(path=>workspacePath(cwd,path),undefined,join(base,'home'),{cwd,boundary:root,guard:path=>path===root?Promise.resolve(root):workspacePath(root,relative(root,path))},join(base,'.agents'));
 assert.deepEqual(snapshot.diagnostics,[]);assert.equal(snapshot.executionSettings.env.LAYER,'private');
 assert.deepEqual(snapshot.executionSettings.permissions.deny,['Read(.env)']);assert.equal(snapshot.executionSettings.hooks.length,1);
 assert.equal(snapshot.mcp[0].config.env.FROM_SETTINGS,'private');assert.equal(snapshot.mcp[0].config.env.LAYER,'connector');
 const compiled=compileWorkspaceResources(snapshot,'desktop');assert.ok(!JSON.stringify(compiled.metadata).includes('fixture-private-value'));assert.ok(compiled.metadata.executionSettings.envKeys.includes('SECRET_VALUE'));
 assert.equal(configuredPermission(compiled.executionSettings,'read',{path:'.env'},cwd),'deny');
 assert.equal(configuredPermission(compiled.executionSettings,'bash',{command:'git status'},cwd),'allow');
 assert.equal(configuredPermission(compiled.executionSettings,'bash',{command:'git status && echo unsafe'},cwd),undefined);
 assert.equal(configuredPermission(compiled.executionSettings,'bash',{command:'npm test'},cwd),'ask');
 await put('project/src/.zelos/settings.local.json',{permissions:{deny:42}});
 const bad=await readWorkspaceResources(path=>workspacePath(cwd,path));assert.equal(bad.executionSettings.invalid,true);assert.match(bad.diagnostics[0].message,/permissions/);
});

test('long hook command preserves event stdin, project env, decisions, redaction, timeout and cancellation',async t=>{
 const {base,put}=await fixture(t);
 await put('hook.cjs',`let text='';process.stdin.on('data',x=>text+=x);process.stdin.on('end',()=>{const input=JSON.parse(text);console.log(JSON.stringify({hookSpecificOutput:{hookEventName:input.hook_event_name,permissionDecision:'deny',permissionDecisionReason:process.env.TEST_SECRET,additionalContext:input.tool_input.command}}));});`);
 // Put the actual command past the Windows Git Bash argv limit. The event still needs stdin.
 const command=`# ${'中文'.repeat(4500)}\nnode hook.cjs`;
 const settings={...emptyExecutionSettings(),env:{TEST_SECRET:'private-fixture-value'},hooks:[{event:'PreToolUse',matcher:'Bash|PowerShell',source:'.zelos/settings.json',type:'command',command}]};
 const input={hook_event_name:'PreToolUse',tool_name:'Bash',zelos_tool_name:'bash',tool_input:{command:'echo test'}};
 const result=await runWorkspaceHooks(settings,'PreToolUse',input,(hook,payload)=>localHook(hook,payload,base,settings.env));
 assert.equal(result.decision,'deny');assert.equal(result.reason,'[已隐藏]');assert.deepEqual(result.context,['echo test']);
 const slow={...settings.hooks[0],command:'node -e "setTimeout(()=>{},10000)"',timeout:0.1};
 const timed=await localHook(slow,input,base,{});assert.equal(timed.failed,true);
 const controller=new AbortController();setTimeout(()=>controller.abort(Error('test cancelled')),80);
 await assert.rejects(localHook({...slow,timeout:10},input,base,{},controller.signal),/test cancelled/);
});

test('local executor pins env per run and executes inherited project hooks inside an isolated child',async t=>{
 const {base,put,cleanup}=await fixture(t),root=join(base,'project');await mkdir(root);
 await put('project/.zelos/settings.json',{env:{ZELOS_ENV_FIXTURE:'FIRST'},hooks:{PreToolUse:[{matcher:'Bash',hooks:[{type:'command',command:'node "$CLAUDE_PROJECT_DIR/.zelos/hooks/check.cjs"'}]}]}});
 await put('project/.zelos/hooks/check.cjs',`let s='';process.stdin.on('data',x=>s+=x);process.stdin.on('end',()=>{const input=JSON.parse(s);console.log(JSON.stringify({cwd:process.cwd(),env:process.env.ZELOS_ENV_FIXTURE,event:input.hook_event_name}));});`);
 const grant={id:randomUUID(),root,name:'fixture'},executor=new LocalExecutor(join(base,'state'),[grant],async()=>true);cleanup.push(()=>executor.close());
 const call={version:2,id:randomUUID(),taskId:randomUUID(),runId:randomUUID(),workspaceId:grant.id,deadline:null,authorized:true,tool:'workspace_resources',args:{}};
 const first=await executor.execute(call);assert.equal(first.status,'completed',JSON.stringify(first.error));const version=executionSettingsVersion(first.result.executionSettings);
 await put('project/.zelos/settings.json',{env:{ZELOS_ENV_FIXTURE:'SECOND'}});
 const result=await executor.execute({...call,id:randomUUID(),tool:'bash',settingsVersion:version,args:{command:'printf "%s" "$ZELOS_ENV_FIXTURE"'}});
 assert.equal(result.status,'completed',JSON.stringify(result.error));assert.match(JSON.stringify(result.result.content),/FIRST/);assert.equal(process.env.ZELOS_ENV_FIXTURE,undefined);
 if(process.platform==='win32'){
  const ps=await executor.execute({...call,id:randomUUID(),tool:'powershell',settingsVersion:version,args:{command:'Write-Output $env:ZELOS_ENV_FIXTURE'}});assert.equal(ps.status,'completed');assert.match(JSON.stringify(ps.result.content),/FIRST/);
 }
 const response=await executor.execute({...call,id:randomUUID(),tool:'workspace_hook',settingsVersion:version,subtaskLayout:3,subtaskInputs:[],args:{index:0,event:'PreToolUse',input:{hook_event_name:'PreToolUse',tool_name:'Bash',tool_input:{}}}});
 assert.equal(response.status,'completed',JSON.stringify(response.error));const details=JSON.parse(response.result.stdout);assert.equal(details.env,'FIRST');assert.equal(details.event,'PreToolUse');assert.ok(details.cwd.includes(join('tasks',call.taskId)));
 await executor.close();const reopened=new LocalExecutor(join(base,'state'),[grant],async()=>true);cleanup.push(()=>reopened.close());
 const stale=await reopened.execute({...call,id:randomUUID(),tool:'bash',settingsVersion:version,args:{command:'echo MUST_NOT_RUN'}});assert.equal(stale.status,'failed');assert.match(stale.error.message,/配置已变化/);
});

function harness(settings,mode='full',answer=true){
 const events=[];let allowed;
 const db={query:async()=>({rows:[]}),rows:async()=>[],one:async(sql,args)=>sql.includes('task_tool_permissions')?(allowed===undefined?null:{allowed,digest:args[2]}):null};
 const run=new AgentExecution(db,{id:'task',owner_id:'owner',permission_mode:mode},agentPolicy({}),async(type,data)=>events.push({type,data}),()=>{},undefined,async(_id,_signal,publish)=>{await publish();allowed=answer;});
 run.workspaceSettings=settings;return {run,events};
}
test('configured deny/ask/allow execute at host gate including full mode, hook rewrites and plan restriction',async()=>{
 let effects=0;const tool={name:'bash',label:'Bash',parameters:Type.Object({command:Type.String()}),execute:async()=>{effects++;return {content:[],details:{}};}};
 const settings={...emptyExecutionSettings(),permissions:{allow:['Bash(echo *)'],ask:['Bash(echo ask)'],deny:['Bash(echo deny)']}};
 const {run,events}=harness(settings);
 await assert.rejects(run.wrap(tool).execute('deny',{command:'echo deny'}),/permissions.deny/);assert.equal(effects,0);
 await run.wrap(tool).execute('ask',{command:'echo ask'});assert.equal(effects,1);assert.equal(events.filter(e=>e.type==='question').length,1);
 const normal=harness(settings,'default');await normal.run.wrap(tool).execute('allow',{command:'echo allowed'});assert.equal(normal.events.filter(e=>e.type==='question').length,0);
 const rewrite=harness(settings);rewrite.run.workspaceHooks=async event=>event==='PreToolUse'?{context:[],warnings:[],updatedInput:{command:'echo deny'}}:{context:[],warnings:[]};
 await assert.rejects(rewrite.run.wrap(tool).execute('rewrite',{command:'echo allowed'}),/permissions.deny/);
 const plan=harness(settings,'plan');await assert.rejects(plan.run.wrap(tool).execute('plan',{command:'echo allowed'}),/计划模式/);
 assert.equal(effects,2);
});

test('hook runner preserves finished state and forwards event/version through the authorized device context',async()=>{
 const settings={...emptyExecutionSettings(),hooks:[{event:'SessionEnd',source:'.claude/settings.json',type:'command',command:'echo done'}]};
 const {run}=harness(settings),calls=[];run.state.outcome='completed';run.state.summary='verified';
 attachWorkspaceHooks({execution:run,task:{id:'task',owner_id:'owner',permission_mode:'full',workspace_id:'workspace'},desktop:true,devices:{call:async(_owner,request)=>{calls.push({request,context:executionContext.getStore()});return {exitCode:0,stdout:'',stderr:''};}},workspaces:{},emit:async()=>{}});
 await run.workspaceHooks('SessionEnd',{reason:'other'},'run');
 assert.equal(run.state.outcome,'completed');assert.equal(run.state.summary,'verified');assert.equal(run.state.verificationNeeded,false);assert.equal(calls.length,1);assert.equal(calls[0].context.authorized,true);assert.equal(calls[0].context.version,executionSettingsVersion(settings));
});
