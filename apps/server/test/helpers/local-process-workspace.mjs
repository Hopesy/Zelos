import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {isAbsolute,relative,resolve} from 'node:path';
import {WorkspacesService} from '../../dist/workspaces.js';
import {ExtensionTools,cloudRuntimeTools} from '../../dist/extension-tools.js';
import {taskWorkspaceRoot} from '../../dist/workspace-catalog.js';
import {createLocalBashOperations} from '@earendil-works/pi-coding-agent';

/** Explicit local-process fixture for container-free acceptance. The production
 * Pi Bash tool, command logs and receipts run unchanged; only its workspace
 * transport and availability are supplied by this test. */
export function installLocalProcessWorkspace(app,{dataDir,env=process.env,onExecution=()=>{}}){
  const workspaces=app.get(WorkspacesService),extensions=app.get(ExtensionTools);
  const originals={run:workspaces.run,stop:workspaces.stopTask,cwd:workspaces.shellWorkingDirectory,status:extensions.cloudExecutionStatus,create:extensions.create};
  const busy=new Map();
  extensions.cloudExecutionStatus=async()=>({available:true,message:'Local process acceptance fixture'});
  extensions.create=function(...args){return originals.create.apply(this,args).filter(tool=>!cloudRuntimeTools.has(tool.name));};
  workspaces.shellWorkingDirectory=task=>taskWorkspaceRoot(dataDir,task);
  workspaces.run=async function(task,config,signal,update,onOutput){
    assert.equal(config.kind,'code');assert.equal(config.language,'bash');
    const cwd=workspaces.shellWorkingDirectory(task),inside=relative(resolve(dataDir),resolve(cwd));
    assert.ok(inside&&!inside.startsWith('..')&&!isAbsolute(inside),'execution belongs to the isolated test data directory');
    assert.ok(!busy.has(task.id),'one command per task');
    const controller=new AbortController();busy.set(task.id,controller);
    await mkdir(cwd,{recursive:true});let stream=Promise.resolve();
    const command=config.code;
    onExecution({taskId:task.id,cwd,command});
    try{
      const result=await createLocalBashOperations({shellPath:config.shellPath}).exec(command,cwd,{
        signal:AbortSignal.any([controller.signal,...(signal?[signal]:[])]),timeout:config.timeoutSeconds,env,
        onData:bytes=>{stream=stream.then(()=>onOutput?.({channel:'stdout',data:Buffer.from(bytes).toString('base64')}));void stream.catch(()=>{});},
      });
      await stream;return {result:{exitCode:result.exitCode},files:[]};
    }finally{try{await stream;}finally{busy.delete(task.id);}}
  };
  workspaces.stopTask=async taskId=>{busy.get(typeof taskId==='string'?taskId:taskId.id)?.abort();return {ok:true};};
  return ()=>{
    for(const controller of busy.values())controller.abort();
    workspaces.run=originals.run;workspaces.stopTask=originals.stop;workspaces.shellWorkingDirectory=originals.cwd;
    extensions.cloudExecutionStatus=originals.status;extensions.create=originals.create;
  };
}
