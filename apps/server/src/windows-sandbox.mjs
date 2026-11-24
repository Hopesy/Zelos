import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {dirname,isAbsolute,relative,sep} from 'node:path';
import {startOwnedProcess} from './native-process-owner.mjs';
import {windowsSandboxRuntime,windowsSandboxExecutable,prepareWindowsSandbox} from './windows-sandbox-runtime.mjs';
export {windowsSandboxRuntime} from './windows-sandbox-runtime.mjs';

// The host selects a trusted helper. Tool environments never select executables.
// Official @microsoft/mxc-sdk@1.1.0, MIT; see docs/design/sandbox.md.
const exec=promisify(execFile);
const fail=(code,message)=>Object.assign(Error(message),{code});
// Microsoft CRT command-line quoting; argv never passes through a shell.
const quote=value=>'"'+value.replace(/(\\*)"/g,'$1$1\\"').replace(/(\\+)$/,'$1$1')+'"';
export function windowsSandboxRequest({program,args=[],cwd,env,filesystem}){
  const ancestors=new Set();
  const grants=[...filesystem.readwritePaths,...filesystem.readonlyPaths];
  for(let path of grants)while(dirname(path)!==path){path=dirname(path);ancestors.add(path);}
  for(const path of ancestors)if(grants.some(root=>{const rel=relative(root,path);return rel===''||rel!=='..'&&!rel.startsWith('..'+sep)&&!isAbsolute(rel);}))ancestors.delete(path);
  return {version:'1.0.0',containment:'processcontainer',
    lifecycle:{destroyOnExit:true,preservePolicy:false},
    process:{commandLine:[program,...args].map(quote).join(' '),cwd,env:Object.entries(env).filter(([,value])=>value!==undefined).map(([key,value])=>`${key}=${value}`),timeout:0},
    filesystem,
    network:{egress:{default:'deny'},ingress:{default:'deny',hostLoopback:'deny'}},
    ui:{disable:false,clipboard:'none',injection:false},
    processContainer:{ui:{isolation:'handles',desktopSystemControl:false,systemSettings:'none',ime:false},filesystem:{enumeratePaths:[...ancestors]}}};
}
const encode=request=>{
  const value=Buffer.from(JSON.stringify(request)).toString('base64');
  if(value.length>28000)throw fail('EXECUTION_SANDBOX_POLICY_LIMIT','原生沙箱策略超过启动参数容量');
  return value;
};
async function probe(file,request){
  const {stdout}=await exec(file,['--probe',...(request?['--config-base64',encode(request)]:[])],{windowsHide:true,timeout:10000,maxBuffer:65536});
  const result=JSON.parse(stdout),facts=result.probes;
  if(result.tier!=='base-container'||result.needsDaclAugmentation!==false||!facts?.baseContainerApiPresent||!facts.baseContainerSupportsDenyPaths||!facts.baseContainerSupportsEnumeratePaths)
    throw fail('EXECUTION_SANDBOX_UNAVAILABLE','当前系统尚未提供所需的 PSEC 文件与网络策略');
}
export async function probeWindowsSandbox(cache){
  try{await probe(await windowsSandboxExecutable(cache));return {backend:'windows-mxc',status:'available',version:windowsSandboxRuntime.version,probe:'native-request',filesystem:'allowlist-and-deny',network:'deny-all',supportedShells:['powershell'],supportedTools:['powershell','grep','find','run_skill','mcp_stdio']};}
  catch(error){return {backend:'windows-mxc',status:process.platform==='win32'?'unavailable':'unsupported',version:windowsSandboxRuntime.version,probe:'native-request',code:typeof error.code==='string'?error.code:'EXECUTION_SANDBOX_UNAVAILABLE'};}
}
/** The existing durable Job owns the helper and the long-lived Pi worker.
 * PSEC is inherited by the worker's commands; closing the outer Job reaps both.
 * @param {Parameters<typeof startOwnedProcess>[0]&{filesystem:any,cache?:string,resources?:import('./storage-resource-lifecycle.mjs').StorageResourceUse}} options
 */
export async function startSandboxedProcess({filesystem,cache=undefined,resources=undefined,...options}){
  const file=cache&&resources?(await prepareWindowsSandbox(cache,resources,options.signal)).file:await windowsSandboxExecutable(),request=windowsSandboxRequest({...options,filesystem});
  if(filesystem.readwritePaths.some(root=>{const rel=relative(root,file);return rel===''||rel!=='..'&&!rel.startsWith('..'+sep)&&!isAbsolute(rel);}))
    throw fail('EXECUTION_SANDBOX_RUNTIME','MXC 执行器需存放在任务可写目录之外');
  await probe(file,request);options.signal?.throwIfAborted();
  return startOwnedProcess({...options,program:file,args:['--config-base64',encode(request)]});
}
