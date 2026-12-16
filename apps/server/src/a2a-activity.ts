import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Database } from './database.js';
import { taskDescendantSql } from './task-questions.js';
import { ModelsService } from './models.js';
import { ServiceResources } from './service-resources.js';
import { Config } from './config.js';
import { modelSecrets } from './model-headers.js';
import { mcpSecrets } from './mcp-schema.js';
import { diagnostic, redactDiagnosticText } from './agent-observation.js';
import { compileWorkspaceResources } from './workspace-resources.js';

export const activityVersion = 'zelos.task-activity.v1';
const types = ['tool_prepare','tool_start','tool_end','tool_receipt','receipt_resolution','execution','state',
  'question','question_answer','service_resources','resources_ready','model_request','agent_retry','agent_compaction','extension_notice'];
const typeSql = types.map(type=>`'${type}'`).join(',');
const membership = `(t.id=p.id OR ${taskDescendantSql('t','p')}) AND t.owner_id=$2`;
const credentialKey = /(?:api.?key|password|authorization|secret|token|cookie|credential|headers|private.?key)/i;
const pick = (value:any, keys:string[]) => Object.fromEntries(keys.filter(key=>value?.[key]!==undefined).map(key=>[key,value[key]]));
const scalars = (value:any, keys:string[]) => Object.fromEntries(Object.entries(pick(value,keys)).filter(([,v])=>typeof v==='string'||typeof v==='boolean'||typeof v==='number'&&Number.isFinite(v)));
const connectionSecrets=(connection:any)=>[...mcpSecrets(connection),connection.oauth?.clientSecret||''];

function cursor(root:string, sequence:string){return Buffer.from(JSON.stringify({v:1,task:root,sequence})).toString('base64url');}
function position(root:string, after:unknown){
  if(after===undefined)return '0';
  try {
    if(typeof after!=='string'||!after||after.length>1024||!/^[\w-]+$/.test(after))throw Error();
    const value=JSON.parse(Buffer.from(after,'base64url').toString());
    if(value.v!==1||value.task!==root||typeof value.sequence!=='string'||! /^(0|[1-9][0-9]{0,18})$/.test(value.sequence)||BigInt(value.sequence)>9223372036854775807n)throw Error();
    return value.sequence;
  }catch{throw new BadRequestException('活动游标无效，请使用该任务返回的 nextCursor');}
}

