import type { StoredFile } from "../stores/zelos.ts";
import type { FileChange } from "./agent-types.ts";
export type ArtifactTab = {
  key: string;
  kind: "file" | "diff";
  fileId?: string;
  changeId?: string;
  title: string;
};
export type ChangeEntry = { id: string; runId?: string; change: FileChange };
export type ArtifactSession = {
  files: StoredFile[];
  changes: ChangeEntry[];
  tabs: ArtifactTab[];
  active: string;
  open: boolean;
  fullscreen: boolean;
  width: number;
  pinned: boolean;
  mode: "overview" | "files" | "changes";
  seen: string[];
  presentedRuns: string[];
  manualRun: string | null;
  runId: string;
  expandedPaths: string[];
};
export function freshArtifacts(): ArtifactSession {
  return {
    files: [],
    changes: [],
    tabs: [],
    active: "",
    open: false,
    fullscreen: false,
    width: 440,
    pinned: false,
    mode: "overview",
    seen: [],
    presentedRuns: [],
    manualRun: null,
    runId: "",
    expandedPaths: [],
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
}
export function openArtifact(
  state: ArtifactSession,
  file: StoredFile,
  manual = true,
) {
  addArtifact(state, file);
  const key = "file:" + file.id;
  if (!state.tabs.some((t) => t.key === key))
    state.tabs.push({ key, kind: "file", fileId: file.id, title: file.name });
  state.active = key;
  state.open = true;
  if (manual) state.manualRun = state.runId;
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
    ].includes(event.type)
  )
    return;
  if (state.seen.includes(String(event.id))) return;
  state.seen.push(String(event.id));
  if (event.type === "execution") state.runId = event.data.runId || state.runId;
  if (event.type === "artifact") {
    const file = event.data as StoredFile;
    addArtifact(state, file);
    // Follow revisions of an automatically opened file without opening another
    // tab or stealing focus from a user-selected historical version/diff.
    if (live && file.artifact_key && state.manualRun !== state.runId) {
      for (const tab of state.tabs) {
        const previous = state.files.find(item => item.id === tab.fileId);
        if (tab.kind !== "file" || previous?.artifact_key !== file.artifact_key || (previous.version || 1) >= (file.version || 1)) continue;
        const wasActive = state.active === tab.key;
        tab.key = "file:" + file.id; tab.fileId = file.id; tab.title = file.name;
        if (wasActive) state.active = tab.key;
      }
    }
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
    }
    if (!already) state.presentedRuns.push(runId);
  }
}
