import { createReadStream } from './guarded-fs.mjs';
import { createInterface } from "node:readline";
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import type { Database } from "./database.js";
import { ConflictException } from "@nestjs/common";
import { inputStateSql, pendingInputSql } from "./agent-input-state.js";
import type { InputFile, PreparedInput } from './agent-attachments.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { ExtensionInput } from './extension-inputs.js';
import { resourceRequest, type ResourceChoice } from './resource-request.js';

type Input = { key: string; prompt: string; mode: "steer" | "followUp"; fileIds?: string[]; files?: InputFile[]; version?: number; source?: string; native?: ExtensionInput; resourceChoices?: ResourceChoice[] };
type Prepared = PreparedInput & { native?: ExtensionInput };
const marker = (input: Input) => resourceRequest(input.prompt, input.resourceChoices);
const nextTurnInputs=new WeakMap<AgentSession,Set<string>>();

export async function persistedInputs(path: string | undefined, keys: string[]) {
  const persisted = new Map<string, string>();
  if (!path || !keys.length) return persisted;
  const wanted = new Set(keys), stream = createReadStream(path, { encoding: "utf8" });
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      let entry;
      try { entry = JSON.parse(line); } catch { continue; }
      const identity=entry.type==='custom'&&entry.customType==='zelos:input-delivery'?entry.data:entry.message?.zelosInput||entry.details?.zelosInput;
      if(identity?.key&&wanted.has(identity.key)){persisted.set(identity.key,entry.id);continue;}
      if (entry.type !== "message" || entry.message?.role !== "user") continue;
      const content = typeof entry.message.content === "string" ? entry.message.content
        : (entry.message.content || []).filter((part: { type: string }) => part.type === "text").map((part: { text: string }) => part.text).join("\n");
      const found = content.startsWith("继续完成尚未完成的工作。")
        ? [...content.matchAll(/\[补充指令 ([0-9a-f-]{36})\]/g)].map((match: RegExpMatchArray) => match[1])
        : [content.match(/^\[补充指令 ([0-9a-f-]{36})\]/)?.[1]];
      for (const key of found) if (key && wanted.has(key)) persisted.set(key, entry.id);
    }
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  finally { lines.close(); stream.destroy(); }
  return persisted;
}

/** The committed input event is the outbox; JSONL is the consumption receipt.
 * In-memory queue acceptance is intentionally not a durable acknowledgement. */
export class AgentInputs {
  private queued = new Set<string>();
  private materialized = new Set<string>();
  private serial: Promise<unknown> = Promise.resolve();
  private delivered=new Set<string>();
  private texts=new Map<string,string>();
  private identity=new AsyncLocalStorage<{key:string;version:number}>();
  private restore:()=>void=()=>{};
  constructor(private db: Database, private taskId: string, private session: AgentSession,
    private attachments: (ids: string[]) => Promise<PreparedInput> = async ids => {
      if (ids.length) throw Error('附件投递尚未准备好');
      return { text: '', images: [] };
    }, private signal?: AbortSignal, private materialize?: (ids: string[]) => Promise<unknown>) {
    const agent=session.agent;if(!agent)return;
    const original={steer:agent.steer,followUp:agent.followUp,prompt:agent.prompt},wrappers:any={};
    for(const name of ['steer','followUp','prompt'] as const){const base=original[name];wrappers[name]=(...args:any[])=>{
      const identity=this.identity.getStore();if(identity){
        const messages=Array.isArray(args[0])?args[0]:[args[0]];
        for(const message of messages)if(message?.role==='user'){message.zelosInput={...identity};const content=message.content;this.texts.set(identity.key,typeof content==='string'?content:content.filter((p:any)=>p.type==='text').map((p:any)=>p.text).join('\n'));}
      }
      return Reflect.apply(base,agent,args);
    };(agent as any)[name]=wrappers[name];}
    this.restore=()=>{for(const name of ['steer','followUp','prompt'] as const)if((agent as any)[name]===wrappers[name])(agent as any)[name]=original[name];};
  }
  dispose(){
    this.restore();
    // Pi has no public removal API for nextTurn. The durable outbox owns
    // these entries, so never carry its unconsumed copies into an idle lease.
    const native=this.session as any,pending=native._pendingNextTurnMessages;
    if(Array.isArray(pending))native._pendingNextTurnMessages=pending.filter((message:any)=>!message.details?.zelosInput?.key);
    nextTurnInputs.delete(this.session);
  }
  private async acknowledge(input:{key:string},handled=false,entryId?:string){
    if(handled)entryId=this.session.sessionManager.appendCustomEntry('zelos:input-delivery',{key:input.key,handled:true});
    await this.db.query("INSERT INTO events(task_id,type,data) SELECT $1,'input_delivered',$2 WHERE NOT EXISTS(SELECT 1 FROM events WHERE task_id=$1 AND type='input_delivered' AND data->>'key'=$3)",
      [this.taskId,JSON.stringify({key:input.key,entryId,handled,persisted:true}),input.key]);this.delivered.add(input.key);
  }

