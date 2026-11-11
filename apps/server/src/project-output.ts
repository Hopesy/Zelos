import {createHash} from 'node:crypto';
import {extname,posix,resolve,relative,sep,isAbsolute} from 'node:path';
import {readFile,lstat,realpath} from 'node:fs/promises';
import {Readable} from 'node:stream';
import JSZip from 'jszip';
import type {z} from 'zod';
import {outputSchema,outputSummarySchema} from './project-contracts.js';
import {permissionDigest} from './tool-permissions.js';
import {callerResultName} from './caller-delivery-contract.js';
import {safeStorageDirectory} from './storage-ledger.mjs';
import {reserveStorageWrite} from './storage-governance.mjs';
import {writeImmutableStorageFile,replaceStorageFile} from './storage-writes.mjs';
import {preparationLock} from './resource-preparation.mjs';
import {storageWriteError} from './storage-errors.mjs';

export type ProjectOutput=z.infer<typeof outputSchema>;
type OutputFile=ProjectOutput['files'][number];
const sha=(bytes:string|Buffer)=>createHash('sha256').update(bytes).digest('hex');
const json=(value:unknown)=>Buffer.from(JSON.stringify(value,null,2)+'\n');
export const projectOutputNames=['manifest.json','summary.json','sources.json','relations.json','checksums.sha256'] as const;

/** Normalize verified revisions into a machine-owned layout. Legacy child task
 * directories remain valid inputs; names and titles never determine identity. */
export function buildProjectOutput(archive:any,version=1):ProjectOutput {
  const files:OutputFile[]=[],drawings:ProjectOutput['drawings']=[],paths=new Set<string>(),keys=new Set<string>();
  for(const entry of archive.entries){
    if(entry.deliveryStatus!=='verified')continue;
    const proof=entry.delivery;
    const digital=proof.scope?.contract==='zelos.digitized-drawing.v1';
    const caller=proof.scope?.contract==='zelos.caller-output.v1';
    const resultName=caller?callerResultName.parse(proof.scope.resultFile):digital?'digitization-result.json':'terminal-result.json';
    const results=proof.files.filter((file:any)=>posix.basename(file.path)===resultName&&file.sha256===proof.resultSha256);
    if(results.length!==1)throw Error('核验交付缺少唯一的标准结果 JSON：'+entry.sourceId);
    const taskDirectory=posix.dirname(results[0].path),prefix=taskDirectory==='.'?'':taskDirectory+'/';
    const directory='drawings/'+entry.sha256.slice(0,16);
    if(keys.has(directory))throw Error('原图目录身份冲突');keys.add(directory);
    const selected=archive.files.filter((file:any)=>file.sourceId===entry.sourceId);
    for(const file of selected){
      const original=proof.files.find((item:any)=>item.id===file.fileId);
      if(!original)throw Error('文件未包含在当前核验交付中');
      const suffix=original.path.startsWith(prefix)?original.path.slice(prefix.length):'attachments/'+sha(original.path).slice(0,16)+extname(original.path).toLowerCase();
      const path=directory+'/'+suffix;
      if(paths.has(path.toLowerCase()))throw Error('标准交付路径冲突：'+path);paths.add(path.toLowerCase());
      files.push({...file,path,originalPath:original.path});
    }
    const result=directory+'/'+resultName,spreadsheet=directory+'/terminal-result.xlsx';
    if(!paths.has(result.toLowerCase())||!digital&&!caller&&!paths.has(spreadsheet.toLowerCase()))throw Error('标准交付缺少必需成果');
    drawings.push(caller?{sourceId:entry.sourceId,directory,result,format:'zelos.caller-output.v1'}:digital?{sourceId:entry.sourceId,directory,result,format:'zelos.digitized-drawing.v1'}:{sourceId:entry.sourceId,directory,result,spreadsheet});
  }
  files.sort((a,b)=>a.path.localeCompare(b.path,'en'));drawings.sort((a,b)=>a.sourceId.localeCompare(b.sourceId,'en'));
  const rootDirectory=`deliverables/${archive.projectTaskId}`;
  const core={...archive,schemaVersion:'zelos.project-output.v1',rootDirectory,manifestPath:rootDirectory+'/manifest.json',version,files,drawings};
  const revision=sha(permissionDigest(core)),revisionDirectory=`${rootDirectory}/r${version}-${revision.slice(0,16)}`;
  return outputSchema.parse({...core,revision,revisionDirectory});
}

