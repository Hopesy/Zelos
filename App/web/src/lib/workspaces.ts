import type { ExecutionStatus } from '../desktop';
import type { Task, Workspace } from '../stores/zelos';
export function taskExecutionTarget(task: Task, workspaces: Workspace[]) {
  const workspace = task.workspace || workspaces.find(space => space.id === task.workspace_id);
  return workspace ? workspace.execution_target === 'desktop' ? 'desktop' : 'cloud' : task.workspace_id ? undefined : 'cloud';
}
type WorkspaceState = { id?: string; archived_at?: string | null; deleted_at?: string | null; execution_target?: string; device_id?: string | null; online?: boolean };
export function workspaceDirectoryMissing(space?: WorkspaceState | null, local?: ExecutionStatus | null) {
  return space?.execution_target === 'desktop' && !!local?.deviceId && space.device_id === local.deviceId &&
    local.workspaces?.some(item => item.id === space.id && item.directoryState === 'missing') === true;
}
export function workspaceState(space: WorkspaceState) {
  return space.deleted_at ? '已移除' : space.archived_at ? '已归档' : '使用中';
}
export function canUseWorkspace(space: WorkspaceState) {
  return !space.deleted_at && !space.archived_at;
}
export function needsLocalFolder(space?: WorkspaceState, local?: ExecutionStatus | null) {
  return space?.execution_target === 'desktop' && !!local && !['connecting', 'reconnecting'].includes(local.phase || '') &&
    (!space.device_id || space.device_id !== local.deviceId || !local.workspaceIds?.includes(space.id || ''));
}
export function workspaceConnection(space?: WorkspaceState, local?: ExecutionStatus | null) {
  if (space?.execution_target !== 'desktop') return { online: true, label: '云端', issue: '' };
  if (local) {
    if (local.phase === 'connecting' || local.phase === 'reconnecting') return { online: false, label: '正在准备', issue: '正在准备本地执行环境，请稍候…' };
    if (needsLocalFolder(space, local)) return { online: false, label: '选择文件夹', issue: '请为此本地空间选择当前电脑上的文件夹。' };
    if (space.device_id === local.deviceId) return local.online
      ? { online: true, label: '本地', issue: '' }
      : { online: false, label: '暂不可用', issue: local.error || '本地执行环境暂不可用，请重试。' };
  }
  return { online: !!space.device_id && space.online !== false, label: '本地', issue: !space.device_id || space.online === false ? '本地空间暂不可用，请在桌面版中选择本地文件夹。' : '' };
}
export function workspaceIssue(space?: WorkspaceState, local?: ExecutionStatus | null) {
  if (!space) return '';
  if (space.execution_target === 'desktop' && !space.archived_at && !space.deleted_at && local) return workspaceConnection(space, local).issue;
  if (!canUseWorkspace(space)) return `工作空间${workspaceState(space)}，请恢复或重新选择。`;
  return workspaceConnection(space, local).issue;
}
