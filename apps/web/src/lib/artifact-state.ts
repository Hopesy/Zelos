import type { StoredFile } from "../stores/zelos.ts";
import type { FileChange } from "./agent-types.ts";
import {validWorkspaceView,workspaceViewKey,allowPresentation,type WorkspaceView,type WorkspacePresentation} from './workspace-views.ts';
export type ArtifactTab = {
  key: string;
  kind: "file" | "diff" | "project" | "view";
  view?: WorkspaceView;
  fileId?: string;
  changeId?: string;
  title: string;
  followLatest?: boolean;
};
export type ChangeEntry = { id: string; runId?: string; change: FileChange };
export type ArtifactSession = {
  files: StoredFile[];
  changes: ChangeEntry[];
  tabs: ArtifactTab[];
  active: string;
  open: boolean;
  section: 'artifacts' | 'subtasks';
  fullscreen: boolean;
  width: number;
  pinned: boolean;
  mode: "overview" | "files" | "changes";
  seen: string[];
  presentedRuns: string[];
  manualRun: string | null;
  runId: string;
  expandedPaths: string[];
  projectAvailable: boolean;
  pendingFileIds: string[];
  deliveryReady: boolean;
  views: WorkspaceView[];
  viewGeneration: string;
  viewRequests: string[];
  pendingViews: WorkspacePresentation[];
  viewError:string;
};
export function freshArtifacts(): ArtifactSession {
  return {
    files: [],
    changes: [],
    tabs: [],
    active: "",
    open: false,
    section: 'artifacts',
    fullscreen: false,
    width: 440,
    pinned: false,
    mode: "overview",
    seen: [],
    presentedRuns: [],
    manualRun: null,
    runId: "",
    expandedPaths: [],
    projectAvailable: false,
    pendingFileIds: [],
    deliveryReady: false,
    views: [], viewGeneration: '', viewRequests: [], pendingViews: [],viewError:'',
  };
}
export function latestArtifacts(files: StoredFile[]) {
  const map = new Map<string, StoredFile>();
  for (const file of files.filter((f) => f.kind === "artifact" && !isReviewFile(f))) {
    const key = file.artifact_key || file.id,
      previous = map.get(key);
    if (!previous || (file.version || 1) >= (previous.version || 1))
      map.set(key, file);
  }
  return [...map.values()];
}
export function isReviewFile(file: StoredFile) {
  return /(?:^|\/)(?:\.zelos-review|\.zelos-preview)\//i.test((file.relative_path || file.artifact_key || '').replaceAll('\\', '/'));
}
export function addArtifact(state: ArtifactSession, file: StoredFile) {
  const index = state.files.findIndex((f) => f.id === file.id);
  if (index < 0) state.files.push(file);
  else state.files[index] = file;
  followArtifactTabs(state);
}
export function followArtifactTabs(state: ArtifactSession) {
  for (const tab of state.tabs) {
    if (tab.kind !== 'file' || tab.followLatest === false) continue;
    const previous = state.files.find(file => file.id === tab.fileId);
    if (!previous?.artifact_key) continue;
    const latest = state.files.filter(file => file.artifact_key === previous.artifact_key)
      .reduce((a, b) => (b.version || 1) > (a.version || 1) ? b : a, previous);
    if (latest.id === previous.id) continue;
    const wasActive = state.active === tab.key;
    tab.key = 'file:' + latest.id; tab.fileId = latest.id; tab.title = latest.name;
    if (wasActive) state.active = tab.key;
  }
  state.tabs = state.tabs.filter((tab, index, tabs) => tabs.findIndex(other => other.key === tab.key) === index);
}
export function openArtifact(
  state: ArtifactSession,
  file: StoredFile,
  manual = true,
) {
  addArtifact(state, file);
  const key = "file:" + file.id;
  const followLatest = !file.artifact_key || !state.files.some(other => other.artifact_key === file.artifact_key && (other.version || 1) > (file.version || 1));
  const existing = state.tabs.find(t => t.key === key);
  if (existing) existing.followLatest = followLatest;
  else state.tabs.push({ key, kind: "file", fileId: file.id, title: file.name, followLatest });
  state.active = key;
  state.open = true;
  if (manual) { state.manualRun = state.runId; state.section = 'artifacts'; }
}
export function applyArtifactEvent(
  state: ArtifactSession,
  event: { id: string; type: string; data: any },
  live = true,
) {
  if(event.type==='workspace_browser'){
    const data=event.data,page=data?.page;
    if(data?.version!==1||!page||typeof page.pageId!=='string'||!/^[a-f0-9-]{36}$/i.test(page.pageId))return;
    if(data.closed){state.tabs=state.tabs.filter(tab=>tab.view?.resource?.pageId!==page.pageId);if(!state.tabs.some(tab=>tab.key===state.active))state.active=state.tabs[0]?.key||'';return;}
    const view:WorkspaceView={id:'browser-page',owner:'host',generation:'1',renderer:'native-browser',title:String(page.title||'任务浏览器').slice(0,120),resource:{pageId:page.pageId}};
    const old=state.tabs.find(tab=>tab.view?.resource?.pageId===page.pageId);
    if(old){old.title=view.title;return;}
    if(live&&data.reveal)openWorkspaceView(state,view,false);
    return;
  }
  if(event.type==='workspace_catalog'){
    if(event.data?.version!==1||!Array.isArray(event.data.views))return;
    if(live&&event.data.runId&&state.runId&&event.data.runId!==state.runId)return;
    if(event.data.retiredGeneration&&event.data.retiredGeneration!==state.viewGeneration)return;
    state.views=event.data.views.filter(validWorkspaceView).slice(0,64);state.viewGeneration=event.data.generation;
    if(live){state.tabs=state.tabs.filter(tab=>!tab.view||tab.view.owner==='host'||state.views.some(view=>workspaceViewKey(view)===workspaceViewKey(tab.view!)&&view.generation===tab.view!.generation));
      if(!state.tabs.some(tab=>tab.key===state.active))state.active=state.tabs[0]?.key||'';}
    state.pendingViews=state.pendingViews.filter(item=>item.generation===state.viewGeneration);return;
  }
  if(event.type==='workspace_present'){
    const data=event.data as WorkspacePresentation;
    if(data?.version!==1||typeof data.requestId!=='string'||!validWorkspaceView(data.view))return;
    const identity=`${data.generation}:${data.requestId}`;if(state.viewRequests.includes(identity))return;
    state.viewRequests.push(identity);state.viewRequests=state.viewRequests.slice(-2048);
    if(data.generation!==state.viewGeneration)return;
    if(!state.views.some(view=>workspaceViewKey(view)===workspaceViewKey(data.view)&&view.generation===data.generation))return;
    const definition=state.views.find(view=>workspaceViewKey(view)===workspaceViewKey(data.view));if(definition)definition.resource=data.view.resource;
    if(!live||data.runId!==state.runId)return;
    if(data.timing==='passive'){
      for(const tab of state.tabs)if(tab.view&&workspaceViewKey(tab.view)===workspaceViewKey(data.view)&&JSON.stringify(tab.view.resource)===JSON.stringify(data.view.resource)){tab.title=data.view.title;tab.view=data.view;}return;
    }
    if(data.timing==='delivery'&&!state.deliveryReady){state.pendingViews.push(data);return;}
    if(data.timing==='delivery'&&!allowPresentation(state,'delivery'))return;
    openWorkspaceView(state,data.view,false);if(!state.presentedRuns.includes(state.runId))state.presentedRuns.push(state.runId);return;
  }
  if (
    ![
      "execution",
      "artifact",
      "subtask_artifacts",
      "file_change",
      "artifact_present",
      "registered",
      "workspace_preview",
      "message_frame",
      "message_patch",
      "state",
    ].includes(event.type)
  )
    return;
  if (['message_frame','message_patch'].includes(event.type) && !(event.data.responsePhase === 'final' && event.data.blocks?.some((block:any) => block.type === 'text' && (block.text || block.append)))) return;
  if (state.seen.includes(String(event.id))) return;
  state.seen.push(String(event.id));
  if (event.type === 'subtask_artifacts') {
    if(event.data.replace) {
      state.files=state.files.filter(file=>file.task_id!==event.data.taskId);
      const selected=new Set((event.data.files||[]).map((file:StoredFile)=>file.id));
      state.tabs=state.tabs.filter(tab=>tab.kind!=='file'||state.files.some(file=>file.id===tab.fileId)||selected.has(tab.fileId));
      if(!state.tabs.some(tab=>tab.key===state.active))state.active=state.tabs[0]?.key||'';
    }
    for (const file of event.data.files || []) addArtifact(state, file);
    return;
  }
  if (event.type === "execution" && event.data.runId && event.data.runId !== state.runId) {
    state.runId = event.data.runId;
    state.pendingFileIds = [];
    state.deliveryReady = false;
    state.pendingViews=[];
  }
  if ((['message_frame','message_patch'].includes(event.type) && event.data.runId === state.runId) || (event.type === 'state' && event.data.status === 'completed')) state.deliveryReady = true;
  if(live&&state.deliveryReady&&state.pendingViews.length){
    const pending=state.pendingViews.splice(0).filter(item=>item.runId===state.runId&&item.generation===state.viewGeneration);
    if(allowPresentation(state,'delivery')&&pending.length){openWorkspaceView(state,pending[0]!.view,false);if(!state.presentedRuns.includes(state.runId))state.presentedRuns.push(state.runId);}
  }
  if (event.type === "workspace_preview") {
    // A successful start is an explicit request to show the website now,
    // independent of final-answer delivery and earlier manual panel actions.
    // Stop events and history replay must never open the panel.
    state.projectAvailable = event.data.running !== false;
    if (state.projectAvailable) {
      const previewRun = event.data.runId || state.runId || 'legacy';
      const key = 'project:' + previewRun;
      const presentation = `preview:${previewRun}:${event.data.previewId || event.data.port || 'workspace'}`;
      const first = !state.presentedRuns.includes(presentation);
      if (!state.presentedRuns.includes(key)) state.presentedRuns.push(key);
      if (first) state.presentedRuns.push(presentation);
      // Final delivery must not reopen a preview the reader has since closed.
      if (!state.presentedRuns.includes(previewRun)) state.presentedRuns.push(previewRun);
      if (allowPresentation(state,'explicit',live) && first) openProject(state, false);
    }
  }
  if (event.type === "artifact") {
    const file = event.data as StoredFile;
    addArtifact(state, file);
  }
  if (event.type === "file_change" && event.data.change)
    state.changes.push({
      id: String(event.id),
      runId: event.data.runId,
      change: event.data.change,
    });
  if (event.type === "artifact_present") {
    const runId = event.data.runId || state.runId || "legacy";
    const already = state.presentedRuns.includes(runId);
    if (runId === state.runId) state.pendingFileIds = [...new Set([...state.pendingFileIds, ...(event.data.fileIds || [])])];
    // Replay records previous presentation without opening anything.
    if (!live && !already) state.presentedRuns.push(runId);
  }
  const runId = state.runId || 'legacy';
  if (live && state.deliveryReady && !state.presentedRuns.includes(runId)) {
    const file = state.pendingFileIds.map(id => state.files.find(file => file.id === id && !isReviewFile(file))).find(Boolean);
    const project = state.projectAvailable && state.presentedRuns.includes('project:' + runId);
    if (!file && !project) return;
    state.presentedRuns.push(runId);
    if (!allowPresentation(state,'delivery')) return;
    // Open one primary deliverable once, after final output begins. All other
    // files remain available in the cards/overview without stealing focus.
    if (project) openProject(state, false);
    else if (file) openArtifact(state, file, false);
  }
}
export function openProject(state: ArtifactSession, manual = true) {
  const key = 'project:workspace';
  if (!state.tabs.some(tab => tab.key === key)) state.tabs.push({ key, kind: 'project', title: '网站预览' });
  state.active = key;
  state.open = true;
  state.section = 'artifacts';
  if (manual) state.manualRun = state.runId;
}

