type WorkspaceState = { archived_at?: string | null; deleted_at?: string | null; execution_target?: string; device_id?: string | null; online?: boolean };
export function workspaceState(space: WorkspaceState) {
  return space.deleted_at ? '回收站' : space.archived_at ? '已归档' : space.execution_target === 'desktop' && !space.device_id ? '授权已撤销' : '使用中';
}
export function canUseWorkspace(space: WorkspaceState) {
  return !space.deleted_at && !space.archived_at && (space.execution_target !== 'desktop' || !!space.device_id);
}
export function workspaceIssue(space?: WorkspaceState) {
  if (!space) return '';
  if (!canUseWorkspace(space)) return `工作空间${workspaceState(space)}，请恢复或重新选择。`;
  if (space.execution_target === 'desktop' && space.online === false) return '本机设备离线，请打开对应设备上的 Zelos 后再发送。';
  return '';
}
