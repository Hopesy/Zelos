import { randomUUID } from 'node:crypto';
import type { AgentSessionEvent } from '@earendil-works/pi-coding-agent';

export type RecoveryState = {
  id: string; kind: 'retry' | 'compaction' | 'branch'; status: 'waiting' | 'running' | 'completed' | 'failed' | 'cancelled';
  startedAt: number; updatedAt: number; retryAt?: number; attempt?: number; maxAttempts?: number;
  reason?: 'manual' | 'threshold' | 'overflow'; error?: string; messageIds: string[];
};
const active = (value?: RecoveryState) => value && ['waiting', 'running'].includes(value.status);

/** Public recovery state follows SDK events; no second retry loop in the host. */
export class AgentRecovery {
  state?: RecoveryState;
  constructor(private clean: (text: string) => string, private emit: (value: RecoveryState) => void,
    private summaryKind: 'compaction' | 'branch' = 'compaction') {}
  observe(event: AgentSessionEvent, failedMessageId?: string, aborted = false) {
    const now = Date.now(), previous = this.state;
    let next: RecoveryState | undefined;
    const begin = (kind: RecoveryState['kind']): RecoveryState => active(previous) && previous!.kind === kind
      ? { ...previous!, updatedAt: now, messageIds: [...previous!.messageIds] }
      : { id: randomUUID(), kind, status: 'running', startedAt: now, updatedAt: now, messageIds: [] };
    if (event.type === 'auto_retry_start' || event.type === 'summarization_retry_scheduled') {
      next = begin(event.type === 'auto_retry_start' ? 'retry' : this.summaryKind);
      Object.assign(next, { status: 'waiting', retryAt: now + event.delayMs, attempt: event.attempt,
        maxAttempts: event.maxAttempts, error: this.clean(event.errorMessage).slice(0, 1600) });
      if (event.type === 'auto_retry_start' && failedMessageId && !next.messageIds.includes(failedMessageId)) next.messageIds.push(failedMessageId);
    } else if (event.type === 'compaction_start') {
      next = begin('compaction'); next.reason = event.reason;
      if (event.reason === 'overflow' && failedMessageId) next.messageIds.push(failedMessageId);
    } else if(event.type==='summarization_retry_attempt_start'){
      const kind=event.source==='branchSummary'?'branch':'compaction';this.summaryKind=kind;
      next={...begin(kind),status:'running',retryAt:undefined};
    } else if (event.type === 'turn_start' && active(previous) && previous!.kind === 'retry') {
      next = { ...previous!, status: 'running', retryAt: undefined, updatedAt: now };
    } else if (event.type === 'auto_retry_end' && previous?.kind === 'retry') {
      next = { ...previous, status: event.success ? 'completed' : aborted ? 'cancelled' : 'failed',
        retryAt: undefined, updatedAt: now, error: event.success || aborted ? undefined : this.clean(event.finalError || previous.error || '模型连接恢复失败').slice(0, 1600) };
    } else if (event.type === 'compaction_end') {
      const current=active(previous)&&previous!.kind==='compaction'?previous!:begin('compaction');
      if(event.reason==='overflow'&&failedMessageId&&!current.messageIds.includes(failedMessageId))current.messageIds.push(failedMessageId);
      next = { ...current, reason:event.reason, status: event.result ? 'completed' : event.aborted ? 'cancelled' : 'failed',
        retryAt: undefined, updatedAt: now, error: event.errorMessage ? this.clean(event.errorMessage).slice(0, 1600) : undefined };
    }
    if (!next) return false;
    this.state = next; this.emit(next); return true;
  }
  complete() {
    if (!active(this.state)) return false;
    this.state = { ...this.state!, status: 'completed', retryAt: undefined, updatedAt: Date.now(), error: undefined };
    this.emit(this.state); return true;
  }
  summary(kind:'compaction'|'branch'){this.summaryKind=kind;}
  finish(cancelled: boolean) {
    if (!active(this.state)) return false;
    this.state = { ...this.state!, status: cancelled ? 'cancelled' : 'failed', retryAt: undefined, updatedAt: Date.now() };
    this.emit(this.state); return true;
  }
}