  /** Stage files only after Pi consumes their message, before its next provider
   * request. Queued/withdrawn follow-ups must not leak through list_files. */
  async materializeConsumed() {
    if (!this.materialize) return;
    const keys = new Set(this.session.messages.flatMap(message => {
      if (message.role !== 'user') return [];
      const text = typeof message.content === 'string' ? message.content
        : message.content.filter(part => part.type === 'text').map(part => part.text).join('\n');
      const key = (message as any).zelosInput?.key || /^\[补充指令 ([0-9a-f-]{36})\]/.exec(text)?.[1];
      return key && !this.materialized.has(key) ? [key] : [];
    }));
    if (!keys.size) return;
    const rows = await this.db.rows<{ data: Input }>(`SELECT data FROM (${inputStateSql}) inputs WHERE NOT cancelled AND data->>'key'=ANY($2::text[])
      AND NOT EXISTS(SELECT 1 FROM events ready WHERE ready.task_id=$1 AND ready.type='input_files_ready' AND ready.data->>'key'=inputs.data->>'key')`, [this.taskId, [...keys]]);
    for (const { data } of rows) {
      this.signal?.throwIfAborted();
      await this.materialize(data.fileIds || []);
      this.signal?.throwIfAborted();
      // Restored native transcripts already contain these paths/images. Avoid
      // overwriting an input file the model has subsequently edited on resume.
      await this.db.query("INSERT INTO events(task_id,type,data) SELECT $1,'input_files_ready',$2 WHERE NOT EXISTS(SELECT 1 FROM events WHERE task_id=$1 AND type='input_files_ready' AND data->>'key'=$3)",
        [this.taskId, JSON.stringify({ key: data.key }), data.key]);
      this.materialized.add(data.key);
    }
    for (const key of keys) this.materialized.add(key);
  }

  private async prepare(input: Input): Promise<Prepared> {
    this.signal?.throwIfAborted();
    try {
      const attached = await this.attachments(input.fileIds || []);
      this.signal?.throwIfAborted();
      return { text: marker(input) + attached.text, images: attached.images, native: input.native };
    } catch (error) {
      // Never silently acknowledge a text-only substitute for missing attachments.
      if (!this.signal?.aborted) await this.db.query("INSERT INTO events(task_id,type,data) VALUES($1,'input_delivery_error',$2)",
        [this.taskId, JSON.stringify({ key: input.key, version: input.version || 1,
          message: '附件准备失败，这条要求尚未交付。请检查附件，或撤回后重新发送。' })]);
      throw error;
    }
  }

