import type {DeviceCall} from '../device-execution.js';
import type {ProcessStorage} from '../storage-process.mjs';
import {nodeWorkerArgs} from '../node-worker.js';
import {nativeSandboxFilesystem,sandboxEnvironment,verifySandboxFiles} from '../native-sandbox-policy.js';
import {bundledToolDirectory} from './tool-runtime.js';

export async function nativeSearch(processes:ProcessStorage,state:string,root:string,call:DeviceCall,args:unknown,signal:AbortSignal){
  if(process.platform!=='win32')throw Object.assign(Error('当前平台尚未配置所请求的原生沙箱'),{code:'EXECUTION_SANDBOX_PLATFORM'});
  await verifySandboxFiles(root,signal);
  const tools=bundledToolDirectory();
  if(!tools)throw Object.assign(Error('请先准备 Zelos 的 rg/fd 搜索运行环境'),{code:'EXECUTION_SANDBOX_SEARCH_RUNTIME'});
  const budget=await processes.prepare({taskId:call.taskId,workspaceId:call.workspaceId,category:'search'});
  try{
    const filesystem=await nativeSandboxFilesystem({root,state,temporary:budget.temporary,readOnly:true,readonly:[tools]});
    const env=sandboxEnvironment(process.env,{},budget.temporary);let output='',errors='';
    const owner=await budget.launch({filesystem,program:process.execPath,args:nodeWorkerArgs(new URL('./native-search-worker.mjs',import.meta.url)),cwd:root,env,signal,
      onData:(bytes:Buffer)=>{output+=bytes.toString();if(Buffer.byteLength(output)>2*1024*1024)throw Error('搜索回执超过容量');},onErrorData:(bytes:Buffer)=>{errors=(errors+bytes.toString()).slice(-8192);}});
    owner.write(Buffer.from(JSON.stringify({id:call.id,tool:call.tool,args,root})+'\n'));owner.endInput();
    const code=await owner.primaryExited;await owner.outputFinished;await budget.stop();signal.throwIfAborted();
    if(code!==0)throw Object.assign(Error('原生搜索执行失败：'+(errors||output).slice(-8192)),{code:'EXECUTION_SANDBOX_SEARCH'});
    const response=JSON.parse(output);if(response.error)throw Object.assign(Error(response.error.message),{code:response.error.code});return response.result;
  }finally{await budget.finish();}
}