export function openWorkspaceView(state:ArtifactSession,view:WorkspaceView,manual=true){
  if(!validWorkspaceView(view))return;
  const resource=view.resource||{};
  if(view.renderer==='native-browser'){
    if(!resource.pageId)return;
    const existing=state.tabs.find(tab=>tab.view?.renderer==='native-browser'&&tab.view.resource?.pageId===resource.pageId);
    if(existing){state.active=existing.key;state.open=true;state.section='artifacts';if(manual)state.manualRun=state.runId;return;}
  }
  if(view.renderer==='subtasks'){state.section='subtasks';state.open=true;if(manual)state.manualRun=state.runId;return;}
  if(view.renderer==='file'&&!state.files.some(file=>file.id===resource.fileId))return;
  if(view.renderer==='diff'&&!state.changes.some(change=>change.id===resource.changeId))return;
  if(view.renderer==='subtask'&&!resource.taskId)return;
  if(view.renderer==='html'&&!state.files.some(file=>file.id===resource.fileId))return;
  const key=`view:${workspaceViewKey(view)}:${view.instance==='singleton'?'singleton':resource.fileId||resource.taskId||resource.changeId||resource.pageId||'default'}`;
  const tab:ArtifactTab={key,kind:view.renderer==='file'?'file':view.renderer==='diff'?'diff':'view',title:view.title,view,
    fileId:view.renderer==='file'?resource.fileId:undefined,changeId:resource.changeId,followLatest:false};
  const at=state.tabs.findIndex(item=>item.key===key);
  if(at<0&&state.tabs.length>=30){state.viewError='工作区已打开 30 个标签，请先关闭部分标签，再从视图入口打开。';return;}
  state.viewError='';if(at<0)state.tabs.push(tab);else state.tabs[at]=tab;
  state.active=key;state.open=true;state.section='artifacts';if(manual)state.manualRun=state.runId;
}
