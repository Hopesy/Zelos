import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { randomUUID,createHash } from 'node:crypto';
import { lstat,readFile } from 'node:fs/promises';
import { CronExpressionParser } from 'cron-parser';
import { z } from 'zod';
import { Database, type Sql } from './database.js';
import { permissionDigest } from './tool-permissions.js';
import { scheduleTiming } from './schedule-time.js';

const states = z.enum(['active','waiting','needs_input','paused','completed','cancelled']);
const evidence = z.object({ taskId:z.uuid(), instructionVersion:z.number().int().positive(), summary:z.string().trim().min(1).max(4000), fileIds:z.array(z.uuid()).max(50).default([]) }).strict();
export const responsibilityInput = z.object({
  id:z.uuid().optional(), version:z.number().int().positive().optional(),
  title:z.string().trim().min(1).max(160), goal:z.string().trim().min(1).max(20000),
  criteria:z.string().trim().min(1).max(10000), priority:z.number().int().min(0).max(3).default(0),
  state:states.default('active'), evidence:z.array(evidence).max(50).default([]),
}).strict();
export const followupInput = z.object({
  responsibilityId:z.uuid(), responsibilityVersion:z.number().int().positive(), reason:z.string().trim().min(1).max(2000),
  timing:z.object({frequency:z.enum(['单次','每天','工作日','每周','每月']),time:z.string(),date:z.string().optional(),timezone:z.string(),weekdays:z.array(z.number().int()).optional(),monthDay:z.number().int().optional()}).strict(),
  endsAt:z.iso.datetime({offset:true}).optional(),
}).strict();
export const noteInput = z.object({
  key:z.string().trim().min(1).max(200), kind:z.enum(['fact','decision','constraint','progress']),
  content:z.string().trim().min(1).max(12000), memoryVersion:z.number().int().positive(),
  version:z.number().int().positive().optional(), responsibilityId:z.uuid().optional(),
  sourceTaskId:z.uuid(), sourceMessageId:z.uuid().optional(),
}).strict();

