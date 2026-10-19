import type { ExecutionState } from './agent-types.ts';
import type { SubtaskActivityEvent } from './subtask-activity.ts';
import type { SubtaskExecutionTiming } from './subtask-timing.ts';
export type Subtask = {
  id: string; title: string; status: string; parent_tool_call_id: string;
  created?: string; updated?: string;
  execution_timing?: SubtaskExecutionTiming;
  error?: string; output?: string; output_truncated?: boolean; permission_mode: string; tokens?: string;
  phase?: string; tools?: number; steps?: ExecutionState['steps']; question?: ExecutionState['question'];
  coordination_id?: string; retry_of?: string; superseded_by?: string;
  source_id?: string; delivery_status?: string; review_status?: string;
  activity?: SubtaskActivityEvent;
  project_recovery?: { attempt: number; maxAttempts: number; status: string; retryAt?: number };
};
export function sortedSubtasks(items: Subtask[]) {
  const rank = (child: Subtask) => child.superseded_by ? 6 : child.status === 'running' && !child.question ? 0
    : child.status === 'waiting' || activeSubtask(child) && child.question ? 1 : child.status === 'queued' ? 2
    : ['failed', 'blocked', 'interrupted'].includes(child.status) ? 3 : child.status === 'completed' ? 4 : 5;
  return [...items].sort((a, b) => rank(a) - rank(b));
}
export const activeSubtask = (child: Subtask) => ['queued', 'running', 'waiting'].includes(child.status);
export function subtaskGroups(items: Subtask[]) {
  const groups = new Map<string, Subtask[]>();
  for (const child of items) {
    const batch = groups.get(child.parent_tool_call_id) || [];
    batch.push(child); groups.set(child.parent_tool_call_id, batch);
  }
  return [...groups].map(([id, items]) => ({ id, items, active: items.some(activeSubtask) }));
}
export function subtaskProgress(items: Subtask[]) {
  items = items.filter(child => !child.superseded_by);
  return {
    total: items.length,
    completed: items.filter(child => child.status === 'completed').length,
    running: items.filter(child => child.status === 'running' && !child.question).length,
    queued: items.filter(child => child.status === 'queued').length,
    coordinating: items.filter(child => child.status === 'waiting' && child.phase === 'coordinating' && !child.question).length,
    waiting: items.filter(child => child.status === 'waiting' && child.phase !== 'coordinating' || activeSubtask(child) && child.question).length,
    failed: items.filter(child => ['failed', 'blocked', 'interrupted'].includes(child.status)).length,
    stopped: items.filter(child => child.status === 'cancelled').length,
  };
}
export function subtaskLabel(child: Subtask) {
  if (child.superseded_by) return '已创建补跑任务';
  if (child.status === 'queued' && child.project_recovery?.status === 'waiting') return `等待断点续跑（${child.project_recovery.attempt}/${child.project_recovery.maxAttempts}）`;
  if (child.status === 'waiting' && child.phase === 'coordinating') return '等待主任务答复';
  if (activeSubtask(child) && child.question) return child.question.kind === 'permission' ? '等待授权' : '等待答复';
  if (child.status === 'running') return ({ preparing: '准备中', compacting: '整理上下文', retrying: '恢复连接', verifying: '核验成果' } as Record<string, string>)[child.phase || ''] || '执行中';
  return ({ queued: '等待执行', waiting: '等待答复', completed: '已完成', blocked: '需要处理', failed: '执行失败', cancelled: '已停止', interrupted: '已中断' } as Record<string, string>)[child.status] || child.status;
}
