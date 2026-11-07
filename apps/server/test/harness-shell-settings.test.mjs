import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,access,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {LocalExecutor} from '../dist/executor/local.js';
import {cloudShellTool} from '../dist/cloud-shell-tool.js';
import {executionIdentity,runtimeShell} from '../dist/execution-identity.js';

test('local shell settings use the selected executable and prefix, and participate in receipts and logs',{timeout:20000},async()=>{
 const root=await mkdtemp(join(tmpdir(),'zelos-shell-settings-')),workspace=join(root,'workspace');await mkdir(workspace);
 const shell=process.platform==='win32'?'C:/Program Files/Git/bin/bash.exe':'/bin/bash';await access(shell);
 const grant={id:randomUUID(),root:workspace,name:'Shell settings'},executor=new LocalExecutor(join(root,'state'),[grant],async()=>true);
 const call={version:2,id:randomUUID(),taskId:randomUUID(),runId:'shell-settings',workspaceId:grant.id,tool:'bash',args:{command:'printf "%s" "$ZELOS_PREFIX_TEST"'},deadline:null,authorized:true,runtimeShell:runtimeShell({shellPath:shell,shellCommandPrefix:'export ZELOS_PREFIX_TEST=ACTUAL_PREFIX'})};
 try{
  const result=await executor.execute(call);assert.equal(result.status,'completed',JSON.stringify(result));assert.match(JSON.stringify(result.result.content),/ACTUAL_PREFIX/);assert.equal(result.digest,executionIdentity(call));
  const log=await executor.execute({...call,id:randomUUID(),tool:'command_log',runtimeShell:undefined,args:{executionId:call.id,digest:executionIdentity(call),action:'stat'}});assert.equal(log.status,'completed',JSON.stringify(log));assert.ok(log.result.bytes>0);
  await assert.rejects(executor.execute({...call,runtimeShell:{...call.runtimeShell,commandPrefix:'export ZELOS_PREFIX_TEST=CHANGED'}}),/冲突/);
  const missing=await executor.execute({...call,id:randomUUID(),runtimeShell:{shellPath:join(root,'missing-shell')}});assert.equal(missing.status,'failed');
  const legacy={...call,runtimeShell:undefined};assert.equal(executionIdentity(legacy),createHash('sha256').update(JSON.stringify([call.taskId,call.runId,call.workspaceId,call.tool,call.args])).digest('hex'));
 }finally{await executor.close();await rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
});

test('cloud shell prefix and executable stay inside the workspace runner and output remains streamed',{timeout:20000},async()=>{
 const root=await mkdtemp(join(tmpdir(),'zelos-shell-settings-'));let actual;
 try{
  const logs={capture:async(_task,_run,_id,_secrets,fn)=>fn(async()=>{})},workspaces={shellWorkingDirectory:()=>'/work',run:async(_task,config,_signal,_update,onOutput)=>{actual=config;await onOutput({channel:'stdout',data:Buffer.from('CLOUD_PREFIX').toString('base64')});return {result:{exitCode:0}};}};
  const tool=cloudShellTool({id:'task'},'run',root,logs,workspaces,[],runtimeShell({shellPath:'/bin/sh',shellCommandPrefix:'export PREFIX=CLOUD_PREFIX'}));
  assert.ok(tool.description.includes('workspace "/work"'));
  const result=await tool.execute('call',{command:'printf "%s" "$PREFIX"'},new AbortController().signal,()=>{},{});
  assert.equal(actual.shellPath,'/bin/sh');assert.equal(actual.code,'export PREFIX=CLOUD_PREFIX\nprintf "%s" "$PREFIX"');assert.equal(actual.nativeBash,true);assert.match(JSON.stringify(result.content),/CLOUD_PREFIX/);
 }finally{await rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
});
