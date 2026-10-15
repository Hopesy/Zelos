import { defineStore } from "pinia";
import { ref, watch } from "vue";
import {
  freshArtifacts,
  followArtifactTabs,
  openArtifact,
  addArtifact,
  applyArtifactEvent,
  type ArtifactSession,
  type ChangeEntry,
} from "../lib/artifact-state.ts";
import type { StoredFile } from "./zelos.ts";
export const useArtifacts = defineStore("artifacts", () => {
  const sessions = ref<Record<string, ArtifactSession>>({});
  const account = ref("");
  function session(id: string) {
    if (sessions.value[id]) return sessions.value[id];
    const state = freshArtifacts();
    try {
      const saved = JSON.parse(
        sessionStorage.getItem(`zelos-artifacts:${account.value}:${id}`) ||
          "null",
      );
      if (saved && typeof saved.open === "boolean") {
        state.open = saved.open;
        state.section = saved.section === 'subtasks' ? 'subtasks' : 'artifacts';
        state.manualRun = typeof saved.manualRun === 'string' ? saved.manualRun : null;
        state.pinned = Boolean(saved.pinned);
        state.width = Math.max(340, Math.min(1000, Number(saved.width) || 440));
        state.active = typeof saved.active === "string" ? saved.active : "";
        state.tabs = Array.isArray(saved.tabs)
          ? saved.tabs
              .filter(
                (t: any) =>
                  t &&
                  typeof t.key === "string" &&
                  ["file", "diff", "project"].includes(t.kind) &&
                  typeof t.title === "string",
              )
              .slice(0, 30)
          : [];
      }
    } catch {
      /* Optional UI persistence. */
    }
    sessions.value[id] = state;
    return sessions.value[id]!;
  }
  watch(
    () =>
      Object.entries(sessions.value).map(
        ([id, s]) =>
          [
            id,
            {
              open: s.open,
              section: s.section,
              manualRun: s.manualRun,
              pinned: s.pinned,
              width: s.width,
              active: s.active,
              tabs: s.tabs.map((t) => ({ ...t })),
            },
          ] as const,
      ),
    (values) => {
      if (!account.value) return;
      try {
        for (const [id, value] of values)
          sessionStorage.setItem(
            `zelos-artifacts:${account.value}:${id}`,
            JSON.stringify(value),
          );
      } catch {
        /* Optional UI persistence. */
      }
    },
    { deep: true },
  );
  function hydrate(
    id: string,
    files: StoredFile[],
    events: { id: string; type: string; data: any }[],
    runId = "",
  ) {
    const state = session(id);
    state.files = [];
    const preview = [...events].reverse().find(event => event.type === 'workspace_preview');
    state.projectAvailable = !!preview && preview.data.running !== false;
    files.forEach((f) => addArtifact(state, f));
    followArtifactTabs(state);
    events.forEach((event) =>
      applyArtifactEvent(
        state,
        ['artifact', 'subtask_artifacts'].includes(event.type) ? { ...event, type: "registered" } : event,
        false,
      ),
    );
    state.tabs = state.tabs.filter((t) =>
      t.kind === "file"
        ? state.files.some((f) => f.id === t.fileId)
        : t.kind === 'project' || state.changes.some((c) => c.id === t.changeId),
    );
    if (!state.tabs.some((t) => t.key === state.active))
      state.active = state.tabs[0]?.key || "";
    state.runId = runId;
    state.fullscreen = false;
  }
  function open(id: string, file: StoredFile) {
    openArtifact(session(id), file);
  }
  function diff(id: string, entry: ChangeEntry) {
    const state = session(id),
      key = "diff:" + entry.id;
    if (!state.tabs.some((t) => t.key === key))
      state.tabs.push({
        key,
        kind: "diff",
        changeId: entry.id,
        title: entry.change.path.split("/").pop() || entry.change.path,
      });
    state.active = key;
    state.section = 'artifacts';
    state.open = true;
    state.manualRun = state.runId;
  }
  function collapse(id: string) {
    const state = session(id);
    state.open = false;
    state.fullscreen = false;
    state.manualRun = state.runId;
  }
  function toggle(id: string) {
    const state = session(id);
    if (state.open) collapse(id);
    else {
      state.open = true;
      state.manualRun = state.runId;
    }
  }
  function close(id: string, key: string) {
    const state = session(id),
      index = state.tabs.findIndex((t) => t.key === key);
    state.tabs = state.tabs.filter((t) => t.key !== key);
    if (state.active === key)
      state.active = state.tabs[Math.max(0, index - 1)]?.key || "";
    state.manualRun = state.runId;
  }
  function reset(owner = "") {
    sessions.value = {};
    account.value = owner;
  }
  return {
    sessions,
    session,
    hydrate,
    open,
    diff,
    collapse,
    toggle,
    close,
    reset,
    event: (id: string, event: any) => applyArtifactEvent(session(id), event),
  };
});
