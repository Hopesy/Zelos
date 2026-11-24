import {lstat,opendir,realpath} from 'node:fs/promises';
import {basename,dirname,isAbsolute,join,relative,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {getShellConfig,getPowerShellConfig} from '@earendil-works/pi-coding-agent';
import {processEnvironment} from './workspace-execution-settings.js';
import {runtimeRoot} from './executor/runtime-storage.mjs';

const fail=(code:string,message:string)=>Object.assign(Error(message),{code});
const inside=(root:string,path:string)=>{const r=relative(root,path);return r===''||r!=='..'&&!r.startsWith('..'+sep)&&!isAbsolute(r);};
const systemKeys=new Set(['systemroot','systemdrive','windir','comspec','path','pathext','localappdata','programfiles','programfiles(x86)','programw6432','number_of_processors','processor_architecture','os','lang','term','colorterm','psmodulepath','pythonutf8','pythonioencoding']);
export async function nativeExecutable(command:string,cwd:string,env:NodeJS.ProcessEnv){
  if(isAbsolute(command)||/[\\/]/.test(command))return realpath(resolve(cwd,command));
  const {stdout}=await promisify(execFile)(join(process.env.SystemRoot||'C:/Windows','System32/where.exe'),[command],{cwd,env,windowsHide:true,timeout:5000,maxBuffer:16384});
  const path=stdout.trim().split(/\r?\n/)[0];if(!path)throw fail('EXECUTION_SANDBOX_RUNTIME','原生执行程序尚未准备：'+command);return realpath(path);
}
export function sandboxEnvironment(base:NodeJS.ProcessEnv,explicit:NodeJS.ProcessEnv,temporary:string){
  const environment=processEnvironment(Object.fromEntries(Object.entries(base).filter(([name])=>systemKeys.has(name.toLowerCase())||/^LC_[A-Z_]+$/.test(name))),Object.fromEntries(Object.entries(explicit).filter((entry):entry is [string,string]=>entry[1]!==undefined)));
  return processEnvironment(environment,{HOME:temporary,USERPROFILE:temporary,APPDATA:temporary,TEMP:temporary,TMP:temporary,TMPDIR:temporary});
}
/** PSEC follows a granted hard-link name. Inspect untrusted pre-existing files
 * before each command; PSEC denies creating new links to ungranted sources. */
export async function verifySandboxFiles(root:string,signal?:AbortSignal){
  const pending=[root];let entries=0;
  while(pending.length){
    signal?.throwIfAborted();const path=pending.pop()!,info=await lstat(path);
    if(info.isSymbolicLink())continue; // PSEC checks the resolved target.
    if(info.isFile()&&info.nlink>1)throw fail('EXECUTION_SANDBOX_HARDLINK','原生沙箱目录包含硬链接，请先将链接替换为独立文件：'+path);
    if(info.isDirectory())for await(const entry of await opendir(path)){
      if(++entries>250000)throw fail('EXECUTION_SANDBOX_SCAN_LIMIT','原生沙箱目录检查超过单次容量，请缩小工作目录');
      pending.push(join(path,entry.name));
    }
  }
}
export async function nativeSandboxFilesystem({root,state,temporary,readonly=[],writable=[],readOnly=false,shellPath}:{root:string;state:string;temporary:string;readonly?:string[];writable?:string[];readOnly?:boolean;shellPath?:string}){
  if(process.platform!=='win32')throw fail('EXECUTION_SANDBOX_PLATFORM','当前系统尚未配置 Windows MXC 后端');
  root=await realpath(root);state=await realpath(state);
  if(inside(root,state))throw fail('EXECUTION_SANDBOX_SCOPE','原生沙箱工作目录需要与执行器控制目录分别存放');
  const server=fileURLToPath(new URL('../',import.meta.url));
  const runtime=[dirname(fileURLToPath(import.meta.url)),join(server,'package.json'),resolve(server,'../../package.json'),join(server,'node_modules'),resolve(server,'../../node_modules'),join(server,'executor-tools'),process.execPath,
    dirname(getPowerShellConfig().shell),runtimeRoot(state,root),...readonly];
  if(readOnly)runtime.push(root);
  let bash:string|undefined;try{bash=getShellConfig(shellPath).shell;}catch(error){if(shellPath)throw error;}
  if(bash){
    const directory=dirname(bash);
    if(directory.toLowerCase()!==join(process.env.SystemRoot||'C:/Windows','System32').toLowerCase())
      runtime.push(basename(directory).toLowerCase()==='bin'&&basename(dirname(directory)).toLowerCase()==='git'?dirname(directory):directory);
  }
  const readonlyPaths:string[]=[],deniedPaths:string[]=[];
  for(const path of runtime){
    const value=await realpath(path).catch((error:NodeJS.ErrnoException)=>{if(error.code==='ENOENT')return null;throw error;});
    if(value)readonlyPaths.push(value);
  }
  const exists=async(path:string)=>!!await lstat(path).catch((error:NodeJS.ErrnoException)=>{if(error.code==='ENOENT')return null;throw error;});
  for(const name of ['.git','.zelos','.zelos-input','.claude','.pi','.codex','.agents','AGENTS.md'])if(await exists(join(root,name)))readonlyPaths.push(join(root,name));
  for(const name of ['.zelos/settings.json','.zelos/settings.local.json','.claude/settings.json','.claude/settings.local.json','.pi/settings.json','.env'])if(await exists(join(root,name)))deniedPaths.push(join(root,name));
  // Descendant grants remain separate from host control/receipt paths.
  return {readwritePaths:[...readOnly?[]:[root],await realpath(temporary),...await Promise.all(writable.map(path=>realpath(path)))],readonlyPaths:[...new Set(readonlyPaths)],deniedPaths};
}
export const shellSandboxFilesystem=(root:string,state:string,temporary:string,shellPath?:string)=>nativeSandboxFilesystem({root,state,temporary,shellPath});