  private exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.serial.then(operation);
    this.serial = next.catch(() => {});
    return next;
  }

  private async pending(): Promise<Input[]> {
    const rows = await this.db.rows<{ data: Input }>(
      pendingInputSql,
      [this.taskId],
    );
    return rows.map(row => row.data).filter(input=>!this.delivered.has(input.key));
  }

  private async reconcilePersisted() {
    const pending = await this.pending();
    if (!pending.length || !this.session.sessionFile) return;
    const persisted = await persistedInputs(this.session.sessionFile, pending.map(input => input.key));
    for (const [key, entryId] of persisted) {
      await this.db.query(
        "INSERT INTO events(task_id,type,data) SELECT $1,'input_delivered',$2 WHERE NOT EXISTS(SELECT 1 FROM events WHERE task_id=$1 AND type='input_delivered' AND data->>'key'=$3)",
        [this.taskId, JSON.stringify({ key, entryId, persisted: true }), key],
      );
      this.delivered.add(key);
    }
  }

  reconcile() { return this.exclusive(() => this.reconcilePersisted()); }

  /** clearQueue and observing its return are synchronous. An input already pulled
   * into the native loop is never editable, even before JSONL has been flushed. */
  edit<T>(key: string, operation: () => Promise<T>) {
    return this.exclusive(async () => {
      await this.reconcilePersisted();
      const native = [...this.session.getSteeringMessages(), ...this.session.getFollowUpMessages()];
      const candidates=[...this.queued].filter(key=>!this.delivered.has(key)),used=new Set<string>();
      const keys = native.map(text => {const key=/^\[补充指令 ([a-f0-9-]{36})\]/.exec(text)?.[1]||candidates.find(key=>!used.has(key)&&this.texts.get(key)===text);if(key)used.add(key);return key;});
      if (keys.some(value => !value || !this.queued.has(value))) throw new ConflictException("会话还有其他来源的待处理消息，请等待本轮结束后编辑");
      if (this.queued.has(key) && !keys.includes(key)) throw new ConflictException("该指令已交给模型处理，不能再修改或撤回；可以停止任务或补充新要求");
      this.session.clearQueue();
      for (const value of keys) if (value) this.queued.delete(value);
      try { return await operation(); }
      // The edit transaction is authoritative. A different broken attachment
      // must not make a committed edit look rejected; its error stays in queue.
      finally { await this.offerPending().catch(() => {}); }
    });
  }

  private async offerPending() {
    // Match TUI's compaction queue: new input stays in the durable outbox until
    // summarization settles, outside the snapshot being summarized.
    if (this.session.isCompacting) return;
    for (const input of await this.pending()) {
      if (this.queued.has(input.key)) continue;
      const prepared = await this.prepare(input);
      this.queued.add(input.key);
      if (input.native) {
        if(input.native.kind==='custom'&&input.native.options?.deliverAs==='nextTurn'){
          await this.stageNextTurn(input);continue;
        }
        if(input.native.kind==='custom' && input.native.content?.customType==='assistant-instruction' && this.session.isStreaming){
          try{
            await this.session.sendCustomMessage({...input.native.content,details:{...input.native.content.details,zelosInput:{key:input.key,version:input.version||1}}},
              {triggerTurn:true,deliverAs:input.mode});
          }catch(error){this.queued.delete(input.key);throw error;}
          continue;
        }
        // Background inputs start their own run after the current loop settles;
        // custom messages must retain their native content and display policy.
        this.queued.delete(input.key); continue;
      }
      try { const disposition=await this.identity.run({key:input.key,version:input.version||1},()=>this.session[input.mode](prepared.text, prepared.images));if(disposition==='handled')await this.acknowledge(input,true); }
      catch (error) { this.queued.delete(input.key); throw error; }
    }
  }
  private async stageNextTurn(input:Input){
    let staged=nextTurnInputs.get(this.session);if(!staged){staged=new Set();nextTurnInputs.set(this.session,staged);}
    if(staged.has(input.key))return;
    await this.session.sendCustomMessage({...input.native!.content,details:{...input.native!.content.details,zelosInput:{key:input.key,version:input.version||1}}},input.native!.options);
    staged.add(input.key);
  }

  /** force is used only before the initial prompt; Pi supports pre-seeding queues. */
  offer(force = false) {
    return this.exclusive(async () => {
      await this.reconcilePersisted();
      if (this.session.isCompacting) return false;
      if (!force && !this.session.isStreaming && !this.session.isRetrying && !this.session.isCompacting) return false;
      await this.offerPending();
      return true;
    });
  }

  /** Handles the narrow race where an input commits as the native loop settles. */
  next() {
    return this.exclusive(async () => {
      await this.reconcilePersisted();
      const all = await this.pending();
      for(const input of all)if(input.native?.kind==='custom'&&input.native.options?.deliverAs==='nextTurn')await this.stageNextTurn(input);
      const pending = all.filter(input=>!(input.native?.kind==='custom'&&input.native.options?.deliverAs==='nextTurn'));
      if (pending.length && !this.session.isIdle) throw Error("不能在模型仍运行时重新投递补充指令");
      // Permission/status notifications may accumulate while the coordinator is
      // answering. Superseded transient facts must not each start a new model
      // turn after the worker has completed. Keep the audit trail, final results,
      // followup triggers, user inputs and every distinct instruction version.
      const newer = new Set<string>(), superseded = new Set<string>();
      for (const input of [...pending].reverse()) {
        if (input.source !== 'assistant' || input.native?.content?.customType !== 'assistant-event') continue;
        let facts:any[];
        try {
          const content = input.native.content.content;
          const parsed = JSON.parse(content.slice(content.indexOf('\n') + 1));
          if (!Array.isArray(parsed) || !parsed.length) continue;
          facts = parsed;
        } catch { continue; }
        const identity = (fact:any) => fact && ['task_result','task_changed'].includes(fact.event) && !fact.prompt && typeof fact.task?.id === 'string'
          && Number.isInteger(fact.instructionVersion) ? `${fact.task.id}:${fact.instructionVersion}` : undefined;
        if (facts.every(fact => ['waiting','running','queued','interrupted'].includes(fact?.task?.status ?? fact?.status)
          && identity(fact) && newer.has(identity(fact)!))) {
          await this.db.query("INSERT INTO events(task_id,type,data) SELECT $1,'input_cancelled',$2 WHERE NOT EXISTS(SELECT 1 FROM events WHERE task_id=$1 AND type IN ('input_delivered','input_cancelled') AND data->>'key'=$3)",
            [this.taskId,JSON.stringify({...input,reason:'后台状态已有更新，以后续通知为准'}),input.key]);
          superseded.add(input.key);
        }
        for (const fact of facts) { const key=identity(fact); if(key)newer.add(key); }
      }
      const input = pending.find(input => !superseded.has(input.key));
      if (!input) return undefined;
      // Any undrained native queues are reconstructed from the durable outbox.
      this.session.clearQueue();
      this.queued.clear();
      const prepared = await this.prepare(input);
      this.queued.add(input.key);
      return {...prepared,key:input.key,version:input.version||1};
    });
  }
  async deliver(input:Prepared&{key:string;version:number},expandPromptTemplates:boolean){
    await this.identity.run({key:input.key,version:input.version},async()=>{
      if (input.native?.kind === 'custom') {
        const value = input.native.content;
        await this.session.sendCustomMessage({ ...value, details: { ...value.details, zelosInput: { key: input.key, version: input.version } } }, input.native.options);
      } else if (input.native) await this.session.sendUserMessage(input.native.content, input.native.options);
      else await this.session.prompt(input.text,{images:input.images,expandPromptTemplates});
    });
    // Consumed input can already be compacted out of messages. Its native entry
    // remains the receipt, including hidden custom messages.
    const entry=this.session.sessionManager.getEntries().find(entry=>
      (entry.type==='message'&&(entry.message as any).zelosInput?.key===input.key)||
      (entry.type==='custom_message'&&(entry.details as any)?.zelosInput?.key===input.key));
    await this.acknowledge(input,!entry,entry?.id);
    return {handled:!entry,expectsReply:input.native?.kind!=='custom'||input.native.options?.triggerTurn===true};
  }
}
