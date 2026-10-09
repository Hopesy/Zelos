import type { SessionManager } from '@earendil-works/pi-coding-agent';
import type { Database } from './database.js';
import { navigationPresentation } from './conversation-presentation.js';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import type {FilesService} from './files.js';

export async function nativeImageFile(db:Database,files:FilesService,task:any,messageId:string,index:number,part:any,existingFileId?:string){
  const ext=({'image/png':'png','image/jpeg':'jpg','image/webp':'webp','image/gif':'gif'} as Record<string,string>)[part.mimeType];
  if(!ext)throw Error('此图片格式暂不支持展示，原始内容仍保存在会话中');
  const bytes=Buffer.from(part.data,'base64'),hash=createHash('sha256').update(bytes).digest('hex'),name=`message-${messageId}-${index}.${ext}`;
  const previous=existingFileId
    ? await db.one('SELECT * FROM files WHERE id=$1 AND task_id=$2 AND owner_id=$3 AND content_hash=$4',[existingFileId,task.id,task.owner_id,hash])
    : await db.one('SELECT * FROM files WHERE task_id=$1 AND owner_id=$2 AND name=$3 AND content_hash=$4 ORDER BY created DESC LIMIT 1',[task.id,task.owner_id,name,hash]);
  if(previous&&await readFile(previous.path).then(data=>createHash('sha256').update(data).digest('hex')===hash,()=>false))return previous;
  return files.put(task.owner_id,name,bytes,{taskId:task.id,projectId:task.project_id,kind:'artifact'});
}

export async function recoverNativeMedia(db:Database,files:FilesService,task:any,manager:SessionManager,secrets:string[]){
  const custom=(entry:any)=>entry.type==='custom_message'?entry:entry.type==='message'&&entry.message.role==='custom'?entry.message:undefined;
  const visible=manager.getBranch().filter(entry=>{const message=custom(entry);return message?.display&&Array.isArray(message.content)&&message.content.some((part:any)=>part.type==='image');});
  if(!visible.length)return;
  const events=await db.rows("SELECT id,type,data,created FROM events WHERE task_id=$1 AND type IN ('message_link','message_frame','message_presentation') ORDER BY id",[task.id]);
  const projection=navigationPresentation(task.id,manager,[],events,'',secrets);
  for(const entry of visible){
    const message=custom(entry);if(!Array.isArray(message.content))continue;
    const frame=projection.events.find(event=>event.type==='message_frame'&&event.data.entryId===entry.id)?.data;if(!frame)continue;
    const previous=events.filter(event=>event.type==='message_presentation'&&event.data.id===frame.id).at(-1)?.data;
    const blocks:any[]=[];
    for(const [index,part] of message.content.entries())if(part.type==='image'){
      const file=await nativeImageFile(db,files,task,frame.id,index,part,previous?.blocks?.find((block:any)=>block.index===index&&block.type==='image')?.fileId);blocks.push({index,type:'image',fileId:file.id,mimeType:part.mimeType});
    }
    if(previous?.version===frame.version&&blocks.every(block=>previous.blocks?.some((old:any)=>old.index===block.index&&old.fileId===block.fileId)))continue;
    await db.query("INSERT INTO events(task_id,type,data) VALUES($1,'message_presentation',$2)",[task.id,JSON.stringify({...previous,id:frame.id,runId:frame.runId,version:frame.version,blocks:[...(previous?.blocks||[]).filter((block:any)=>!blocks.some(next=>next.index===block.index)),...blocks],recovered:true})]);
  }
}

/** Replay presentation only. Native entries remain authoritative; this cannot
 * call a model, replay a tool, acknowledge an input, or change the active leaf.
 * The caller owns the session writer (startup recovery or an acquired run). */
