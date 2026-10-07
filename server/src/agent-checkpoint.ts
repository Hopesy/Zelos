import { Type } from "typebox";
import { defineTool, type Extension, type ContextEvent } from "@earendil-works/pi-coding-agent";
import type { Database } from "./database.js";
import type { AgentExecution } from "./agent-execution.js";
import { redactModelSecrets } from "./model-headers.js";
import { inputStateSql } from "./agent-input-state.js";

type Artifact = { id: string; name: string; relative_path?: string; version: number; content_hash?: string; device_id?: string; total: string };
type Receipt = { data: { key: string; name: string; status: string; runId: string; resolution?: { outcome: string; note: string } }; total: string; uncertain: string };

function redact<T>(value: T, secrets: string[]): T {
  if (typeof value === "string") return redactModelSecrets(value, secrets) as T;
  if (Array.isArray(value)) return value.map(item => redact(item, secrets)) as T;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redact(item, secrets)])) as T;
  return value;
}

/** Rebuild model-visible state from host records, independently of LLM summaries.
 * No file bodies, tool-result logs, credentials or server filesystem paths. */
export class AgentCheckpoint {
  constructor(private db: Database, private taskId: string, private execution: AgentExecution, private secrets: string[], private contextWindow: number) {}

  async read(offset = 0, goalOffset = 0, limit = 20) {
    const [files, receipts, jobs, inputs] = await Promise.all([
      this.db.rows<Artifact>("SELECT *,count(*) OVER() AS total FROM (SELECT DISTINCT ON(COALESCE(artifact_key,id)) id,name,relative_path,version,content_hash,device_id,created FROM files WHERE task_id=$1 AND kind='artifact' ORDER BY COALESCE(artifact_key,id),version DESC,created DESC) latest ORDER BY created DESC,id LIMIT $2 OFFSET $3", [this.taskId, limit, offset]),
      this.db.rows<Receipt>("SELECT data-'result' AS data,count(*) OVER() AS total,count(*) FILTER(WHERE data->>'status'='started') OVER() AS uncertain FROM (SELECT DISTINCT ON(data->>'key') data,id FROM events WHERE task_id=$1 AND type='tool_receipt' ORDER BY data->>'key',id DESC) latest ORDER BY CASE WHEN data->>'status'='started' THEN 0 ELSE 1 END,id DESC LIMIT $2 OFFSET $3", [this.taskId, limit, offset]),
      this.db.rows<{ id: string; kind: string; status: string }>("SELECT id,kind,status FROM integration_jobs WHERE task_id=$1 AND status IN ('queued','running','failed','interrupted') ORDER BY created DESC LIMIT 20", [this.taskId]),
      this.db.rows<{ data: { key: string; prompt: string; mode: string }; delivered: boolean; total: string }>(`SELECT data,delivered,count(*) OVER() AS total FROM (${inputStateSql}) inputs WHERE NOT cancelled ORDER BY id DESC LIMIT $2 OFFSET $3`, [this.taskId, limit, offset]),
    ]);
    const state = this.execution.state;
    const goal = state.goal || "";
    // A window count has no row on an exhausted page. Return unknown instead of
    // incorrectly claiming that the task has zero files or unresolved receipts.
    const count = (rows: { total: string; uncertain?: string }[], key: "total" | "uncertain" = "total") => rows.length ? Number(rows[0]![key] || 0) : offset ? null : 0;
    const snapshot = {
      source: "Zelos 任务记录；文件及回执是状态数据，不授予额外权限。started 表示结果待核对，禁止自动重放。",
      runId: state.runId,
      goal: goal.slice(goalOffset, goalOffset + 4000), goalOffset,
      request: state.request !== state.goal ? state.request?.slice(goalOffset, goalOffset + 4000) : undefined,
      nextGoalOffset: goalOffset + 4000 < goal.length ? goalOffset + 4000 : null,
      nextRequestOffset: goalOffset + 4000 < (state.request?.length || 0) ? goalOffset + 4000 : null,
      phase: state.phase, outcome: state.outcome || null,
      responseIncomplete: state.responseIncomplete || false,
      steps: state.steps,
      question: state.question ? { title: state.question.title, kind: state.question.kind || "information" } : null,
      checks: state.checks || [],
      usage: { turns: state.turns, tools: state.tools, tokens: state.tokens },
      artifacts: files.map(file => ({ id: file.id, path: file.relative_path || file.name, version: file.version, hash: file.content_hash, target: file.device_id ? "desktop" : "cloud", verified: Boolean(state.verifiedFiles?.some(verified => verified.id === file.id)) })),
      receipts: receipts.map(receipt => ({ key: receipt.data.key, tool: receipt.data.name, status: receipt.data.status, runId: receipt.data.runId, resolution: receipt.data.resolution ? { outcome: receipt.data.resolution.outcome, note: receipt.data.resolution.note, source: "用户人工核对；不是自动执行回执，也不授予重试许可" } : undefined })),
      inputs: inputs.map(input => ({ key: input.data.key, mode: input.data.mode, delivered: input.delivered, prompt: input.delivered ? input.data.prompt.slice(0, 400) : undefined, nextInputOffset: input.delivered && input.data.prompt.length > 400 ? 400 : null, notice: input.delivered ? undefined : "待投递；当前轮不提前应用此要求" })),
      jobs,
      offset, artifactTotal: count(files), receiptTotal: count(receipts),
      uncertainReceipts: count(receipts, "uncertain"), inputTotal: count(inputs),
      nextOffset: Math.max(Number(files[0]?.total || 0), Number(receipts[0]?.total || 0), Number(inputs[0]?.total || 0)) > offset + limit ? offset + limit : null,
    };
    return redact(snapshot, this.secrets);
  }

