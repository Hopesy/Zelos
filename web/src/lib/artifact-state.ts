import type { StoredFile } from "../stores/zelos.ts";
import type { FileChange } from "./agent-types.ts";
export type ArtifactTab = {
  key: string;
  kind: "file" | "diff" | "project";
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
  }
  if ((['message_frame','message_patch'].includes(event.type) && event.data.runId === state.runId) || (event.type === 'state' && event.data.status === 'completed')) state.deliveryReady = true;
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
      if (live && first) openProject(state, false);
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
    if (state.manualRun === state.runId || state.pinned) return;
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
