import type { Task, Workspace } from '../stores/zelos';
export type TaskDirectory = { id: string; name: string; workspace?: Workspace; tasks: Task[] };
export function taskDirectories(tasks: Task[], workspaces: Workspace[], view: string): TaskDirectory[] {
  const spaces = new Map(workspaces.map(space => [space.id, space]));
  for (const task of tasks) if (task.workspace_id && task.workspace && !spaces.has(task.workspace_id)) spaces.set(task.workspace_id, task.workspace);
  const visible = (space: Workspace) => view === 'archived-tasks'
    ? !space.deleted_at
    : !space.deleted_at && (view === 'archived' ? !!space.archived_at : !space.archived_at);
  const taskVisible = (task: Task) => view === 'archived-tasks' ? !!task.archived_at : view === 'archived' ? true : !task.archived_at;
  const groups = new Map<string, TaskDirectory>();
  for (const space of spaces.values()) if (visible(space)) groups.set(space.id, {id:space.id,name:space.name,workspace:space,tasks:[]});
  for (const task of tasks) {
    if (!taskVisible(task)) continue;
    const id = task.workspace_id || 'legacy';
    if (!groups.has(id)) {
      if (spaces.has(id) || view === 'archived') continue;
      groups.set(id,{id,name:id === 'legacy' ? '历史任务' : '工作空间不可用',tasks:[]});
    }
    groups.get(id)!.tasks.push(task);
  }
  for (const group of groups.values()) group.tasks.sort((a,b) => Number(!!b.pinned_at)-Number(!!a.pinned_at)
    || (b.pinned_at || '').localeCompare(a.pinned_at || '') || (b.created || '').localeCompare(a.created || ''));
  return [...groups.values()].sort((a,b) => Number(!!b.workspace?.pinned_at)-Number(!!a.workspace?.pinned_at)
    || (b.workspace?.pinned_at || '').localeCompare(a.workspace?.pinned_at || ''));
}
