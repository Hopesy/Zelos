import { randomUUID } from "node:crypto";
import { diagnostic } from "./agent-observation.js";
import { modelTextRedactor } from "./model-headers.js";

/** Public presentation projection, separate from Pi's native session messages.
 * Never serializes reasoning signatures, hidden custom content or arbitrary details. */
export class AgentTranscript {
  private id = "";
  private failedId?: string;
  private states = new Map<string, { id: string; lastAt: number; snapshotAt: number; previous?: any; version: number; startedAt: number }>();
  private prepares = new Set<string>();
  constructor(private runId: string, private secrets: string[], private emit: (type: string, data: any) => void,
    private present?: (message:any,frame:any)=>void, private readyToAnswer?: () => boolean) {}
  get messageId() { return this.id; }
  get failedMessageId() { return this.failedId; }
  toolId(id:string){return `${this.states.get('assistant')?.id||this.runId}:${id}`;}
  appendEntry(entry:any) {
    if(entry.type!=='custom_message'||entry.display!==true)return;
    this.states.set('custom',{id:entry.id,startedAt:Date.parse(entry.timestamp)||Date.now(),lastAt:0,snapshotAt:0,version:0});
    this.observe({type:'message_end',message:{role:'custom',customType:entry.customType,content:entry.content,display:true,timestamp:Date.parse(entry.timestamp),details:entry.details}});
  }
  observe(event: any) {
    if (!["message_start", "message_update", "message_end"].includes(event.type)) return;
    const message = event.message;
    if (!message || !["assistant", "custom"].includes(message.role) || (message.role === "custom" && message.display !== true)) return;
    if (event.type === "message_start" || !this.states.has(message.role)) this.states.set(message.role, { id: message.role==='custom'&&message.details?.zelosPresentation?.messageId || randomUUID(), startedAt: Date.now(), lastAt: 0, snapshotAt: 0, version: 0 });
    const state = this.states.get(message.role)!;
    this.id = state.id;
    const final = event.type === "message_end", now = Date.now();
    if (message.role === 'assistant'&&final) this.failedId = ['error','length'].includes(message.stopReason) ? this.id : undefined;
    const parts = typeof message.content === "string" ? [{ type: "text", text: message.content }] : message.content || [];
    // Show preparation as soon as a call has an identity; no partial argument is executable.
    for (const part of parts) if (part.type === "toolCall" && part.id && part.name && !this.prepares.has(this.toolId(part.id))) {
      this.prepares.add(this.toolId(part.id));
      this.emit("tool_prepare", { id: this.toolId(part.id),providerCallId:part.id, name: part.name, runId: this.runId, messageId: this.id });
    }
    if (!final && now - state.lastAt < 100) return;
    const blocks = parts.flatMap((part: any, index: number) => {
      if (["text", "thinking"].includes(part.type)) {
        if (part.type === "thinking" && part.redacted) return [{ index, type: "thinking", text: "", unavailable: true }];
        const text = modelTextRedactor(this.secrets).push(String(part.type === "text" ? part.text || "" : part.thinking || ""), final);
        return [{ index, type: part.type, text }];
      }
      if (part.type === "toolCall") return [{ index, type: "toolCall", id: this.toolId(String(part.id || "")),providerCallId:part.id, name: String(part.name || ""), input: final ? diagnostic(part.arguments, this.secrets, 16000) : undefined }];
      if (part.type === 'image') return [{index,type:'image',mimeType:part.mimeType,pending:true}];
      return [];
    });
    // Only a message begun after the host's verification checkpoint can be
    // presented as a final answer while it streams. message_end closes one
    // model message, not the tool loop. A new call revokes this classification.
    const responsePhase = message.role === 'assistant' && !parts.some((part:any) => part.type === 'toolCall') &&
      (state.previous ? state.previous.responsePhase === 'final' : this.readyToAnswer?.()) ? 'final' : 'commentary';
    const frame = { id: this.id, runId: this.runId, startedAt: state.startedAt, role: message.role, responsePhase, customType: message.role === "custom" ? String(message.customType || "扩展消息").slice(0, 100) : undefined,
      blocks, final, stopReason: final ? message.stopReason : undefined, incomplete: final && ["length", "error", "aborted"].includes(message.stopReason), truncated: false };
    // The live transport carries deltas, never a cumulative output budget.
    // Periodic and final snapshots are authoritative recovery points for replay.
    const previous = state.previous;
    const render=final||!previous||now-state.snapshotAt>=5000;
    if (!previous || final || now - state.snapshotAt >= 5000) {
      this.emit("message_frame", { ...frame, version: ++state.version });
      state.snapshotAt = now;
    } else {
      const changed = blocks.flatMap((block: any) => {
        const old = previous.blocks.find((value: any) => value.index === block.index);
        if (JSON.stringify(old) === JSON.stringify(block)) return [];
        if (old?.type === block.type && typeof block.text === 'string' && block.text.startsWith(old.text || '')) {
          const { text, ...metadata } = block;
          return [{ ...metadata, append: text.slice((old.text || '').length) }];
        }
        return [block];
      });
      const removed = previous.blocks.filter((block: any) => !blocks.some((value: any) => value.index === block.index)).map((block: any) => block.index);
      if (!changed.length && !removed.length) return;
      const { blocks: _, ...metadata } = frame;
      this.emit("message_patch", { ...metadata, baseVersion: state.version, version: ++state.version, blocks: changed, removed });
    }
    state.previous = frame;
    state.lastAt = now;
    if(render)this.present?.(message,{...frame,version:state.version});
  }
}
