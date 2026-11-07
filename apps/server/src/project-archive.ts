import {ConflictException} from '@nestjs/common';
import {createHash} from 'node:crypto';
import {Readable} from 'node:stream';
import JSZip from 'jszip';
import type {Database,Sql} from './database.js';
import type {FilesService} from './files.js';
import {projectDeliveryEntries} from './project-selection.js';
import {projectTerminalStatuses} from './project-runs.js';
import {deliveryPath} from './delivery-path.js';
import {emptyRelations,relationsProblem} from './project-relations.js';
import {taskCallerDelivery,callerInventoryProblem} from './caller-delivery.js';

/** A transport manifest describes the exact selected revisions, even for a
 * failed or cancelled project. It never presents partial delivery as complete. */
export async function projectArchiveManifest(db:Sql,parent:any) {
  if(!parent.project_sources||parent.parent_task_id)throw new ConflictException('当前任务没有项目原图清单');
  if(!projectTerminalStatuses.includes(parent.status))throw new ConflictException('项目结束后可下载固定版本归档');
  const entries=await projectDeliveryEntries(db,parent),paths=new Set<string>();
  const caller=await taskCallerDelivery(db,parent);
  const files=entries.filter(entry=>entry.deliveryStatus==='verified').flatMap(entry=>entry.delivery.files.map((file:any)=>{
    const path=`drawings/${entry.sha256}/${deliveryPath.parse(file.path)}`;
    if(path.split('/').some(part=>/[<>"|?*]/.test(part)||/[. ]$/.test(part)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)))throw new ConflictException('成果路径无法跨平台恢复：'+path);
    if(paths.has(path.toLowerCase()))throw new ConflictException('项目归档内的成果路径冲突');paths.add(path.toLowerCase());
    return {path,fileId:file.id,sourceId:entry.sourceId,taskId:entry.delivery.taskId,version:file.version,sha256:file.sha256,bytes:file.bytes,
      role:file.sha256===entry.delivery.resultSha256||/\/terminal-result\.xlsx$/.test(path)?'result':'evidence',...(entry.reusedFromTaskId?{reusedFromTaskId:entry.reusedFromTaskId}:{})};
  }));
  return {schemaVersion:'zelos.project-archive.v1',projectTaskId:parent.id,executionStatus:parent.status,
    deliveryStatus:(!caller||!callerInventoryProblem(caller,parent))&&entries.every(entry=>entry.disposition!=='pending'&&['verified','excluded'].includes(entry.deliveryStatus))&&!relationsProblem(parent.project_relations,entries)?'complete':'incomplete',
    reviewStatus:'pending',recognitionAccuracyVerified:false,sourceManifest:parent.project_sources,
    run:parent.project_run?{previousTaskId:parent.project_run.previousTaskId,rootTaskId:parent.project_run.rootTaskId,selectedSourceIds:parent.project_run.selectedSourceIds}:null,
    entries,files,relations:parent.project_relations||emptyRelations()};
}

export async function projectArchive(db:Database,service:FilesService,owner:string,parent:any,signal?:AbortSignal) {
  const manifest=await projectArchiveManifest(db,parent),zip=new JSZip();
  const manifestText=JSON.stringify(manifest,null,2)+'\n';
  if(manifest.files.length>=65534||manifest.files.reduce((size:number,file:any)=>size+file.bytes+Buffer.byteLength(file.path)*4+256,Buffer.byteLength(manifestText))>0xffffffff-16777216)
    throw new ConflictException('项目超过单个 ZIP 的容量，请下载清单后按文件 ID 分批下载');
  const readers:Readable[]=[];
  // The caller explicitly requested a download. Desktop artifacts are fetched
  // only here, one at a time, with their immutable hash; registration stays local.
  for(const file of manifest.files) {
    const registered=await service.get(owner,file.fileId);
    await service.verifyRevision(registered,signal);
    const reader=Readable.from((async function*(){
      signal?.throwIfAborted();
      const bytes=await service.bytes(owner,file.fileId,signal);
      if(bytes.length!==file.bytes||createHash('sha256').update(bytes).digest('hex')!==file.sha256)
        throw Error(`归档文件校验失败：${file.path}`);
      yield bytes;
    })());
    readers.push(reader);zip.file(file.path,reader,{binary:true,createFolders:false});
  }
  zip.file('delivery-manifest.json',manifestText);
  const output=new Readable().wrap(zip.generateNodeStream({type:'nodebuffer',streamFiles:true,compression:'STORE'}));
  const abort=()=>output.destroy(Error('项目下载已中断'));
  const cleanup=()=>{signal?.removeEventListener('abort',abort);for(const reader of readers)reader.destroy();};
  output.once('close',cleanup);signal?.addEventListener('abort',abort,{once:true});
  if(signal?.aborted)abort();
  return output;
}
