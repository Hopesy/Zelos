import { randomUUID } from "node:crypto";
import { diagnostic } from "./agent-observation.js";
import { modelTextRedactor } from "./model-headers.js";

/** Public presentation projection, separate from Pi's native session messages.
 * Never serializes reasoning signatures, hidden custom content or arbitrary details. */
export class AgentTranscript {
  private id = "";
  private states = new Map<string, { id: string; lastAt: number; last: string; streamed: number; startedAt: number }>();
  private prepares = new Set<string>();
  constructor(private runId: string, private secrets: string[], private emit: (type: string, data: any) => void) {}
  get messageId() { return this.id; }
  observe(event: any) {
    if (!["message_start", "message_update", "message_end"].includes(event.type)) return;
    const message = event.message;
    if (!message || !["assistant", "custom"].includes(message.role) || (message.role === "custom" && message.display !== true)) return;
    if (event.type === "message_start" || !this.states.has(message.role)) this.states.set(message.role, { id: randomUUID(), startedAt: Date.now(), lastAt: 0, last: "", streamed: 0 });
    const state = this.states.get(message.role)!;
    this.id = state.id;
    const final = event.type === "message_end", now = Date.now();
    const parts = typeof message.content === "string" ? [{ type: "text", text: message.content }] : message.content || [];
    // Show preparation as soon as a call has an identity; no partial argument is executable.
    for (const part of parts) if (part.type === "toolCall" && part.id && part.name && !this.prepares.has(part.id)) {
      this.prepares.add(part.id);
      this.emit("tool_prepare", { id: part.id, name: part.name, runId: this.runId, messageId: this.id });
    }
    if (!final && (now - state.lastAt < 100 || state.streamed >= 2_000_000)) return;
    let remaining = 128000;
    const blocks = parts.slice(0, 64).flatMap((part: any, index: number) => {
      if (["text", "thinking"].includes(part.type)) {
        if (part.type === "thinking" && part.redacted) return [{ index, type: "thinking", text: "", unavailable: true }];
        const text = modelTextRedactor(this.secrets).push(String(part.type === "text" ? part.text || "" : part.thinking || ""), final);
        const visible = text.slice(0, Math.max(0, remaining)); remaining -= visible.length;
        return [{ index, type: part.type, text: visible, truncated: visible.length < text.length }];
      }
      if (part.type === "toolCall") return [{ index, type: "toolCall", id: String(part.id || ""), name: String(part.name || ""), input: final ? diagnostic(part.arguments, this.secrets, 16000) : undefined }];
      return [];
    });
    const frame = { id: this.id, runId: this.runId, startedAt: state.startedAt, role: message.role, customType: message.role === "custom" ? String(message.customType || "扩展消息").slice(0, 100) : undefined,
      blocks, final, stopReason: final ? message.stopReason : undefined, incomplete: final && ["length", "error", "aborted"].includes(message.stopReason), truncated: parts.length > 64 || remaining === 0 };
    const encoded = JSON.stringify(frame);
    if (encoded !== state.last) { this.emit("message_frame", frame); state.last = encoded; state.lastAt = now; state.streamed += encoded.length; }
  }
}