export function projectOutputDocuments(manifest:ProjectOutput):Map<string,Buffer>{
  const entries=manifest.entries;
  const documents=new Map<string,Buffer>([
    ['manifest.json',json(manifest)],
    ['summary.json',json(outputSummarySchema.parse({schemaVersion:'zelos.project-summary.v1',projectTaskId:manifest.projectTaskId,revision:manifest.revision,version:manifest.version,
      executionStatus:manifest.executionStatus,deliveryStatus:manifest.deliveryStatus,reviewStatus:manifest.reviewStatus,recognitionAccuracyVerified:false,
      totals:{sources:entries.length,selected:entries.filter(e=>e.disposition==='process').length,verified:entries.filter(e=>e.deliveryStatus==='verified').length,
        excluded:entries.filter(e=>e.disposition==='excluded').length,references:entries.filter(e=>e.disposition==='reference').length,
        pending:entries.filter(e=>e.disposition==='pending').length,unverified:entries.filter(e=>e.disposition==='process'&&e.deliveryStatus!=='verified').length},
      drawings:entries.map(({delivery,...entry})=>({...entry,output:manifest.drawings.find(d=>d.sourceId===entry.sourceId)||null}))}))],
    ['sources.json',json(manifest.sourceManifest)],['relations.json',json(manifest.relations)],
  ]);
  const checks=[...manifest.files.map(file=>`${file.sha256}  ${file.path}`),...[...documents].map(([name,bytes])=>`${sha(bytes)}  ${name}`)];
  documents.set('checksums.sha256',Buffer.from(checks.sort().join('\n')+'\n'));return documents;
}

export function checkOutputBytes(file:OutputFile,bytes:Buffer){
  if(bytes.length!==file.bytes||sha(bytes)!==file.sha256)throw Error('交付文件大小或 SHA256 校验失败：'+file.path);
  return bytes;
}

/** ZIP and directory exports use the same documents, paths and byte checks. */
export function projectOutputArchive(manifest:ProjectOutput,read:(file:OutputFile)=>Promise<Buffer>,signal?:AbortSignal){
  const zip=new JSZip(),documents=projectOutputDocuments(manifest),readers:Readable[]=[];
  const total=manifest.files.reduce((size,file)=>size+file.bytes+Buffer.byteLength(file.path)*4+1024,0)+[...documents.values()].reduce((size,bytes)=>size+bytes.length,0);
  if(manifest.files.length+documents.size>=65534||total>0xffffffff-16777216)throw Error('交付包超过 ZIP 容量，请使用标准清单与逐文件下载');
  for(const file of manifest.files){
    const stream=Readable.from((async function*(){signal?.throwIfAborted();yield checkOutputBytes(file,await read(file));})());
    readers.push(stream);zip.file(`${manifest.revisionDirectory}/${file.path}`,stream,{binary:true,createFolders:false});
  }
  for(const [name,bytes] of documents)zip.file(`${manifest.revisionDirectory}/${name}`,bytes);
  zip.file(manifest.manifestPath,documents.get('manifest.json')!);
  const stream=new Readable().wrap(zip.generateNodeStream({type:'nodebuffer',streamFiles:true,compression:'STORE'}));
  const abort=()=>stream.destroy(Error('交付下载已中断'));
  stream.once('close',()=>{signal?.removeEventListener('abort',abort);for(const reader of readers)reader.destroy();});
  signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();return stream;
}

/** Resolve every component below the selected workspace, including existing
 * parents. Generated exports never follow directory junctions or symlinks. */
