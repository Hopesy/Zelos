import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import type { Database } from "./database.js";
import { ConflictException } from "@nestjs/common";
import { pendingInputSql } from "./agent-input-state.js";

type Input = { key: string; prompt: string; mode: "steer" | "followUp" };
const marker = (input: Input) => `[补充指令 ${input.key}]\n${input.prompt}`;

export async function persistedInputs(path: string | undefined, keys: string[]) {
  const persisted = new Map<string, string>();
  if (!path || !keys.length) return persisted;
  const wanted = new Set(keys), stream = createReadStream(path, { encoding: "utf8" });
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      let entry;
      try { entry = JSON.parse(line); } catch { continue; }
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
  private serial: Promise<unknown> = Promise.resolve();
  constructor(private db: Database, private taskId: string, private session: AgentSession) {}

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
    return rows.map(row => row.data);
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
    }
  }

  reconcile() { return this.exclusive(() => this.reconcilePersisted()); }

  /** clearQueue and observing its return are synchronous. An input already pulled
   * into the native loop is never editable, even before JSONL has been flushed. */
  edit<T>(key: string, operation: () => Promise<T>) {
    return this.exclusive(async () => {
      await this.reconcilePersisted();
      const native = [...this.session.getSteeringMessages(), ...this.session.getFollowUpMessages()];
      const keys = native.map(text => /^\[补充指令 ([a-f0-9-]{36})\]/.exec(text)?.[1]);
      if (keys.some(value => !value || !this.queued.has(value))) throw new ConflictException("会话还有其他来源的待处理消息，请等待本轮结束后编辑");
      if (this.queued.has(key) && !keys.includes(key)) throw new ConflictException("该指令已交给模型处理，不能再修改或撤回；可以停止任务或补充新要求");
      this.session.clearQueue();
      for (const value of keys) if (value) this.queued.delete(value);
      try { return await operation(); }
      finally { await this.offerPending(); }
    });
  }

  private async offerPending() {
    for (const input of await this.pending()) {
      if (this.queued.has(input.key)) continue;
      this.queued.add(input.key);
      try { await this.session[input.mode](marker(input)); }
      catch (error) { this.queued.delete(input.key); throw error; }
    }
  }

  /** force is used only before the initial prompt; Pi supports pre-seeding queues. */
  offer(force = false) {
    return this.exclusive(async () => {
      await this.reconcilePersisted();
      if (!force && !this.session.isStreaming) return false;
      await this.offerPending();
      return true;
    });
  }

  /** Handles the narrow race where an input commits as the native loop settles. */
  next() {
    return this.exclusive(async () => {
      await this.reconcilePersisted();
      const input = (await this.pending())[0];
      if (!input) return undefined;
      if (!this.session.isIdle) throw Error("不能在模型仍运行时重新投递补充指令");
      // Any undrained native queues are reconstructed from the durable outbox.
      this.session.clearQueue();
      this.queued.clear();
      this.queued.add(input.key);
      return marker(input);
    });
  }
}
