export type RecoveryState = {
  id: string; kind: 'retry' | 'compaction' | 'branch'; status: 'waiting' | 'running' | 'completed' | 'failed' | 'cancelled';
  startedAt: number; updatedAt: number; retryAt?: number; attempt?: number; maxAttempts?: number;
  reason?: 'manual' | 'threshold' | 'overflow'; error?: string; messageIds: string[];
};
export function recoveryLabel(value: RecoveryState, now: number, running: boolean) {
  const compact = value.kind === 'compaction';
  if (value.kind === 'branch') {
    if (value.status === 'completed') return '分支摘要已生成';
    if (value.status === 'cancelled' || !running && ['waiting', 'running'].includes(value.status)) return '分支摘要已停止';
    if (value.status === 'failed') return '分支摘要生成失败';
    if (value.status === 'running') return '正在重新生成分支摘要';
    const seconds = Math.max(0, Math.ceil(((value.retryAt || now) - now) / 1000));
    return '分支摘要请求暂时失败' + (seconds ? `，${seconds} 秒后重试` : '，正在重新连接');
  }
  if (value.status === 'completed') return compact ? '上下文已整理，原始消息已保留' : '连接已恢复';
  if (value.status === 'cancelled' || !running && ['waiting', 'running'].includes(value.status)) return compact ? '上下文整理已停止' : '连接恢复已停止';
  if (value.status === 'failed') return compact ? '上下文整理失败' : '连接恢复失败';
  if (value.status === 'waiting') {
    const seconds = Math.max(0, Math.ceil(((value.retryAt || now) - now) / 1000));
    return (compact ? '摘要请求暂时失败' : '模型连接暂时中断') + (seconds ? `，${seconds} 秒后重试` : '，正在重新连接');
  }
  return compact ? value.attempt ? '正在重新整理上下文' : '正在整理上下文' : '正在重新请求模型';
}