export async function recoverNativeTranscript(db:Database,taskId:string,manager:SessionManager,secrets:string[]){
  if(!manager.getEntries().length)return;
  const title=manager.getSessionName();if(title)await db.query('UPDATE tasks SET title=$2 WHERE id=$1 AND title<>$2',[taskId,title]);
  const [messages,events]=await Promise.all([
    db.rows('SELECT id,role,content,created FROM messages WHERE task_id=$1 ORDER BY created,id',[taskId]),
    // Recovery needs identities and finality, not a second copy of every
    // streamed delta, image payload, intermediate frame and tool output.
    db.rows(`SELECT id,type,jsonb_build_object('id',data->'id','entryId',data->'entryId','messageId',data->'messageId',
      'runId',data->'runId','key',data->'key','parentToolCallId',data->'parentToolCallId','version',data->'version',
      'startedAt',data->'startedAt','final',data->'final') AS data,created
      FROM (SELECT DISTINCT ON(type,COALESCE(data->>'id',id::text)) id,type,data,created FROM events WHERE task_id=$1
        AND type IN ('message_frame','message_patch','message_link','tool_start','tool_end','agent_input','input_delivered')
        ORDER BY type,COALESCE(data->>'id',id::text),id DESC) latest ORDER BY id`,[taskId]),
  ]);
  const ownedRuns=new Set<string>(),links=new Map<string,any>(),visibleEntries=new Set<string>();
  const existingMessages=new Set(messages.map(message=>message.id)),existingLinks=new Set(events.filter(event=>event.type==='message_link').map(event=>event.data.entryId));
  for(const event of events)if(event.type==='message_link'){links.set(event.data.entryId,event.data);if(event.data.runId)ownedRuns.add(event.data.runId);}
  let ownedRun=false;
  for(const entry of manager.getBranch()){
    if(entry.type==='custom'&&entry.customType==='zelos:run'){
      ownedRun=(entry.data as any)?.taskId===taskId;if(ownedRun)ownedRuns.add((entry.data as any).runId);
    }
    const value=entry.type==='message'?(entry.message as any).zelosPresentation:entry.type==='custom_message'?(entry.details as any)?.zelosPresentation:undefined;
    if(value?.taskId===taskId&&value.messageId){ownedRuns.add(value.runId);links.set(entry.id,{...value,entryId:entry.id,role:entry.type==='message'?entry.message.role:'custom'});}
    if(entry.type==='message'&&entry.message.role==='assistant'&&links.has(entry.id))visibleEntries.add(links.get(entry.id).messageId);
    if(entry.type==='custom_message'&&entry.display&&(ownedRun||links.has(entry.id)))visibleEntries.add(links.get(entry.id)?.messageId||entry.id);
  }
  if(!ownedRuns.size)return;
  const projection=navigationPresentation(taskId,manager,messages,events,manager.getLeafId()||'',secrets);
  const projectedFrames=new Map(projection.events.filter(event=>event.type==='message_frame').map(event=>[event.data.id,event.data]));
  const frames=new Map<string,any>(),versions=new Map<string,number>(),results=new Set<string>();
  for(const event of events){
    if(event.type==='message_frame')frames.set(event.data.id,event.data);
    if(['message_frame','message_patch'].includes(event.type))versions.set(event.data.id,Math.max(versions.get(event.data.id)||0,event.data.version||0));
    if(event.type==='tool_end')results.add(`${event.data.runId}:${event.data.id}`);
  }
  const recovered=projection.events.filter(event=>ownedRuns.has(event.data?.runId)&&(
    event.type==='message_frame'&&visibleEntries.has(event.data.id)&&!frames.get(event.data.id)?.final ||
    event.type==='tool_end'&&!results.has(`${event.data.runId}:${event.data.id}`)));
  const linkedMessages=new Set([...links.values()].map(link=>link.messageId));
  const missingUsers=projection.messages.filter(message=>message.role==='user'&&!existingMessages.has(message.id)&&linkedMessages.has(message.id));
  for(const entry of manager.getBranch())if(entry.type==='message'&&entry.message.role==='assistant'&&!['error','aborted'].includes(entry.message.stopReason)){
    const link=links.get(entry.id),content=entry.message.content.filter(part=>part.type==='text').map(part=>part.text).join('');
    if(link&&ownedRuns.has(link.runId)&&content&&!existingMessages.has(link.messageId)){
      const frame=projectedFrames.get(link.messageId);
      const text=frame?.blocks.filter((block:any)=>block.type==='text').map((block:any)=>block.text).join('');
      if(text)missingUsers.push({id:link.messageId,role:'assistant',content:text,created:entry.timestamp});
    }
  }
  const missingLinks=[...links.values()].filter(link=>!existingLinks.has(link.entryId));
  if(!recovered.length&&!missingUsers.length&&!missingLinks.length)return;
  await db.transaction(async tx=>{
    for(const message of missingUsers)await tx.query('INSERT INTO messages(id,task_id,role,content,created) VALUES($1,$2,$3,$4,$5) ON CONFLICT(id) DO NOTHING',
      [message.id,taskId,message.role,message.content,message.created]);
    for(const event of recovered){
      const data={...event.data,recovered:true,...(event.type==='message_frame'?{version:(versions.get(event.data.id)||0)+1}:{})};
      await tx.query('INSERT INTO events(task_id,type,data,created) VALUES($1,$2,$3,$4)',[taskId,event.type,JSON.stringify(data),event.created]);
    }
    for(const link of missingLinks)await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'message_link',$2)",[taskId,JSON.stringify(link)]);
  });
}
