import {createHash} from 'node:crypto';
import {posix} from 'node:path';
import {readFile} from 'node:fs/promises';
import type {Sql} from './database.js';
import {callerDeliveryContract,callerOutputDocument,type ResolvedDeliveryContract} from './caller-delivery-contract.js';
import {callerDeliveryTemplate,callerScope} from './caller-delivery-template.mjs';
import {validateSchema} from './a2a-contract.js';
import {permissionDigest} from './tool-permissions.js';
import {deliveryPath} from './delivery-path.js';

async function verifierChecksum(){
  // Fingerprint the executing source/package tree. The source worker resolves
  // .js imports through tsx, while filesystem reads need the actual extension.
  const sourceMode=new URL(import.meta.url).pathname.endsWith('.ts');
  const code=await Promise.all(['caller-delivery.js','caller-delivery-contract.js','caller-delivery-template.mjs','a2a-contract.js','delivery-path.js']
    .map(name=>readFile(new URL(sourceMode?name.replace(/\.js$/,'.ts'):name,import.meta.url))));
  return createHash('sha256').update(Buffer.concat(code)).digest('hex');
}

export async function taskCallerDelivery(db:Sql,parent:any):Promise<ResolvedDeliveryContract|undefined>{
  if(parent.source==='a2a') {
    const link=(await db.query('SELECT request FROM a2a_tasks WHERE task_id=$1 AND owner_id=$2',[parent.id,parent.owner_id])).rows[0];
    if(link?.request?.projectDelivery)return callerDeliveryContract.parse(link.request.projectDelivery);
  }
  if(!parent.scene_context?.projectDelivery)return;
  const template=callerDeliveryTemplate.parse(parent.scene_context.projectDelivery);
  validateSchema(template.resultSchema);
  const sources=(parent.project_sources?.sources||[]).filter((source:any)=>source.disposition==='process').flatMap((source:any)=>{
    const scope=callerScope.parse(source.document);
    return source.references.map((reference:any)=>({...reference,sha256:source.sha256,...scope}));
  });
  return {...template,sources,scopeBasis:'scene-preflight-declared'};
}

const sourceMatches=(expected:ResolvedDeliveryContract['sources'][number],source:any)=>
  source.sourceId===`sha256:${expected.sha256}`&&source.references.some((ref:any)=>expected.fileId?ref.fileId===expected.fileId:expected.path&&ref.path===expected.path);

export function callerInventoryProblem(contract:ResolvedDeliveryContract,parent:any){
  const sources=parent.project_sources?.sources;
  if(!sources)return '调用方项目请先登记完整原件及辅助附件，再逐原件派发和核验';
  for(const expected of contract.sources){
    const source=sources.find((item:any)=>sourceMatches(expected,item));
    if(!source||!['process','excluded'].includes(source.disposition))return '合同原件需要登记为 process 或带依据的 excluded：'+(expected.fileId||expected.path);
  }
  if(sources.some((source:any)=>source.disposition==='process'&&!contract.sources.some(expected=>source.sourceId===`sha256:${expected.sha256}`)))
    return '项目待处理原件需要与调用方固定的来源清单一致';
  return null;
}

type ReadFile=(path:string,limit?:number)=>Promise<{bytes:Buffer;info:{hash:string;size:number}}>;
/** Only reads guarded workspace bytes. The caller schema is evaluated locally;
 * this verifier runs no task-provided code and acquires no business runtime. */
export async function verifyCallerDelivery(contract:ResolvedDeliveryContract,source:any,sourcePath:string,directory:string,read:ReadFile){
  const expected=contract.sources.find(item=>sourceMatches(item,source));
  if(!expected)throw Error('子任务原件与调用方固定来源清单不一致');
  const original=await read(sourcePath,128*1024*1024);
  if(original.info.hash!==expected.sha256||original.info.size!==source.bytes)throw Error('子任务原件字节与登记版本不一致');
  const resultPath=posix.join(deliveryPath.parse(directory),contract.resultFile),result=await read(resultPath);
  const parsed=callerOutputDocument.parse(JSON.parse(result.bytes.toString('utf8')));
  if(parsed.sourceId!==source.sourceId||parsed.scope.kind!==expected.kind||parsed.scope.pageCount!==expected.pageCount)
    throw Error('调用方成果的原件身份或完整页范围与提交约定不一致');
  const validate=validateSchema(contract.resultSchema);
  if(!validate(parsed.data))throw Error('调用方成果数据未通过固定 Schema：'+JSON.stringify(validate.errors).slice(0,2000));
  const files=[{path:resultPath,size_bytes:result.info.size,sha256:result.info.hash},
    {path:sourcePath,size_bytes:original.info.size,sha256:original.info.hash}];
  const seen=new Set(files.map(file=>file.path.toLowerCase()));let total=result.info.size;
  for(const attachment of parsed.attachments){
    const path=posix.join(directory,attachment.path),key=path.toLowerCase();
    if(seen.has(key))throw Error('调用方交付附件路径重复');seen.add(key);
    total+=attachment.bytes;if(total>64*1024*1024)throw Error('调用方交付超过 64 MiB，请缩小成果附件范围');
    const value=await read(path);
    if(value.info.size!==attachment.bytes||value.info.hash!==attachment.sha256)throw Error('调用方交付附件摘要或大小不一致：'+attachment.path);
    files.push({path,size_bytes:value.info.size,sha256:value.info.hash});
  }
  return {schema_version:'zelos.drawing-delivery.v1',source_id:source.sourceId,delivery_valid:true,recognition_accuracy_verified:false,
    result_json_sha256:result.info.hash,files,errors:[],warnings:[],diagnostics:[],verifierChecksum:await verifierChecksum(),
    scope:{...parsed.scope,contract:contract.format,resultFile:contract.resultFile,contractDigest:createHash('sha256').update(permissionDigest(contract)).digest('hex'),
      verification:'schema-and-integrity',scopeBasis:contract.scopeBasis||'caller-declared',businessValidation:'receiver-required'}};
}

export function callerDeliveryPrompt(contract:ResolvedDeliveryContract){
  return `\n\n调用方项目交付合同：${JSON.stringify(contract)}\n每份完整原件由一个独立子任务处理。将以下封装写入子任务成果目录中的 ${contract.resultFile}：`+
    `{"schemaVersion":"zelos.caller-output.v1","sourceId":"sha256:<原件哈希>","scope":{"kind":"<合同中的类型>","pageCount":<合同中的完整页数>},"data":<遵循 resultSchema 的业务对象>,"attachments":[] }。`+
    '额外交付文件列入 attachments，每项包含相对于成果目录的 path、sha256、bytes。主任务在子任务成功结束后调用 verify_project_delivery，再沿现有项目标准交付发布。将本合同与相关来源声明传给子任务；接收方继续执行其业务验证。';
}
