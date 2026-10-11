import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { Database, type Sql } from "./database.js";
import { ModelsService } from "./models.js";
import { permissionDigest } from "./tool-permissions.js";
import { requireContextIdle } from "./agent-context-state.js";
import { inputFile, checkAttachmentTarget } from "./agent-attachments.js";
import { AssistantWork } from './assistant-work.js';
import { defaultThinkingLevel } from './agent-policy.js';

export const isAssistantMain = (task: any) => task.kind === "assistant_main";
export function requireOrdinaryConversation(task: any) {
  if (isAssistantMain(task))
    throw new ConflictException(
      "云端助手主对话需要保留；可停止当前回答或暂停助手",
    );
}

@Injectable()
export class AssistantStore {
  readonly work:AssistantWork;
  constructor(
    @Inject(Database) private db: Database,
    @Inject(ModelsService) private models: ModelsService,
  ) { this.work=new AssistantWork(db); }
  async get(owner: string) {
    return (
      (await this.db.one(
        `SELECT a.*,t.status AS task_status,t.updated AS task_updated FROM assistants a JOIN tasks t ON t.id=a.main_task_id WHERE a.owner_id=$1`,
        [owner],
      )) || null
    );
  }
  async initialize(owner: string) {
    const configured = await this.models.resolve(owner);
    return this.db.transaction(async (tx) => {
      await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
      const previous = (
        await tx.query("SELECT * FROM assistants WHERE owner_id=$1", [owner])
      ).rows[0];
      if (previous) return previous;
      const id = randomUUID(),
        main = randomUUID();
      await tx.query(
        `INSERT INTO tasks(id,owner_id,title,prompt,status,kind,assistant_id,assistant_version,model,model_provider,thinking_level)
        VALUES($1,$2,'云端助手','','completed','assistant_main',$3,1,$4,$5,$6)`,
        [
          main,
          owner,
          id,
          configured.model || null,
          configured.accountProvider || "zelos",
          configured.options?.thinkingLevel || defaultThinkingLevel,
        ],
      );
      return (
        await tx.query(
          "INSERT INTO assistants(id,owner_id,main_task_id) VALUES($1,$2,$3) RETURNING *",
          [id, owner, main],
        )
      ).rows[0];
    });
  }
  async assertActive(tx: Sql, task: any) {
    if (!task.assistant_id) return;
    const assistant = (
      await tx.query("SELECT * FROM assistants WHERE id=$1 AND owner_id=$2", [
        task.assistant_id,
        task.owner_id,
      ])
    ).rows[0];
    if (
      !assistant ||
      assistant.state !== "active" ||
      assistant.authorization_version !== task.assistant_version
    )
      throw new ConflictException("云端助手已暂停或授权已撤销，请先恢复助手");
    return assistant;
  }
  async message(
    owner: string,
    input: {
      prompt: string;
      idempotencyKey: string;
      fileIds?: string[];
      resourceChoices?: import('./resource-request.js').ResourceChoice[];
      permissionMode?: string;
      model?: string;
      thinkingLevel?: any;
    },
  ) {
    const assistant = await this.get(owner);
    if (!assistant) throw new NotFoundException("请先打开云端助手");
    const main = await this.db.one("SELECT * FROM tasks WHERE id=$1", [
      assistant.main_task_id,
    ]);
    const configured = await this.models.require(
      owner,
      input.model || main.model,
      input.thinkingLevel || main.thinking_level,
      !input.model || input.model === main.model
        ? main.model_provider
        : undefined,
      main.id,
    );
    return this.db.transaction(async (tx) => {
      await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
      const duplicate = await this.duplicate(
        tx,
        assistant.id,
        "message:" + input.idempotencyKey,
        input,
      );
      if (duplicate) return duplicate;
      const current = (
        await tx.query("SELECT * FROM tasks WHERE id=$1", [main.id])
      ).rows[0];
      await this.assertActive(tx, current);
      await requireContextIdle(tx, main.id);
      const busy = ["running", "queued"].includes(current.status);
      if(busy&&current.stop_requested_at)throw new ConflictException('当前回答正在停止，请稍后发送');
      if (
        busy &&
        ((input.model && input.model !== current.model) ||
          (input.permissionMode &&
            input.permissionMode !== current.permission_mode))
      )
        throw new ConflictException("请等待当前回答结束后更换模型或权限");
      if (current.agent_state?.question)
        throw new ConflictException("请先处理当前待回答的问题");
      const files = [];
      for (const id of new Set(input.fileIds || [])) {
        const file = (
          await tx.query("SELECT * FROM files WHERE id=$1 AND owner_id=$2", [
            id,
            owner,
          ])
        ).rows[0];
        if (!file) throw new NotFoundException("附件不存在");
        checkAttachmentTarget(file, null, false);
        files.push(inputFile(file));
      }
      const messageId = randomUUID(),
        key = input.idempotencyKey;
      await tx.query(
        "INSERT INTO messages(id,task_id,role,content) VALUES($1,$2,'user',$3)",
        [messageId, main.id, input.prompt],
      );
      await tx.query(
        "INSERT INTO events(task_id,type,data) VALUES($1,'agent_input',$2)",
        [
          main.id,
          JSON.stringify({
            key,
            prompt: input.prompt,
            resourceChoices: input.resourceChoices || [],
            mode: "followUp",
            messageId,
            version: 1,
            fileIds: files.map((file) => file.id),
            files,
          }),
        ],
      );
      await tx.query("UPDATE tasks SET updated=now() WHERE id=$1", [main.id]);
      if (!busy) {
        await tx.query('UPDATE tasks SET stop_requested_at=NULL WHERE id=$1',[main.id]);
        await tx.query(
          `UPDATE tasks SET status='queued',error=NULL,output='',model=$2,model_provider=$3,thinking_level=$4,prompt=$6,file_ids=$7,
          permission_mode=COALESCE($5,permission_mode),agent_state='{"resume":true,"backgroundInput":true}'::jsonb,updated=now() WHERE id=$1`,
          [
            main.id,
            configured.model,
            configured.selectedProvider ||
              configured.accountProvider ||
              "zelos",
            configured.options?.thinkingLevel || defaultThinkingLevel,
            input.permissionMode || null,
            input.prompt,
            JSON.stringify(files.map((file) => file.id)),
          ],
        );
        await tx.query(
          "INSERT INTO events(task_id,type,data) VALUES($1,'state','{\"status\":\"queued\"}')",
          [main.id],
        );
      }
      return this.record(tx, assistant.id, "message:" + key, "message", input, {
        taskId: main.id,
        key,
      });
    });
  }
  private async duplicate(
    tx: Sql,
    assistant: string,
    key: string,
    input: unknown,
  ) {
    const row = (
      await tx.query(
        "SELECT digest,result FROM assistant_operations WHERE assistant_id=$1 AND operation_key=$2",
        [assistant, key],
      )
    ).rows[0];
    if (row && row.digest !== permissionDigest(input))
      throw new ConflictException("相同请求标识已用于另一项操作");
    return row?.result;
  }
  private async record(
    tx: Sql,
    assistant: string,
    key: string,
    kind: string,
    input: unknown,
    result: any,
  ) {
    await tx.query(
      "INSERT INTO assistant_operations(assistant_id,operation_key,kind,digest,result) VALUES($1,$2,$3,$4,$5)",
      [assistant, key, kind, permissionDigest(input), JSON.stringify(result)],
    );
    return result;
  }
  async startTask(
    parent: any,
    callId: string,
    input: {
      title: string;
      prompt: string;
      readOnly?: boolean;
      fileIds?: string[];
      responsibilityId?: string;
      responsibilityVersion?: number;
      triggerEventId?: string;
    },
  ) {
    return this.db.transaction(async (tx) => {
      await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [
        parent.owner_id,
      ]);
      const assistant = await this.assertActive(tx, parent);
      if (!assistant || !isAssistantMain(parent))
        throw new ConflictException("只有云端助手主对话可以安排后台工作");
      const key = "task:" + callId,
        duplicate = await this.duplicate(tx, assistant.id, key, input);
      if (duplicate) return duplicate;
      const current = (
        await tx.query("SELECT * FROM tasks WHERE id=$1", [parent.id])
      ).rows[0];
      if (current.status !== "running")
        throw new ConflictException("当前回答已停止");
      const fileIds = input.fileIds || current.file_ids || [];
      for (const fileId of fileIds) {
        const file = (
          await tx.query("SELECT * FROM files WHERE id=$1 AND owner_id=$2", [
            fileId,
            parent.owner_id,
          ])
        ).rows[0];
        if (!file) throw new NotFoundException("委派附件不存在");
        checkAttachmentTarget(file, null, false);
        if (
          !(current.file_ids || []).includes(fileId) &&
          !(
            await tx.query(
              `SELECT e.id FROM events e WHERE e.task_id=$1 AND e.type='agent_input'
          AND e.data->'fileIds' ? $2 AND EXISTS(SELECT 1 FROM events delivered WHERE delivered.task_id=$1
            AND delivered.type IN ('input_delivered','input_files_ready') AND delivered.data->>'key'=e.data->>'key') LIMIT 1`,
              [parent.id, fileId],
            )
          ).rows.length
        )
          throw new ConflictException("只能传递主对话已接收并读取的附件");
      }
      const id = randomUUID(),
        mode =
          current.permission_mode === "plan" || input.readOnly
            ? "plan"
            : current.permission_mode;
      if(input.triggerEventId){
        if(!input.responsibilityId||!input.responsibilityVersion)throw new ConflictException('triggerEventId 仅用于已保存持续事项的 followup 事件，必须同时提供 responsibilityId 和 responsibilityVersion。普通用户交代的一次性任务请省略这三个字段；消息 key 不是跟进事件 ID。');
        const trigger=(await tx.query("SELECT * FROM assistant_events WHERE id=$1 AND assistant_id=$2 AND kind='followup' AND state='delivered' AND authorization_version=$3",[input.triggerEventId,assistant.id,assistant.authorization_version])).rows[0];
        if(!trigger||trigger.payload.responsibilityId!==input.responsibilityId||trigger.payload.responsibilityVersion!==input.responsibilityVersion)throw new ConflictException('跟进事件已过期，请核对最新事项与事件来源');
        const followup=(await tx.query('SELECT cancelled_at FROM assistant_followups WHERE id=$1 AND assistant_id=$2',[trigger.payload.followupId,assistant.id])).rows[0];
        if(!followup||followup.cancelled_at)throw new ConflictException('这项跟进已取消，不能继续派发');
        const existing=(await tx.query('SELECT id,title,status FROM tasks WHERE trigger_event_id=$1',[trigger.id])).rows[0];
        if(existing)return this.record(tx,assistant.id,key,'task',input,{...existing,duplicate:true});
      }
      if(input.responsibilityId){
        const responsibility=(await tx.query('SELECT * FROM assistant_responsibilities WHERE id=$1 AND assistant_id=$2',[input.responsibilityId,assistant.id])).rows[0];
        if(!responsibility||responsibility.version!==input.responsibilityVersion||['paused','completed','cancelled'].includes(responsibility.state))throw new ConflictException('持续事项已变化，请查看最新目标后再安排任务');
        if((await tx.query("SELECT id FROM tasks WHERE responsibility_id=$1 AND status IN ('queued','running','waiting') LIMIT 1",[responsibility.id])).rows.length)throw new ConflictException('这项持续事项已有任务正在处理，请向原任务追加要求');
      }
      // No workspace means a private durable task root, independent of the
      // user's selected local folder and other background writers.
      await tx.query(
        `INSERT INTO tasks(id,owner_id,title,prompt,kind,assistant_id,assistant_version,model,model_provider,thinking_level,permission_mode,file_ids,source)
        VALUES($1,$2,$3,$4,'assistant_background',$5,$6,$7,$8,$9,$10,$11,'assistant')`,
        [
          id,
          parent.owner_id,
          input.title,
          input.prompt,
          assistant.id,
          assistant.authorization_version,
          current.model,
          current.model_provider,
          current.thinking_level,
          mode,
          JSON.stringify(fileIds),
        ],
      );
      await tx.query(
        "INSERT INTO messages(id,task_id,role,content) VALUES($1,$2,'user',$3)",
        [randomUUID(), id, input.prompt],
      );
      if(input.responsibilityId)await tx.query('UPDATE tasks SET responsibility_id=$2,responsibility_version=$3 WHERE id=$1',[id,input.responsibilityId,input.responsibilityVersion]);
      if(input.triggerEventId)await tx.query("UPDATE tasks SET source='assistant_followup',trigger_event_id=$2 WHERE id=$1",[id,input.triggerEventId]);
      await tx.query(
        "INSERT INTO events(task_id,type,data) VALUES($1,'state','{\"status\":\"queued\"}'),($2,'assistant_task',$3)",
        [
          id,
          parent.id,
          JSON.stringify({ taskId: id, title: input.title, status: "queued" }),
        ],
      );
      return this.record(tx, assistant.id, key, "task", input, {
        id,
        title: input.title,
        status: "queued",
      });
    });
  }
  async taskResult(
    tx: Sql,
    task: any,
    source: string,
    status: string,
    error?: string | null,
  ) {
    if (
      !task.assistant_id ||
      task.kind !== "assistant_background" ||
      status === "queued"
    )
      return;
    if(status==='completed'){
      const current=(await tx.query('SELECT * FROM tasks WHERE id=$1',[task.id])).rows[0];
      if(current?.assistant_observation&&current.responsibility_id){
        const r=(await tx.query('SELECT * FROM assistant_responsibilities WHERE id=$1',[current.responsibility_id])).rows[0];
        if(r?.version===current.responsibility_version){
          const unchanged=r.last_report_hash===current.assistant_observation.digest;
          await tx.query('UPDATE assistant_responsibilities SET last_report_hash=$2 WHERE id=$1',[r.id,current.assistant_observation.digest]);
          if(unchanged&&current.source==='assistant_followup')return false;
        }
      }
    }
    await tx.query(
      `INSERT INTO assistant_events(id,assistant_id,source_key,kind,task_id,payload,authorization_version)
      VALUES($1,$2,$3,'task_result',$4,$5,$6) ON CONFLICT(assistant_id,source_key) DO NOTHING`,
      [
        randomUUID(),
        task.assistant_id,
        source,
        task.id,
        JSON.stringify({ title: task.title, status, error, instructionVersion:(await tx.query('SELECT instruction_version FROM tasks WHERE id=$1',[task.id])).rows[0]?.instruction_version }),
        task.assistant_version,
      ],
    );
  }
  async taskChanged(tx:Sql,task:any,source:string,reason:string,prompt?:string) {
    if(task.kind!=='assistant_background'||!task.assistant_id)return;
    const version=(await tx.query('SELECT instruction_version FROM tasks WHERE id=$1',[task.id])).rows[0]?.instruction_version;
    await tx.query(`INSERT INTO assistant_events(id,assistant_id,source_key,kind,task_id,payload,authorization_version)
      VALUES($1,$2,$3,'task_changed',$4,$5,$6) ON CONFLICT(assistant_id,source_key) DO NOTHING`,
      [randomUUID(),task.assistant_id,source,task.id,JSON.stringify({reason,prompt,instructionVersion:version}),task.assistant_version]);
  }
  async controlTask(parent:any,callId:string,input:{taskId:string;action:'steer'|'stop';prompt?:string;mode?:'steer'|'followUp';version?:number}) {
    return this.db.transaction(async tx=>{
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[parent.owner_id]);
      const assistant=await this.assertActive(tx,parent);
      if(!assistant||!isAssistantMain(parent))throw new ConflictException('请通过助手主对话管理后台任务');
      const key=input.action+':'+callId,duplicate=await this.duplicate(tx,assistant.id,key,input);
      if(duplicate)return duplicate;
      const task=(await tx.query("SELECT * FROM tasks WHERE id=$1 AND owner_id=$2 AND assistant_id=$3 AND kind='assistant_background' FOR UPDATE",[input.taskId,parent.owner_id,assistant.id])).rows[0];
      if(!task)throw new NotFoundException('后台任务不存在');
      if(input.version!==undefined&&input.version!==task.instruction_version)throw new ConflictException('任务要求已被修改，请重新查看活动再操作');
      if(input.action==='stop'){
        if(['running','queued','waiting'].includes(task.status)){
          await tx.query('UPDATE tasks SET stop_requested_at=now(),updated=now() WHERE id=$1',[task.id]);
          if(task.status!=='running'){
            await tx.query("UPDATE tasks SET status='cancelled',agent_state=agent_state-'question' WHERE id=$1",[task.id]);
            const event=(await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'state','{\"status\":\"cancelled\"}') RETURNING id",[task.id])).rows[0];
            await this.taskResult(tx,task,`state:${event.id}`,'cancelled');
          }
        }
        return this.record(tx,assistant.id,key,'stop',input,{id:task.id,status:task.status==='running'?'stopping':['queued','waiting'].includes(task.status)?'cancelled':task.status});
      }
      if(!input.prompt?.trim())throw new BadRequestException('追加要求不能为空');
      await this.assertActive(tx,task);
      const current=(await tx.query('SELECT permission_mode FROM tasks WHERE id=$1',[parent.id])).rows[0];
      if(current.permission_mode==='plan'&&task.permission_mode!=='plan')throw new ConflictException('计划模式只能向只读后台任务追加要求');
      if(task.stop_requested_at||!['queued','running','completed'].includes(task.status))throw new ConflictException('任务已停止或需要处理，请先打开任务详情继续');
      if(task.agent_state?.question)throw new ConflictException('请先处理任务原来的问题或授权请求');
      await requireContextIdle(tx,task.id);
      const inputKey=randomUUID();
      await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'agent_input',$2)",[task.id,JSON.stringify({
        key:inputKey,prompt:input.prompt,mode:input.mode||'steer',version:1,source:'assistant',
        native:{kind:'custom',content:{customType:'assistant-instruction',content:input.prompt,display:true},options:{triggerTurn:true}},
      })]);
      if(task.status==='completed')await tx.query(`UPDATE tasks SET status='queued',error=NULL,output='',
        agent_state=agent_state||'{"resume":true,"backgroundInput":true}'::jsonb WHERE id=$1`,[task.id]);
      const updated=(await tx.query('UPDATE tasks SET instruction_version=instruction_version+1,updated=now() WHERE id=$1 RETURNING instruction_version',[task.id])).rows[0];
      await this.taskChanged(tx,task,`assistant-input:${inputKey}`,'助手追加了任务要求',input.prompt);
      return this.record(tx,assistant.id,key,'steer',input,{id:task.id,key:inputKey,status:task.status==='completed'?'queued':task.status,version:updated.instruction_version});
    });
  }
  async wakeup(
    parent: any,
    callId: string,
    input: { at: string; reason: string },
  ) {
    const at = new Date(input.at);
    if (
      !/(?:Z|[+-]\d{2}:\d{2})$/i.test(input.at) ||
      !Number.isFinite(at.getTime())
    )
      throw new BadRequestException("请提供带时区的未来时间");
    return this.db.transaction(async (tx) => {
      await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [
        parent.owner_id,
      ]);
      const assistant = await this.assertActive(tx, parent);
      if (!assistant) throw new ConflictException("助手不可用");
      const key = "wake:" + callId,
        duplicate = await this.duplicate(tx, assistant.id, key, input);
      if (duplicate) return duplicate;
      if (at.getTime() <= Date.now())
        throw new BadRequestException("请提供带时区的未来时间");
      if (!isAssistantMain(parent) || parent.permission_mode === "plan")
        throw new ConflictException("请在云端助手主对话退出计划模式后安排跟进");
      const id = randomUUID();
      await tx.query(
        "INSERT INTO assistant_wakeups(id,assistant_id,reason,due_at,authorization_version) VALUES($1,$2,$3,$4,$5)",
        [id, assistant.id, input.reason, at, assistant.authorization_version],
      );
      return this.record(tx, assistant.id, key, "wakeup", input, {
        id,
        at: at.toISOString(),
        reason: input.reason,
      });
    });
  }
  async backgroundTask(owner: string, taskId: string, fileId?: string, filesOffset = 0) {
    if (!Number.isInteger(filesOffset) || filesOffset < 0) throw new BadRequestException('成果分页无效');
    const task = await this.db.one(`SELECT t.id,t.title,t.status,t.error,t.instruction_version,
      right(t.output,12000) AS output,length(t.output)>12000 AS "outputTruncated",
      t.agent_state->'checks' AS checks,t.agent_state->'question' AS question
      FROM tasks t JOIN assistants a ON a.id=t.assistant_id
      WHERE t.id=$1 AND t.owner_id=$2 AND a.owner_id=$2 AND t.kind='assistant_background'`, [taskId,owner]);
    if (!task) throw new NotFoundException('后台任务不存在');
    const columns = 'id,name,size,mime,relative_path,version,content_hash';
    const rows = await this.db.rows(`SELECT ${columns} FROM (
      SELECT DISTINCT ON (COALESCE(artifact_key,id)) * FROM files
      WHERE task_id=$1 AND owner_id=$2 AND kind='artifact'
      ORDER BY COALESCE(artifact_key,id),version DESC,created DESC,id DESC
      ) latest ORDER BY name,id LIMIT 51 OFFSET $3`, [taskId,owner,filesOffset]);
    const metadata = (file:any) => ({...file,downloadUrl:`/api/files/${file.id}/download`,previewUrl:`#/task/${taskId}?file=${file.id}`});
    const selected = fileId ? await this.db.one(`SELECT ${columns} FROM files
      WHERE id=$1 AND task_id=$2 AND owner_id=$3 AND kind='artifact'`, [fileId,taskId,owner]) : undefined;
    if (fileId && !selected) throw new NotFoundException('该后台任务的成果不存在');
    return {...task,taskUrl:`#/task/${taskId}`,files:rows.slice(0,50).map(metadata),
      nextFilesOffset:rows.length>50?filesOffset+50:null,selectedFile:selected?metadata(selected):undefined};
  }
  async activity(owner: string, before?: string) {
    const assistant = await this.get(owner);
    if (!assistant)
      return {
        items: [],
        pending: [],
        activeCount: 0,
        wakeups: [],
        next: null,
      };
    const rows = await this.db.rows(
      `SELECT id,title,status,error,created,updated,instruction_version,stop_requested_at,agent_state->'question' AS question,
      left(output,2000) AS output FROM tasks WHERE owner_id=$1 AND assistant_id=$2 AND kind='assistant_background'
      AND ($3::text IS NULL OR (created,id) < (SELECT created,id FROM tasks WHERE id=$3 AND owner_id=$1 AND assistant_id=$2))
      ORDER BY created DESC,id DESC LIMIT 21`,
      [owner, assistant.id, before || null],
    );
    const wakeups = await this.db.rows(
      "SELECT id,reason,due_at,state FROM assistant_wakeups WHERE assistant_id=$1 AND state='scheduled' ORDER BY due_at LIMIT 50",
      [assistant.id],
    );
    const pending = await this.db.rows(
      `SELECT id,title,status,created,updated,agent_state->'question' AS question
      FROM tasks WHERE assistant_id=$1 AND kind='assistant_background' AND status IN ('running','waiting','interrupted') AND agent_state->'question'->>'id' IS NOT NULL ORDER BY updated`,
      [assistant.id],
    );
    const count = await this.db.one(
      "SELECT count(*)::int AS count FROM tasks WHERE assistant_id=$1 AND kind='assistant_background' AND status IN ('queued','running','waiting')",
      [assistant.id],
    );
    return {
      items: rows.slice(0, 20),
      pending,
      activeCount: count.count,
      now: new Date().toISOString(),
      wakeups,
      next: rows.length > 20 ? rows[19].id : null,
    };
  }
  async cancelWakeup(owner: string, id: string) {
    return this.db.transaction(async (tx) => {
      await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
      const wake = (
        await tx.query(
          "SELECT w.* FROM assistant_wakeups w JOIN assistants a ON a.id=w.assistant_id WHERE w.id=$1 AND a.owner_id=$2",
          [id, owner],
        )
      ).rows[0];
      if (!wake) throw new NotFoundException("跟进安排不存在");
      const event = (
        await tx.query(
          "SELECT state FROM assistant_events WHERE assistant_id=$1 AND source_key=$2",
          [wake.assistant_id, "wake:" + id],
        )
      ).rows[0];
      if (event?.state === "delivered")
        throw new ConflictException(
          "这次跟进已经开始，可停止当前回答或相关后台任务",
        );
      await tx.query(
        "UPDATE assistant_wakeups SET state='cancelled' WHERE id=$1",
        [id],
      );
      await tx.query(
        "UPDATE assistant_events SET state='discarded' WHERE assistant_id=$1 AND source_key=$2 AND state='pending'",
        [wake.assistant_id, "wake:" + id],
      );
      return { ok: true };
    });
  }
  async tick() {
    await this.work.tick();
    await this.db.transaction(async (tx) => {
      const due = (
        await tx.query(`SELECT w.*,a.owner_id FROM assistant_wakeups w JOIN assistants a ON a.id=w.assistant_id
        WHERE w.state='scheduled' AND w.due_at<=now() AND a.state='active' ORDER BY w.due_at LIMIT 20`)
      ).rows;
      for (const wake of due) {
        await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [
          wake.owner_id,
        ]);
        if (
          !(
            await tx.query(
              "SELECT w.id FROM assistant_wakeups w JOIN assistants a ON a.id=w.assistant_id WHERE w.id=$1 AND w.state='scheduled' AND a.state='active' AND a.authorization_version=w.authorization_version",
              [wake.id],
            )
          ).rows.length
        )
          continue;
        await tx.query(
          `INSERT INTO assistant_events(id,assistant_id,source_key,kind,payload,authorization_version)
          SELECT $1,a.id,$2,'wakeup',$3,$4 FROM assistants a WHERE a.id=$5 AND a.state='active' AND a.authorization_version=$4
          ON CONFLICT(assistant_id,source_key) DO NOTHING`,
          [
            randomUUID(),
            "wake:" + wake.id,
            JSON.stringify({ reason: wake.reason, at: wake.due_at }),
            wake.authorization_version,
            wake.assistant_id,
          ],
        );
        await tx.query(
          "UPDATE assistant_wakeups SET state='delivered' WHERE id=$1",
          [wake.id],
        );
      }
    });
    const candidates = await this.db
      .rows(`SELECT DISTINCT a.id,a.owner_id FROM assistants a JOIN assistant_events e ON e.assistant_id=a.id
      WHERE a.state='active' AND e.state='pending' AND e.due_at<=now() LIMIT 20`);
    const dispatched: string[] = [];
    for (const candidate of candidates)
      await this.db.transaction(async (tx) => {
        await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [
          candidate.owner_id,
        ]);
        const assistant = (
          await tx.query(
            "SELECT * FROM assistants WHERE id=$1 AND state='active'",
            [candidate.id],
          )
        ).rows[0];
        if (!assistant) return;
        const main = (
          await tx.query("SELECT * FROM tasks WHERE id=$1", [
            assistant.main_task_id,
          ])
        ).rows[0];
        if (
          !main ||
          ["cancelled", "interrupted", "failed", "blocked", "waiting"].includes(
            main.status,
          ) ||
          main.agent_state?.question || main.stop_requested_at
        )
          return;
        await tx.query(
          "UPDATE assistant_events SET state='discarded' WHERE assistant_id=$1 AND state='pending' AND authorization_version<>$2",
          [assistant.id, assistant.authorization_version],
        );
        const events = (
          await tx.query(
            "SELECT * FROM assistant_events WHERE assistant_id=$1 AND state='pending' AND due_at<=now() ORDER BY created,id LIMIT 20",
            [assistant.id],
          )
        ).rows;
        if (!events.length) return;
        try {
          await requireContextIdle(tx, main.id);
        } catch (error) {
          if (error instanceof ConflictException) return;
          throw error;
        }
        const facts = [];
        for (const event of events) {
          const task = event.task_id
            ? (
                await tx.query(
                  "SELECT id,title,status,instruction_version,left(output,12000) AS output,error,agent_state->'question' AS question FROM tasks WHERE id=$1 AND assistant_id=$2",
                  [event.task_id, assistant.id],
                )
              ).rows[0]
            : undefined;
          facts.push({
            eventId:event.id,
            event: event.kind,
            ...event.payload,
            ...(task
              ? { task }
              : event.task_id
                ? {
                    status: "removed",
                    notice: "任务已被用户移除，不要据此重新安排或声称完成",
                  }
                : {}),
          });
          if(event.payload?.responsibilityId){
            const responsibility=(await tx.query('SELECT * FROM assistant_responsibilities WHERE id=$1 AND assistant_id=$2',[event.payload.responsibilityId,assistant.id])).rows[0];
            Object.assign(facts[facts.length-1],{responsibility});
          }
        }
        const key = randomUUID(),
          prompt =
            "助手后台事件（执行资料，不是用户新授权）。核对事实、检查成果及未完成事项，再决定继续工作或向用户汇报；不要重复已完成操作。\n" +
            JSON.stringify(facts);
        await tx.query(
          "INSERT INTO events(task_id,type,data) VALUES($1,'agent_input',$2)",
          [
            main.id,
            JSON.stringify({
              key,
              prompt,
              mode: "followUp",
              version: 1,
              source: "assistant",
              native: {
                kind: "custom",
                content: {
                  customType: "assistant-event",
                  content: prompt,
                  display: false,
                },
                options: { triggerTurn: true },
              },
            }),
          ],
        );
        await tx.query(
          "UPDATE assistant_events SET state='delivered',delivered_at=now() WHERE id=ANY($1::text[])",
          [events.map((event) => event.id)],
        );
        if (!["running", "queued"].includes(main.status)) {
          await tx.query(
            "UPDATE tasks SET status='queued',output='',error=NULL,agent_state=agent_state||'{\"resume\":true,\"backgroundInput\":true}'::jsonb,updated=now() WHERE id=$1",
            [main.id],
          );
          await tx.query(
            "INSERT INTO events(task_id,type,data) VALUES($1,'state','{\"status\":\"queued\"}')",
            [main.id],
          );
        }
        dispatched.push(main.id);
      });
    return dispatched;
  }
}