async function outputPath(root:string,path:string){
  if(path.includes('\\')||path.split('/').some(part=>!part||part==='.'||part==='..'||/[:\x00-\x1f<>"|?*]/.test(part)||/[. ]$/.test(part)||/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part)))throw Error('标准交付路径无效');
  const target=resolve(root,path),rel=relative(root,target);
  if(!rel||isAbsolute(rel)||rel==='..'||rel.startsWith('..'+sep))throw Error('标准交付路径超出工作空间');
  let current=root;
  for(const part of path.split('/')){
    current=resolve(current,part);
    const stat=await lstat(current).catch((error:any)=>{if(error.code!=='ENOENT')throw error;return undefined;});
    if(stat?.isSymbolicLink())throw Error('标准交付路径包含符号链接或目录联接');
  }
  return target;
}

/** Write immutable revisions first, then atomically publish the fixed manifest.
 * An interrupted export leaves the previous entrypoint usable. */
export async function writeProjectOutput(root:string,raw:unknown,read:(file:OutputFile)=>Promise<Buffer>,signal?:AbortSignal,
  budget?:(request:{bytes:number;files:number;signal?:AbortSignal})=>ReturnType<typeof reserveStorageWrite>,onEffect?:()=>void){
  const manifest=outputSchema.parse(raw);
  // Strip output-only keys before recomputing the host-generated contract.
  const {rootDirectory,manifestPath,revisionDirectory,revision,version,drawings,...archive}=manifest;
  const expected=buildProjectOutput({...archive,schemaVersion:'zelos.project-archive.v1'},version);
  if(permissionDigest(manifest)!==permissionDigest(expected))throw Error('标准交付索引身份或路径无效');
  signal?.throwIfAborted();root=await realpath(root);
  const directory=await outputPath(root,rootDirectory);await safeStorageDirectory(directory,{create:true});
  const release=await preparationLock(directory,resolve(directory,'.publish.lock'),signal);
  let reservation:Awaited<ReturnType<typeof reserveStorageWrite>>|undefined,retainedBytes=0,retainedFiles=0,completed=false,cleanupRequired=false;
  try{
    const documents=projectOutputDocuments(manifest),fixed=documents.get('manifest.json')!;
    const target=await outputPath(root,manifestPath),previousInfo=await lstat(target).catch((error:any)=>{if(error.code!=='ENOENT')throw error;return undefined;});
    if(previousInfo&&(!previousInfo.isFile()||previousInfo.nlink!==1))throw Error('标准交付索引文件类型无效');
    const previousBytes=previousInfo?await readFile(target):undefined,previous=previousBytes?JSON.parse(previousBytes.toString()):undefined;
    if(previous?.version>version)throw Error('较新的交付索引已发布，保留当前版本');
    const plans:{path:string;bytes:number;hash:string;file?:OutputFile;content?:Buffer}[]=[
      ...manifest.files.map(file=>({path:`${revisionDirectory}/${file.path}`,bytes:file.bytes,hash:file.sha256,file})),
      ...[...documents].map(([name,content])=>({path:`${revisionDirectory}/${name}`,bytes:content.length,hash:sha(content),content}))];
    const pending:typeof plans=[];
    for(const plan of plans){
      signal?.throwIfAborted();const path=await outputPath(root,plan.path),info=await lstat(path).catch((error:any)=>{if(error.code!=='ENOENT')throw error;return undefined;});
      if(!info){pending.push(plan);continue;}
      if(!info.isFile()||info.nlink!==1||info.size!==plan.bytes||sha(await readFile(path))!==plan.hash)throw Error('已发布版本的文件内容发生变化：'+plan.path);
    }
    const replace=!previousBytes?.equals(fixed),bytes=pending.reduce((sum,plan)=>sum+plan.bytes,replace?fixed.length:0),files=pending.length+(replace?1:0);
    // Admission covers the entire missing revision and the fixed entrypoint's
    // temporary copy while its previous version remains available.
    if(files){const request={bytes,files,signal};reservation=budget?await budget(request):await reserveStorageWrite(directory,request);}
    const activeSignal=reservation?.signal||signal;
    const observe=async()=>{await reservation?.observe({actualBytes:retainedBytes,actualFiles:retainedFiles});};
    for(const plan of pending){
      await reservation!.check();activeSignal?.throwIfAborted();
      const content=plan.content||checkOutputBytes(plan.file!,await read(plan.file!));
      onEffect?.();const result=await writeImmutableStorageFile(root,await outputPath(root,plan.path),content,{signal:activeSignal,expectedHash:plan.hash});
      if(result.created){retainedBytes+=result.size;retainedFiles++;}await observe();
    }
    if(replace){
      await reservation!.check();activeSignal?.throwIfAborted();onEffect?.();
      const result=await replaceStorageFile(root,target,fixed,{signal:activeSignal,beforePublish:async()=>{
        const latest=await readFile(await outputPath(root,manifestPath)).catch((error:any)=>{if(error.code!=='ENOENT')throw error;return undefined;});
        if(Boolean(latest)!==Boolean(previousBytes)||latest&&!latest.equals(previousBytes!))throw Error('发布期间交付索引已变化，请重新发布');
      }});
      if(result.created){retainedBytes+=Math.max(0,fixed.length-(previousBytes?.length||0));retainedFiles+=previousBytes?0:1;}await observe();
    }
    completed=true;return {manifestPath,revisionDirectory,revision,version,files:manifest.files.length,deliveryStatus:manifest.deliveryStatus};
  }catch(error:any){cleanupRequired=!!error.storageCleanupRequired;throw storageWriteError(error);}
  finally{
    try{if(reservation){if(cleanupRequired)await reservation.abandon();else await reservation.finish({actualBytes:retainedBytes,actualFiles:retainedFiles,outcome:completed?'completed':reservation.signal.aborted?'cancelled':'failed'});}}
    finally{await release();}
  }
}
