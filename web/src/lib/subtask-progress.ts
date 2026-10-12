import type { ExecutionState } from './agent-types.ts';
export type Subtask = {
  id: string; title: string; status: string; parent_tool_call_id: string;
  error?: string; output?: string; permission_mode: string; tokens?: string;
  phase?: string; tools?: number; steps?: ExecutionState['steps']; question?: ExecutionState['question'];
};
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
  return {
    total: items.length,
    completed: items.filter(child => child.status === 'completed').length,
    running: items.filter(child => child.status === 'running' && !child.question).length,
    queued: items.filter(child => child.status === 'queued').length,
    waiting: items.filter(child => child.status === 'waiting' || child.status === 'running' && child.question).length,
    failed: items.filter(child => ['failed', 'blocked', 'interrupted'].includes(child.status)).length,
    stopped: items.filter(child => child.status === 'cancelled').length,
  };
}
export function subtaskLabel(child: Subtask) {
  if (activeSubtask(child) && child.question) return child.question.kind === 'permission' ? '等待授权' : '等待答复';
  if (child.status === 'running') return ({ preparing: '准备中', compacting: '整理上下文', retrying: '恢复连接', verifying: '核验成果' } as Record<string, string>)[child.phase || ''] || '执行中';
  return ({ queued: '等待执行', waiting: '等待答复', completed: '已完成', blocked: '需要处理', failed: '执行失败', cancelled: '已停止', interrupted: '已中断' } as Record<string, string>)[child.status] || child.status;
}
