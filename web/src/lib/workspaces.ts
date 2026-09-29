type WorkspaceState = { archived_at?: string | null; deleted_at?: string | null; execution_target?: string; device_id?: string | null };
export function workspaceState(space: WorkspaceState) {
  return space.deleted_at ? '回收站' : space.archived_at ? '已归档' : space.execution_target === 'desktop' && !space.device_id ? '授权已撤销' : '使用中';
}
export function canUseWorkspace(space: WorkspaceState) {
  return !space.deleted_at && !space.archived_at && (space.execution_target !== 'desktop' || !!space.device_id);
}