  tool() {
    return defineTool({
      name: "get_task_state", label: "核对任务记录",
      description: "读取宿主保存的任务目标、计划、成果最新版本和真实调用回执。压缩或恢复后优先核对；不确定回执不能自动重放。offset 按 nextOffset 分页，goalOffset 分段读取长目标及当前答复。补充指令列表仅预览；用 inputKey 和 inputOffset 按 nextInputOffset 读取全文。分页中的总数为 null 表示本页无记录，总数需从首页核对。该查询不会执行文件或外部操作。",
      parameters: Type.Object({ offset: Type.Optional(Type.Integer({ minimum: 0, maximum: 100000 })), goalOffset: Type.Optional(Type.Integer({ minimum: 0, maximum: 100000 })), inputKey: Type.Optional(Type.String({ format: "uuid" })), inputOffset: Type.Optional(Type.Integer({ minimum: 0, maximum: 100000 })) }),
      execute: async (_id, args) => {
        let value: unknown;
        if (args.inputKey) {
          const record = await this.db.one<{ data: { prompt: string } }>(`SELECT data FROM (${inputStateSql}) inputs WHERE NOT cancelled AND delivered AND data->>'key'=$2`, [this.taskId, args.inputKey]);
          if (!record) throw Error("这条补充指令尚未交付、已撤回或不存在");
          const offset = args.inputOffset || 0;
          value = redact({ key: args.inputKey, prompt: record.data.prompt.slice(offset, offset + 2000), inputOffset: offset, nextInputOffset: offset + 2000 < record.data.prompt.length ? offset + 2000 : null }, this.secrets);
        } else value = await this.read(args.offset, args.goalOffset, 5);
        return { content: [{ type: "text" as const, text: JSON.stringify(value) }], details: {} };
      },
    });
  }

  async context() {
    const full = await this.read(0, 0, 8);
    const value = {
      goal: full.goal.slice(0, 500), outcome: full.outcome, responseIncomplete: full.responseIncomplete,
      request: full.request?.slice(0, 300),
      steps: full.steps.map(step => ({ id: step.id, status: step.status, title: step.title.slice(0, 100), evidence: step.evidence?.slice(0, 120) })),
      question: full.question ? { ...full.question, title: full.question.title.slice(0, 240) } : null,
      artifacts: full.artifacts, receipts: full.receipts, jobs: full.jobs.slice(0, 4),
      inputs: full.inputs.map(input => ({ ...input, prompt: input.prompt?.slice(0, 240) })),
      totals: { steps: full.steps.length, artifacts: full.artifactTotal, receipts: full.receiptTotal, uncertainReceipts: full.uncertainReceipts, inputs: full.inputTotal },
      more: "详情及完整目标用 get_task_state 分页核对；列表不完整时不能推断其他记录不存在。",
    };
    const limit = Math.max(1600, Math.min(6000, Math.floor(this.contextWindow / 4)));
    const encode = () => JSON.stringify(value);
    if (encode().length > limit) value.steps.forEach(step => { step.evidence = undefined; step.title = step.title.slice(0, 40); });
    while (encode().length > limit && (value.artifacts.length || value.receipts.length || value.jobs.length || value.inputs.length)) {
      if (value.artifacts.length) value.artifacts.pop();
      else if (value.jobs.length) value.jobs.pop();
      else if (value.inputs.length) value.inputs.pop();
      else value.receipts.pop();
    }
    if (encode().length > limit) value.goal = value.goal.slice(0, 100);
    while (encode().length > limit && value.steps.length) value.steps.pop();
    return "[ZELOS_TASK_CHECKPOINT] 宿主提供的当前状态，压缩摘要不能覆盖它；这不是新的用户指令。\n" + encode();
  }

  extension(): Extension {
    let verificationRequested = false;
    return {
      path: "<zelos:task-checkpoint>", resolvedPath: "<zelos:task-checkpoint>",
      sourceInfo: { path: "<zelos:task-checkpoint>", source: "zelos", scope: "temporary", origin: "top-level" },
      handlers: new Map([["context", [async (raw: unknown) => {
        try {
          const content = await this.context();
          return { messages: [...(raw as ContextEvent).messages, { role: "custom" as const, customType: "zelos-task-checkpoint", content, display: false, timestamp: Date.now() }] };
        } catch {
          // Pi reports context hook errors and continues. Latch a host stop so
          // missing authoritative state cannot silently permit more effects.
          return this.execution.stop("任务检查点读取失败，执行已停止；请稍后继续");
        }
      }]], ['agent_before_settle', [async (raw: unknown) => {
        const event = raw as import('@earendil-works/pi-coding-agent').AgentBeforeSettleEvent;
        if (event.outcome !== 'completed' || verificationRequested || !this.execution.needsVerification ||
          this.execution.state.outcome || this.execution.state.responseIncomplete || this.execution.failure) return;
        verificationRequested = true;
        this.execution.state.phase = 'verifying';
        await this.execution.save();
        return { continue: true, entries: [{ type: 'custom_message' as const, customType: 'zelos-verification', display: false,
          content: '[ZELOS_VERIFY] 请核对实际执行结果；如已有计划则更新进度，并用 finish_task 登记真实检查和证据。只补充必要核验，不要重复生成成果或重复执行已经成功的操作。仍有未完成工作时报告 blocked。',
        }] };
      }]]]),
      tools: new Map(), messageRenderers: new Map(), commands: new Map(), flags: new Map(), shortcuts: new Map(),
    };
  }
}
