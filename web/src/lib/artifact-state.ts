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
  };
}
export function latestArtifacts(files: StoredFile[]) {
  const map = new Map<string, StoredFile>();
  for (const file of files.filter((f) => f.kind === "artifact")) {
    const key = file.artifact_key || file.id,
      previous = map.get(key);
    if (!previous || (file.version || 1) >= (previous.version || 1))
      map.set(key, file);
  }
  return [...map.values()];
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
      "file_change",
      "artifact_present",
      "registered",
      "workspace_preview",
    ].includes(event.type)
  )
    return;
  if (state.seen.includes(String(event.id))) return;
  state.seen.push(String(event.id));
  if (event.type === "execution") state.runId = event.data.runId || state.runId;
  if (event.type === "workspace_preview") {
    state.projectAvailable = true;
    const key = 'project:' + (event.data.runId || state.runId || 'legacy');
    if (live && !state.presentedRuns.includes(key) && state.manualRun !== state.runId) openProject(state, false);
    if (!state.presentedRuns.includes(key)) state.presentedRuns.push(key);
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
    const files = (event.data.fileIds || [])
      .map((id: string) => state.files.find((f) => f.id === id))
      .filter(Boolean) as StoredFile[];
    // A replay registers deliveries but cannot reopen a deliberately collapsed panel.
    if (live && !already && state.manualRun !== state.runId && files.length) {
      for (const file of files.slice().reverse())
        openArtifact(state, file, false);
      if (state.presentedRuns.includes('project:' + runId) && files.some(file => /\.html?$/i.test(file.name))) openProject(state, false);
    }
    if (!already) state.presentedRuns.push(runId);
  }
}
export function openProject(state: ArtifactSession, manual = true) {
  const key = 'project:workspace';
  if (!state.tabs.some(tab => tab.key === key)) state.tabs.push({ key, kind: 'project', title: '网站预览' });
  state.active = key;
  state.open = true;
  if (manual) { state.manualRun = state.runId; state.section = 'artifacts'; }
}
