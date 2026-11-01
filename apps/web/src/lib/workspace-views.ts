export type WorkspaceView = {
  id: string; title: string; owner: string; generation: string;
  instance?: 'singleton'|'resource';
  renderer: 'file' | 'html' | 'project' | 'diff' | 'subtasks' | 'subtask' | 'browser' | 'native-browser';
  resource?: { fileId?: string; changeId?: string; taskId?: string; pageId?:string };
};
export type WorkspacePresentation = { version: 1; requestId: string; runId: string; generation: string; view: WorkspaceView; timing: 'immediate' | 'delivery' | 'passive' };
export const builtinViews = [
  { id: 'files', title: '成果文件', icon: 'Files' },
  { id: 'changes', title: '文件变更', icon: 'GitBranch' },
  { id: 'project', title: '网页预览', icon: 'Globe' },
  { id: 'subtasks', title: '子任务', icon: 'Workflow' },
  { id: 'browser', title: '助手浏览器', icon: 'Monitor' },
  { id: 'native-browser', title: '任务浏览器', icon: 'Globe' },
] as const;
export function validWorkspaceView(value: any): value is WorkspaceView {
  return !!value && typeof value.id === 'string' && value.id.length <= 128 && typeof value.owner === 'string' && value.owner.length <= 128
    && typeof value.generation === 'string' && value.generation.length <= 128 && typeof value.title === 'string' && value.title.length <= 120
    && (value.instance===undefined||['singleton','resource'].includes(value.instance))
    && ['file', 'html', 'project', 'diff', 'subtasks', 'subtask', 'browser','native-browser'].includes(value.renderer)
    && (!value.resource || typeof value.resource === 'object' && !Array.isArray(value.resource)
      && Object.entries(value.resource).every(([key, item]) => ['fileId', 'changeId', 'taskId','pageId'].includes(key) && typeof item === 'string' && /^[\w.:-]{1,128}$/.test(item)));
}
export function workspaceViewKey(view: WorkspaceView) { return `${view.owner}/${view.id}`; }
export function allowPresentation(state:{runId:string;manualRun:string|null;pinned:boolean;presentedRuns:string[]},reason:'explicit'|'delivery'|'subtasks',live=true){
  if(!live)return false;
  if(reason==='explicit')return true;
  return state.manualRun!==state.runId&&!state.pinned&&(reason!=='subtasks'||!state.presentedRuns.includes(state.runId));
}
export function reorderTabs<T extends { key: string }>(tabs: T[], key: string, target: string) {
  const from = tabs.findIndex(tab => tab.key === key), to = tabs.findIndex(tab => tab.key === target);
  if (from < 0 || to < 0 || from === to) return tabs;
  const next = [...tabs], [item] = next.splice(from, 1); next.splice(to, 0, item!); return next;
}
