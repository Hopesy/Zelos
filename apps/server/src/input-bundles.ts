import type {Sql} from './database.js';
import type {FilesService} from './files.js';
import {bundleLimits,inputBundleReferences,type InputBundleReference} from './input-bundle-contract.js';
import {inspectInputBundle,expandInputBundle} from './input-bundle-archive.mjs';

export async function inspectInputBundles(files:FilesService,owner:string,references:InputBundleReference[],ids:string[],signal?:AbortSignal){
  const inspected=[];let bytes=0,count=0;
  for(const reference of references){
    if(!ids.includes(reference.fileId))throw Error('输入包须包含在显式 fileIds 中');
    const file=await files.get(owner,reference.fileId);
    if(file.device_id||file.content_hash!==reference.sha256)throw Error('输入包须先上传且 SHA256 与上传记录一致');
    const checked=await inspectInputBundle(file.path,reference,signal);bytes+=checked.bytes;count+=checked.manifest.files.length;
    if(bytes>bundleLimits.total||count>bundleLimits.totalFiles)throw Error('任务输入包总大小或文件数超过上限');
    inspected.push({reference,archive:file.path,checked});
  }
  return inspected;
}

export async function taskInputBundles(db:Sql,task:any):Promise<InputBundleReference[]>{
  const ids=task.parent_task_id?task.subtask_spec?.inputFileIds||[]:task.file_ids||[];
  if(!ids.length)return [];
  const row=(await db.query('SELECT request FROM a2a_tasks WHERE task_id=$1 AND owner_id=$2',
    [task.parent_task_id||task.id,task.owner_id])).rows[0];
  return inputBundleReferences.parse(row?.request?.inputBundles||[]).filter(item=>ids.includes(item.fileId));
}

export async function prepareTaskInputBundles(db:Sql,files:FilesService,task:any,root:string,desktop:boolean,signal:AbortSignal){
  const references=await taskInputBundles(db,task);if(!references.length)return {text:'',fileIds:[] as string[]};
  if(desktop)throw Error('调用方输入包使用服务端执行环境');
  const inspected=await inspectInputBundles(files,task.owner_id,references,references.map(item=>item.fileId),signal),paths=[];
  for(const {reference,archive,checked} of inspected){
    const expanded=await expandInputBundle(archive,reference,root,signal,checked);
    paths.push(JSON.stringify({fileId:reference.fileId,...expanded,manifest:expanded.path+'/bundle-manifest.json',sha256:reference.sha256}));
  }
  return {fileIds:references.map(item=>item.fileId),text:'\n\n调用方输入包已按清单和 SHA256 校验并展开。先用 read 阅读 manifest，按需读取文本与图像；清单中的相对路径以各包 path 为根。来源清点使用显式 fileId，将输入包登记为 reference。派发时显式传递原件及对应输入包的完整 fileId，宿主会在子任务中准备相同路径：\n'+paths.join('\n')};
}
