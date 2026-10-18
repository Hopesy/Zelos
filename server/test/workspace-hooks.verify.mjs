import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,relative,isAbsolute} from 'node:path';
import {randomUUID} from 'node:crypto';
import {executionContext,emptyExecutionSettings,executionSettingsVersion} from '../dist/workspace-execution-settings.js';
import {cloudHookCode,runWorkspaceHooks} from '../dist/workspace-hooks.js';

test('real Docker runner applies isolated job env and executes project hooks with JSON stdin',{timeout:60000},async()=>{
 const directory=await mkdtemp(join(tmpdir(),'zelos-hook-docker-'));
 Object.assign(process.env,{DATA_DIR:directory,DATABASE_URL:'',NODE_ENV:'test'});
 const {Config}=await import('../dist/config.js'),{SandboxService}=await import('../dist/sandbox.js'),{WorkspacesService}=await import('../dist/workspaces.js');
 const sandbox=new SandboxService(),service=new WorkspacesService(new Config(),sandbox);
 const task={id:randomUUID(),owner_id:randomUUID()},root=join(directory,'workspaces',task.owner_id,task.id);
 try{
  assert.equal((await sandbox.status()).available,true);
  await mkdir(join(root,'.zelos/hooks'),{recursive:true});
  await writeFile(join(root,'.zelos/hooks/check.cjs'),`let s='';process.stdin.on('data',x=>s+=x);process.stdin.on('end',()=>{const input=JSON.parse(s);if(input.hook_event_name!=='PreToolUse'||process.cwd()!=='/work'||process.env.CLAUDE_PROJECT_DIR!=='/work')process.exit(2);console.log(JSON.stringify({hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:'allow',additionalContext:process.env.JOB_TEST}}));});`);
  const settings={...emptyExecutionSettings(),env:{JOB_TEST:'private-job-env'},hooks:[{type:'command',event:'PreToolUse',source:'.zelos/settings.json',matcher:'Bash',command:'node "$CLAUDE_PROJECT_DIR/.zelos/hooks/check.cjs"'}]};
  const context={settings,version:executionSettingsVersion(settings)};
  const first=await executionContext.run(context,()=>service.run(task,{kind:'code',language:'javascript',code:'console.log(process.env.JOB_TEST)',outputs:[]}));
  assert.equal(first.result.exitCode,0);assert.match(first.result.stdout,/private-job-env/);
  const hook=await runWorkspaceHooks(settings,'PreToolUse',{tool_name:'Bash',zelos_tool_name:'bash',tool_input:{command:'echo check'}},async(command,input)=>{
   const output=await executionContext.run(context,()=>service.run(task,{kind:'code',language:'javascript',code:cloudHookCode(command,input,settings.env),outputs:[]}));
   assert.equal(output.result.exitCode,0,output.result.stderr);return JSON.parse(output.result.stdout);
  });
  assert.equal(hook.decision,'allow');assert.deepEqual(hook.context,['[已隐藏]']);
  const second=await service.run(task,{kind:'code',language:'javascript',code:'console.log(process.env.JOB_TEST || "NO_LEAK")',outputs:[]});
  assert.match(second.result.stdout,/NO_LEAK/);assert.equal(process.env.JOB_TEST,undefined);
 }finally{
  await service.onApplicationShutdown();
  const rel=relative(resolve(tmpdir()),resolve(directory));assert.ok(rel.startsWith('zelos-hook-docker-')&&!isAbsolute(rel));await rm(directory,{recursive:true,force:true,maxRetries:5,retryDelay:100});
 }
});
