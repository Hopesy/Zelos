import {lstat,readdir} from './guarded-fs.mjs';
import {z} from 'zod';
import {readWorkspaceContext} from './workspace-context.js';
import {dirname} from 'node:path';

export const sourceDirectory=z.string().min(1).max(180).transform(value=>value.replaceAll('\\','/')).refine(value=>
  value==='.'||!value.split('/').some(part=>!part||['.','..','.git','.zelos','.zelos-tasks','node_modules'].includes(part)||/[:\x00-\x1f]/.test(part)),'请指定输入文件夹的相对路径');
const internal=new Set(['.git','.zelos','.zelos-input','.claude','.agents','.pi','.zelos-tasks','node_modules','AGENTS.md','AGENTS.override.md','AGENTS.local.md','CLAUDE.md','CLAUDE.local.md','.mcp.json']);
/** Enumerate the explicitly selected input folder. No link traversal, silent
 * truncation, extension filter or filename inference may hide an original. */
export async function sourceInventory(guard:(path:string)=>Promise<string>,directory:string,signal:AbortSignal){
  const base=sourceDirectory.parse(directory),queue=[base],files:{path:string;hash:string;size:number}[]=[];
  let directories=0;
  while(queue.length){
    signal.throwIfAborted();const folder=queue.shift()!;
    if(++directories>2000)throw Error('输入文件夹超过 2000 个目录，请缩小明确的输入范围');
    const absolute=folder==='.'?dirname(await guard('AGENTS.md')):await guard(folder),info=await lstat(absolute);
    if(!info.isDirectory()||info.isSymbolicLink())throw Error('输入文件夹必须是授权目录内的实际文件夹');
    for(const entry of await readdir(absolute,{withFileTypes:true})){
      signal.throwIfAborted();if(internal.has(entry.name))continue;
      // The workspace-level output directory is reserved by the fixed delivery
      // contract. An explicitly selected deliverables/ input remains readable.
      if(folder==='.'&&entry.isDirectory()&&entry.name.toLowerCase()==='deliverables')continue;
      const path=folder==='.'?entry.name:folder+'/'+entry.name;
      if(path.length>220)throw Error('输入相对路径超过 220 字符：'+path);
      if(entry.isSymbolicLink())throw Error('输入清单不能跟随符号链接：'+path);
      if(entry.isDirectory()){queue.push(path);continue;}
      if(!entry.isFile())throw Error('输入清单包含非普通文件：'+path);
      if(files.length>=100)throw Error('输入文件夹超过 100 个文件，未截断清单；请明确缩小范围');
      const value=await readWorkspaceContext(guard,path,signal,128*1024*1024);files.push({path,hash:value.info.hash,size:value.info.size});
    }
  }
  return files.sort((a,b)=>a.path.localeCompare(b.path));
}
