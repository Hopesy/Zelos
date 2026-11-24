import {lstat,realpath,mkdir,readFile,writeFile,copyFile} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join,isAbsolute} from 'node:path';
import {randomUUID} from 'node:crypto';
import {hashFile} from './native-runtime.mjs';
import {lockManagedResource} from './storage-resource-lifecycle.mjs';
import {publishBudgetedFile} from './storage-governance.mjs';

export const windowsSandboxRuntime=Object.freeze({version:'1.1.0',arch:'x64',bytes:12700520,sha256:'6d466c6b0109bab4bcace6738e11f886d801ea977346db49707488fcbd3afc8a'});
const source=process.env.ZELOS_MXC_EXECUTABLE;
const fail=(code,message)=>Object.assign(Error(message),{code});
const license=`MIT License

Copyright (c) Microsoft Corporation.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;
const directory=cache=>join(cache,'windows-sandbox',windowsSandboxRuntime.sha256);
async function valid(file){
  const info=await lstat(file).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
  return info?.isFile()&&!info.isSymbolicLink()&&info.size===windowsSandboxRuntime.bytes&&await hashFile(file)===windowsSandboxRuntime.sha256;
}
function platform(){if(process.platform!=='win32'||process.arch!==windowsSandboxRuntime.arch)throw fail('EXECUTION_SANDBOX_PLATFORM','当前平台尚未配置 MXC 原生执行器');}
export async function windowsSandboxExecutable(cache){
  platform();
  if(cache){const file=join(directory(cache),'wxc-exec.exe');if(await valid(file))return file;}
  if(!source)throw fail('EXECUTION_SANDBOX_MISSING','请在执行设备配置 ZELOS_MXC_EXECUTABLE，导入固定版本 MXC 执行器');
  if(!isAbsolute(source))throw fail('EXECUTION_SANDBOX_RUNTIME','MXC 执行器需要绝对路径');
  const file=await realpath(source);if(!await valid(file))throw fail('EXECUTION_SANDBOX_RUNTIME','MXC 执行器摘要或版本校验失败');
  return file;
}
/** Import a verified source into the existing resource ledger. The caller owns
 * its generation lease until the native Job's zero-member proof. */
export async function prepareWindowsSandbox(cache,use,signal){
  platform();const area=join(cache,'windows-sandbox'),target=directory(cache),file=join(target,'wxc-exec.exe');
  const managed=await lockManagedResource(area,target,{category:'capability',family:'windows-sandbox',version:windowsSandboxRuntime.sha256},signal);
  try{
    if(!await valid(file)||await readFile(join(target,'LICENSE.txt'),'utf8').catch(error=>{if(error.code==='ENOENT')return '';throw error;})!==license){
      managed.assertMutable();const input=await windowsSandboxExecutable();await mkdir(target,{recursive:true});
      for(const [output,bytes,write] of [[file,windowsSandboxRuntime.bytes,stage=>copyFile(input,stage,constants.COPYFILE_EXCL)],
        [join(target,'LICENSE.txt'),Buffer.byteLength(license),stage=>writeFile(stage,license,{flag:'wx'})]]){
        const stage=output+'.'+randomUUID()+'.partial';
        await publishBudgetedFile(area,output,stage,{bytes,signal},async active=>{active.throwIfAborted();await write(stage);if(output===file&&!await valid(stage))throw fail('EXECUTION_SANDBOX_RUNTIME','MXC 导入源已变化');});
      }
    }
    return {file,resource:await managed.ready(use)};
  }finally{await managed.release();}
}