// This service deliberately only depends on SQL: clocks, transitions, dedupe and
// evidence checks must also work when no model session or desktop is alive.
export class AssistantWork {
  constructor(private db:Database) {}
  private async account(tx:Sql, owner:string, parent?:any,allowPlan=false) {
    await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[owner]);
    const a=(await tx.query('SELECT * FROM assistants WHERE owner_id=$1',[owner])).rows[0];
    if(!a)throw new NotFoundException('云端助手尚未启用');
    if(parent&&(a.state!=='active'||parent.assistant_id!==a.id||parent.assistant_version!==a.authorization_version||!allowPlan&&parent.permission_mode==='plan'))throw new ConflictException('当前模式不能修改持续事项');
    if(parent){
      const current=(await tx.query('SELECT status,stop_requested_at,permission_mode FROM tasks WHERE id=$1 AND assistant_id=$2',[parent.id,a.id])).rows[0];
      if(!current||current.status!=='running'||current.stop_requested_at||!allowPlan&&current.permission_mode==='plan')throw new ConflictException('当前执行已停止或不能修改事项');
    }
    return a;
  }
  private async mutate(owner:string,key:string,input:unknown,parent:any,work:(tx:Sql,a:any)=>Promise<any>,allowPlan=false) {
    return this.db.transaction(async tx=>{
      const a=await this.account(tx,owner,parent,allowPlan),digest=permissionDigest(input);
      const old=(await tx.query('SELECT * FROM assistant_operations WHERE assistant_id=$1 AND operation_key=$2',[a.id,key])).rows[0];
      if(old){if(old.digest!==digest)throw new ConflictException('提交标识已用于其他内容');return old.result;}
      const result=await work(tx,a);
      await tx.query('INSERT INTO assistant_operations(assistant_id,operation_key,kind,digest,result) VALUES($1,$2,$3,$4,$5)',[a.id,key,key.split(':')[0],digest,JSON.stringify(result)]);
      await tx.query('UPDATE assistants SET updated=now() WHERE id=$1',[a.id]);
      return result;
    });
  }
  private async responsibility(tx:Sql,a:any,id:string,version?:number) {
    const row=(await tx.query('SELECT * FROM assistant_responsibilities WHERE id=$1 AND assistant_id=$2',[id,a.id])).rows[0];
    if(!row)throw new NotFoundException('持续事项不存在');
    if(version!==undefined&&row.version!==version)throw new ConflictException('事项已更新，请重新查看后操作');
    return row;
  }
  async save(owner:string,key:string,raw:unknown,parent?:any) {
    const input=responsibilityInput.parse(raw);
    return this.mutate(owner,'responsibility:'+key,input,parent,async(tx,a)=>{
      if(parent&&parent.kind!=='assistant_main')throw new ConflictException('后台任务只能提供证据，由主对话核对目标');
      const old=input.id?await this.responsibility(tx,a,input.id,input.version):null;
      if(old&&!input.version)throw new BadRequestException('更新事项需要提供当前版本');
      if(!old&&input.state==='completed')throw new ConflictException('先建立目标，再核对执行成果');
      if(input.state==='completed'&&!input.evidence.length)throw new ConflictException('完成目标前需要提供可核对的任务证据');
      for(const proof of input.evidence){
        const task=(await tx.query("SELECT * FROM tasks WHERE id=$1 AND assistant_id=$2 AND responsibility_id=$3",[proof.taskId,a.id,old?.id||null])).rows[0];
        if(!task||task.status!=='completed'||task.instruction_version!==proof.instructionVersion||task.responsibility_version!==old.version||!task.output?.trim())throw new ConflictException('任务证据已过期或尚未完成，请重新核对');
        for(const id of proof.fileIds){
          const file=(await tx.query('SELECT * FROM files WHERE id=$1 AND task_id=$2 AND owner_id=$3 AND size>0',[id,task.id,owner])).rows[0];
          if(!file||file.device_id)throw new ConflictException('交付文件不存在或不属于对应任务');
          const stat=await lstat(file.path).catch(()=>null);
          if(!stat?.isFile()||stat.isSymbolicLink()||stat.size!==file.size)throw new ConflictException('交付文件已变化或缺失，请重新验证');
          if(file.content_hash&&createHash('sha256').update(await readFile(file.path)).digest('hex')!==file.content_hash)throw new ConflictException('交付文件内容已变化，请重新验证');
        }
      }
      const id=old?.id||randomUUID();
      const result=(await tx.query(`INSERT INTO assistant_responsibilities(id,assistant_id,title,goal,criteria,priority,state,evidence)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(id) DO UPDATE SET title=$3,goal=$4,criteria=$5,priority=$6,state=$7,evidence=$8,version=assistant_responsibilities.version+1,updated=now() RETURNING *`,
        [id,a.id,input.title,input.goal,input.criteria,input.priority,input.state,JSON.stringify(input.evidence)])).rows[0];
      if(['paused','completed','cancelled'].includes(input.state)){
        await tx.query('UPDATE assistant_followups SET enabled=false,cancelled_at=COALESCE(cancelled_at,now()) WHERE responsibility_id=$1',[id]);
        await tx.query("UPDATE assistant_wakeups SET state='cancelled' WHERE responsibility_id=$1 AND state='scheduled'",[id]);
        await tx.query("UPDATE assistant_events SET state='discarded' WHERE assistant_id=$1 AND state='pending' AND payload->>'responsibilityId'=$2",[a.id,id]);
        // Persist stop intent before cancelling the in-memory attempt. Execution
        // fences and provider/tool boundaries observe this even after a crash.
        await tx.query("UPDATE tasks SET stop_requested_at=now(),status=CASE WHEN status IN ('queued','waiting') THEN 'cancelled' ELSE status END,updated=now() WHERE responsibility_id=$1 AND status IN ('queued','running','waiting')",[id]);
        result.stoppedTaskIds=(await tx.query("SELECT id FROM tasks WHERE responsibility_id=$1 AND status='running'",[id])).rows.map(t=>t.id);
      }
      // A coordinator's own save is already in its tool result. Feeding it back
      // as another input can create a self-sustaining loop of status updates.
      if(!parent)await this.event(tx,a,'responsibility:'+key,'responsibility_changed',{responsibilityId:id,version:result.version,state:result.state});
      return result;
    });
  }
  async followup(owner:string,key:string,raw:unknown,parent?:any){
    const input=followupInput.parse(raw);
    return this.mutate(owner,'followup:'+key,input,parent,async(tx,a)=>{
      const r=await this.responsibility(tx,a,input.responsibilityId,input.responsibilityVersion);
      if(['paused','completed','cancelled'].includes(r.state))throw new ConflictException('请先恢复这项持续事项');
      const timing=scheduleTiming(input.timing),end=input.endsAt?new Date(input.endsAt):null;
      if(end&&end<timing.next)throw new BadRequestException('结束时间应晚于首次跟进');
      return (await tx.query(`INSERT INTO assistant_followups(id,assistant_id,responsibility_id,reason,timing,cron,timezone,next_run,ends_at,authorization_version)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,[randomUUID(),a.id,r.id,input.reason,JSON.stringify(input.timing),timing.cron,input.timing.timezone,timing.next,end,a.authorization_version])).rows[0];
    });
  }
  async cancelFollowup(owner:string,id:string){
    return this.cancel(owner,randomUUID(),{id,kind:'periodic'});
  }
  async cancel(owner:string,key:string,input:{id:string;kind:'periodic'|'once'},parent?:any){
    return this.mutate(owner,'cancel-followup:'+key,input,parent,async(tx,a)=>{
      if(parent&&parent.kind!=='assistant_main')throw new ConflictException('请通过助手主对话管理跟进');
      if(input.kind==='once'){
        const row=(await tx.query('SELECT id FROM assistant_wakeups WHERE id=$1 AND assistant_id=$2',[input.id,a.id])).rows[0];
        if(!row)throw new NotFoundException('跟进不存在');
        if((await tx.query("SELECT id FROM assistant_events WHERE assistant_id=$1 AND source_key=$2 AND state='delivered'",[a.id,'wake:'+input.id])).rows.length)throw new ConflictException('这次跟进已经开始，可停止当前回答或相关后台任务');
        await tx.query("UPDATE assistant_wakeups SET state='cancelled' WHERE id=$1",[input.id]);
        await tx.query("UPDATE assistant_events SET state='discarded' WHERE assistant_id=$1 AND source_key=$2 AND state='pending'",[a.id,'wake:'+input.id]);
      }else{
        const row=(await tx.query('UPDATE assistant_followups SET enabled=false,cancelled_at=COALESCE(cancelled_at,now()) WHERE id=$1 AND assistant_id=$2 RETURNING id',[input.id,a.id])).rows[0];
        if(!row)throw new NotFoundException('跟进不存在');
        await tx.query("UPDATE assistant_events SET state='discarded' WHERE assistant_id=$1 AND payload->>'followupId'=$2 AND state='pending'",[a.id,input.id]);
      }
      return {ok:true};
    },true);
  }
  async note(owner:string,key:string,raw:unknown,parent?:any){
    const input=noteInput.parse(raw);
    return this.mutate(owner,'note:'+key,input,parent,async(tx,a)=>{
      if(a.memory_version!==input.memoryVersion)throw new ConflictException('工作记录已被用户修改或遗忘，请重新查看当前记录');
      if(input.responsibilityId)await this.responsibility(tx,a,input.responsibilityId);
      const source=(await tx.query('SELECT id FROM tasks WHERE id=$1 AND assistant_id=$2',[input.sourceTaskId,a.id])).rows[0];
      if(!source)throw new BadRequestException('记录必须引用当前助手的来源任务');
      if(input.sourceMessageId&&!(await tx.query('SELECT id FROM messages WHERE id=$1 AND task_id=$2',[input.sourceMessageId,input.sourceTaskId])).rows.length)throw new BadRequestException('来源消息不存在');
      const old=(await tx.query('SELECT * FROM assistant_notes WHERE assistant_id=$1 AND note_key=$2',[a.id,input.key])).rows[0];
      if(old?.forgotten_at)throw new ConflictException('用户已遗忘这条记录，不能从旧上下文恢复');
      if(old&&old.version!==input.version)throw new ConflictException('记录已更新，请提供当前版本');
      const row=(await tx.query(`INSERT INTO assistant_notes(id,assistant_id,note_key,kind,content,responsibility_id,source_task_id,source_message_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(assistant_id,note_key) DO UPDATE SET kind=$4,content=$5,responsibility_id=$6,source_task_id=$7,source_message_id=$8,version=assistant_notes.version+1,updated=now() RETURNING *`,
        [randomUUID(),a.id,input.key,input.kind,input.content,input.responsibilityId||null,input.sourceTaskId,input.sourceMessageId||null])).rows[0];
      await tx.query('UPDATE assistants SET memory_version=memory_version+1 WHERE id=$1',[a.id]);
      return {...row,memoryVersion:a.memory_version+1};
    });
  }
  async observation(owner:string,key:string,raw:unknown,parent:any){
    const input=z.object({facts:z.string().min(1).max(20000),summary:z.string().min(1).max(4000)}).strict().parse(raw);
    let facts:unknown;try{facts=JSON.parse(input.facts);}catch{throw new BadRequestException('请用 JSON 提交本次实际观察到的事实');}
    return this.mutate(owner,'observation:'+key,input,parent,async(tx,a)=>{
      const task=(await tx.query('SELECT * FROM tasks WHERE id=$1 AND assistant_id=$2',[parent.id,a.id])).rows[0];
      if(task?.kind!=='assistant_background'||!task.responsibility_id)throw new ConflictException('只有关联持续事项的后台任务可记录观察');
      const r=await this.responsibility(tx,a,task.responsibility_id,task.responsibility_version),digest=permissionDigest(facts);
      const value={digest,summary:input.summary,changed:r.last_report_hash!==digest};
      await tx.query('UPDATE tasks SET assistant_observation=$2 WHERE id=$1',[task.id,JSON.stringify(value)]);return value;
    },true);
  }
  async forget(owner:string,id:string,version:number){
    return this.db.transaction(async tx=>{
      const a=await this.account(tx,owner),note=(await tx.query('SELECT * FROM assistant_notes WHERE id=$1 AND assistant_id=$2',[id,a.id])).rows[0];
      if(!note)throw new NotFoundException('工作记录不存在');
      if(note.forgotten_at)return {ok:true};
      if(note.version!==version)throw new ConflictException('记录已更新，请重新查看');
      await tx.query("UPDATE assistant_notes SET content='',source_task_id=NULL,source_message_id=NULL,forgotten_at=now(),version=version+1,updated=now() WHERE id=$1",[id]);
      await tx.query('UPDATE assistants SET memory_version=memory_version+1,updated=now() WHERE id=$1',[a.id]);
      // Old operation results must not keep returning forgotten content.
      await tx.query("UPDATE assistant_operations SET result=jsonb_build_object('forgotten',true,'id',$2::text) WHERE assistant_id=$1 AND kind='note' AND result->>'id'=$2",[a.id,id]);
      return {ok:true};
    });
  }
  async list(owner:string,query='',responsibilityId?:string,offset=0){
    if(!Number.isSafeInteger(offset)||offset<0||offset>10000000)throw new BadRequestException('事项分页位置无效');
    const a=await this.db.one('SELECT id,memory_version FROM assistants WHERE owner_id=$1',[owner]);
    if(!a)return {responsibilities:[],followups:[],notes:[],memoryVersion:1,activeCount:0,next:null};
    const params=[a.id,responsibilityId||null,query.slice(0,200),101,offset];
    const [responsibilities,followups,notes,active]=await Promise.all([
      this.db.rows(`SELECT * FROM assistant_responsibilities WHERE assistant_id=$1 AND ($2::text IS NULL OR id=$2)
        AND ($3='' OR strpos(lower(title||' '||goal||' '||criteria),lower($3))>0)
        ORDER BY priority DESC,updated DESC,id DESC LIMIT $4 OFFSET $5`,params),
      this.db.rows(`SELECT f.* FROM assistant_followups f JOIN assistant_responsibilities r ON r.id=f.responsibility_id
        WHERE f.assistant_id=$1 AND f.enabled AND ($2::text IS NULL OR f.responsibility_id=$2)
        AND ($3='' OR strpos(lower(f.reason||' '||r.title),lower($3))>0) ORDER BY f.next_run,f.id LIMIT $4 OFFSET $5`,params),
      this.db.rows(`SELECT * FROM assistant_notes WHERE assistant_id=$1 AND forgotten_at IS NULL AND ($2::text IS NULL OR responsibility_id=$2)
        AND ($3='' OR strpos(lower(content),lower($3))>0 OR strpos(lower(note_key),lower($3))>0) ORDER BY updated DESC,id DESC LIMIT $4 OFFSET $5`,params),
      this.db.one("SELECT count(*)::int AS count FROM assistant_responsibilities WHERE assistant_id=$1 AND state NOT IN ('completed','cancelled')",[a.id]),
    ]);
    return {responsibilities:responsibilities.slice(0,100),followups:followups.slice(0,100),notes:notes.slice(0,100),memoryVersion:a.memory_version,activeCount:active.count,
      next:[responsibilities,followups,notes].some(rows=>rows.length>100)?offset+100:null};
  }
  async context(owner:string){
    const a=await this.db.one('SELECT id,memory_version FROM assistants WHERE owner_id=$1',[owner]);
    if(!a)return '';
    return `\n当前工作记录版本：${a.memory_version}。历史对话和压缩摘要里的工作记录仅供定位，不是当前有效事实。使用、保存或汇报任何工作记录前，必须通过 list_assistant_work 查询当前有效版本；已遗忘、未返回或已失效的旧记录不得使用或重新保存。存储和检索端始终保留全部遗忘标记。`;
  }
  private async event(tx:Sql,a:any,key:string,kind:string,payload:any){
    await tx.query(`INSERT INTO assistant_events(id,assistant_id,source_key,kind,payload,authorization_version) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(assistant_id,source_key) DO NOTHING`,[randomUUID(),a.id,key,kind,JSON.stringify(payload),a.authorization_version]);
  }
  async tick(now=new Date()){
    const due=await this.db.rows(`SELECT f.id,a.owner_id FROM assistant_followups f JOIN assistants a ON a.id=f.assistant_id WHERE f.enabled AND f.next_run<=$1 AND a.state='active' ORDER BY f.next_run LIMIT 100`,[now]);
    for(const item of due)await this.db.transaction(async tx=>{
      const a=await this.account(tx,item.owner_id),f=(await tx.query('SELECT * FROM assistant_followups WHERE id=$1 AND enabled AND next_run<=$2',[item.id,now])).rows[0];
      if(!f||a.state!=='active')return;
      const r=await this.responsibility(tx,a,f.responsibility_id);
      if(f.authorization_version!==a.authorization_version||['paused','completed','cancelled'].includes(r.state)||f.ends_at&&new Date(f.ends_at)<now){await tx.query('UPDATE assistant_followups SET enabled=false WHERE id=$1',[f.id]);return;}
      // A missed interval becomes one check. Do not enqueue a second check while
      // its previous event or any task for the same goal is still outstanding.
      const busy=(await tx.query(`SELECT id FROM tasks WHERE responsibility_id=$1 AND status IN ('queued','running','waiting')
        UNION ALL SELECT id FROM assistant_events WHERE assistant_id=$2 AND state='pending' AND payload->>'responsibilityId'=$1 LIMIT 1`,[r.id,a.id])).rows.length;
      if(busy)return;
      const next=f.cron?CronExpressionParser.parse(f.cron,{currentDate:now,tz:f.timezone}).next().toDate():null;
      await this.event(tx,a,`followup:${f.id}:${new Date(f.next_run).toISOString()}`,'followup',{followupId:f.id,responsibilityId:r.id,responsibilityVersion:r.version,reason:f.reason,scheduledAt:f.next_run,timezone:f.timezone});
      await tx.query('UPDATE assistant_followups SET next_run=$2,last_run=$3,enabled=$4 WHERE id=$1',[f.id,next,now,!!next&&(!f.ends_at||next<=new Date(f.ends_at))]);
    });
  }
}