/** Text summaries are bounded and independent of native results and history. */
export function activityProjection(row:any,secrets:string[]){
  const clean=(value:any,depth=0):any=>{
    if(depth>10)return '[nested content omitted]';
    if(typeof value==='string')return redactDiagnosticText(value,secrets)
      .replace(/((?:refresh[_-]?token|client[_-]?secret|token|credential|private[_-]?key)["']?\s*[=:]\s*["']?)[^\s,"'}]+/gi,'$1[REDACTED]')
      .replace(/(--(?:api[_-]?key|password|secret|token|access[_-]?token|refresh[_-]?token)\s+)(?:"[^"]*"|'[^']*'|\S+)/gi,'$1[REDACTED]')
      .replace(/data:[^\s;,]+;base64,[A-Za-z0-9+/=]+/g,'[media omitted]');
    if(!value||typeof value!=='object')return value;
    if(['image','audio'].includes(value.type))return {type:value.type,mimeType:clean(value.mimeType),notice:'媒体内容通过文件接口读取'};
    if(['thinking','reasoning'].includes(value.type))return {type:value.type,notice:'仅提供活动指标'};
    if(typeof value.blob==='string')return {notice:'二进制内容通过文件接口读取'};
    if(Array.isArray(value))return value.slice(0,100).map(item=>clean(item,depth+1));
    return Object.fromEntries(Object.entries(value).slice(0,100).map(([key,item])=>[clean(key),credentialKey.test(key)?'[REDACTED]':clean(item,depth+1)]));
  };
  const text=(value:any,limit=500)=>typeof value==='string'?clean(value).slice(0,limit):undefined;
  const summary=(value:any)=>{
    if(value==null)return undefined;
    const original=typeof value?.text==='string'?value:undefined;
    let body=original?original.text:value;
    if(typeof body==='string'){try{body=JSON.parse(body);}catch{/* Plain tool text. */}}
    const result=diagnostic(clean(body),secrets,2000);
    return {...result,truncated:result.truncated||!!original?.truncated};
  };
  const d=row.data||{},tool=row.type.startsWith('tool_');
  const item:any={eventId:String(row.event_id),sequence:String(row.sequence),taskId:row.task_id,
    parentTaskId:row.parent_task_id||null,type:row.type,at:new Date(row.created).toISOString(),
    runId:text(d.runId),callId:tool?text(d.callId||d.id):undefined,parentCallId:text(d.parentToolCallId),
    name:text(d.name),label:text(d.label),executionTarget:text(d.executionTarget),phase:text(d.phase),status:text(d.status)};
  if(typeof d.durationMs==='number'&&Number.isFinite(d.durationMs))item.durationMs=Math.max(0,d.durationMs);
  if(d.error!=null)item.error=typeof d.error==='boolean'?d.error:summary(d.error);
  if(tool){
    item.input=summary(d.input??d.args);item.output=summary(d.output);
    if(row.type==='tool_receipt')item.receipt=clean(pick(d,['key','status','callId','providerCallId','entryId','digest','intentDigest','resolution']));
  }else if(row.type==='model_request'){
    item.request=scalars(d,['requestId','purpose','provider','model','outcome','startedAt']);
    // Only metric fields from the Pi observer are public. Prompt payloads stay in Pi.
    item.request.input={...scalars(d.input,['source','method','imageCount','toolCount','estimatedTokens']),
      categories:scalars(d.input?.categories,['system','toolSchema','skillCatalog','skillContent','history','images'])};
    item.request.timing=scalars(d.timing,['source','durationMs','firstEventMs','firstContentMs','firstTextMs','nativeFirstEventMs']);
    item.request.usage=scalars(d.usage,['source','input','output','cacheRead','cacheWrite','cacheHitRatio']);
    item.request.cost=scalars(d.cost,['source','total']);
  }else if(row.type==='agent_retry'){
    item.retry=scalars(d,['attempt','maxAttempts','delayMs','messageId']);
  }else if(row.type==='agent_compaction'){
    item.compaction=scalars(d,['reason','success','aborted','fromExtension','entryId','tokensBefore','estimatedTokensAfter','requestCount','timingSource','tokenSource']);
    item.compaction.usage=scalars(d.usage,['input','output','cacheRead','cacheWrite']);
  }else if(row.type==='receipt_resolution')item.receipt=scalars(d,['receiptId','key','outcome','at']);
  else if(row.type==='question'||row.type==='question_answer')item.question=clean(pick(d,['id','questionId','title','kind','options','answer']));
  else {
    item.summary=summary(d.summary??d.message??d.label);
    if(row.type==='service_resources'||row.type==='resources_ready')item.resources=scalars(d.serviceResources||d,['name','revision','digest','aborted']);
  }
  // Defense in depth for string-valued metadata, including historical events.
  // Keep token *counts* intact; credential filtering applies to arbitrary payloads above.
  return {...JSON.parse(JSON.stringify(item,(_key,value)=>typeof value==='string'?text(value,2400):value)),
    eventId:String(row.event_id),sequence:String(row.sequence),taskId:row.task_id,parentTaskId:row.parent_task_id||null,type:row.type,at:new Date(row.created).toISOString()};
}

@Injectable()
export class A2AActivity {
  constructor(@Inject(Database) private db:Database,@Inject(ModelsService) private models:ModelsService,
    @Inject(ServiceResources) private resources:ServiceResources,@Inject(Config) private config:Config){}

  async list(owner:string,root:string,after?:unknown,rawLimit?:unknown){
    if(!await this.db.one('SELECT task_id FROM a2a_tasks WHERE task_id=$1 AND owner_id=$2',[root,owner]))throw new NotFoundException('任务不存在');
    const start=position(root,after),limit=rawLimit===undefined?100:Number(rawLimit);
    if(rawLimit!==undefined&&(typeof rawLimit!=='string'||!/^\d+$/.test(rawLimit))||!Number.isInteger(limit)||limit<1||limit>200)throw new BadRequestException('活动分页 limit 范围为 1–200');
    const page=await this.db.transaction(async tx=>{
      const link=(await tx.query('SELECT task_id FROM a2a_tasks WHERE task_id=$1 AND owner_id=$2 FOR UPDATE',[root,owner])).rows[0];
      if(!link)throw new NotFoundException('任务不存在');
      // Serialise discovery per A2A root. Event IDs can commit out of order on PG;
      // indexing all unseen committed events also picks up a late, smaller ID.
      const pending=(await tx.query(`SELECT e.id::text AS id FROM events e JOIN tasks t ON t.id=e.task_id JOIN tasks p ON p.id=$1
        WHERE ${membership} AND e.type IN (${typeSql}) AND NOT EXISTS(SELECT 1 FROM a2a_activity a WHERE a.root_task_id=$1 AND a.event_id=e.id)
        ORDER BY e.id LIMIT 201`,[root,owner])).rows;
      let sequence=BigInt((await tx.query('SELECT COALESCE(max(sequence),0)::text AS n FROM a2a_activity WHERE root_task_id=$1',[root])).rows[0].n);
      if(BigInt(start)>sequence)throw new BadRequestException('活动游标超出已保存范围');
      const values:any[]=[],tuples:string[]=[];
      for(const event of pending.slice(0,200)){
        const index=values.length;values.push(root,String(++sequence),event.id);tuples.push(`($${index+1},$${index+2},$${index+3})`);
      }
      if(tuples.length)await tx.query('INSERT INTO a2a_activity(root_task_id,sequence,event_id) VALUES '+tuples.join(','),values);
      const rows=(await tx.query(`SELECT a.sequence::text AS sequence,e.id::text AS event_id,e.task_id,e.type,e.created,e.data-'result'-'presentation' AS data,t.parent_task_id
        FROM a2a_activity a JOIN events e ON e.id=a.event_id JOIN tasks t ON t.id=e.task_id JOIN tasks p ON p.id=$1
        WHERE a.root_task_id=$1 AND ${membership} AND a.sequence>$3 ORDER BY a.sequence LIMIT $4`,[root,owner,start,limit+1])).rows;
      return {rows:rows.slice(0,limit),hasMore:rows.length>limit||pending.length>200};
    });
    const accountSecrets:string[]=[];
    const servers=await this.db.rows('SELECT connection FROM mcp_servers WHERE owner_id=$1',[owner]);
    for(const server of servers)accountSecrets.push(...connectionSecrets(JSON.parse(this.config.decrypt(server.connection))));
    const grants=await this.db.rows('SELECT o.secret FROM mcp_oauth o JOIN mcp_servers s ON s.id=o.server_id WHERE s.owner_id=$1',[owner]);
    for(const grant of grants){const state=JSON.parse(this.config.decrypt(grant.secret)).state;accountSecrets.push(...Object.values(pick(state?.tokens,['access_token','refresh_token','id_token'])).filter((v):v is string=>typeof v==='string'));}
    const byTask=new Map<string,string[]>();
    for(const id of new Set<string>(page.rows.map(row=>row.task_id))){
      const secrets=[...accountSecrets,...modelSecrets(await this.models.resolveTask(owner,id))],snapshot=await this.resources.task(owner,id);
      if(snapshot){secrets.push(...snapshot.mcp.flatMap(server=>connectionSecrets(server.connection)));const settings=compileWorkspaceResources(snapshot.resources,'cloud').executionSettings;
        secrets.push(...Object.values(settings.env||{}).filter((v):v is string=>typeof v==='string'));}
      byTask.set(id,[...new Set(secrets.filter(Boolean))].sort((a,b)=>b.length-a.length));
    }
    const items=page.rows.map(row=>activityProjection(row,byTask.get(row.task_id)||[]));
    return {schemaVersion:activityVersion,taskId:root,items,nextCursor:cursor(root,page.rows.at(-1)?.sequence||start),hasMore:page.hasMore};
  }
}
