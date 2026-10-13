import type { ConversationTurn } from './message-frames.ts';
import type { StoredFile } from '../stores/zelos.ts';
import { latestArtifacts } from './artifact-state.ts';
export function responseArtifacts(turns: ConversationTurn[], events: { id?: string; type: string; data: any }[], files: StoredFile[]) {
  const result = new Map<string, { files: StoredFile[]; workingFiles: StoredFile[]; changes: number; projectPreview: boolean }>();
  const changedPaths = new Map<string, Set<string>>();
  const owners = new Map<string, string>();
  for (const turn of turns) { result.set(turn.id, { files: [], workingFiles: [], changes: 0, projectPreview: false }); changedPaths.set(turn.id, new Set()); for (const run of turn.runIds) owners.set(run, turn.id); }
  let runId = '';
  const seen = new Set<string>(), byId = new Map(files.map(file => [file.id, file]));
  for (const event of events) {
    if (event.id && seen.has(event.id)) continue;
    if (event.id) seen.add(event.id);
    if (event.type === 'execution') runId = event.data.runId || runId;
    const owner = owners.get(event.data.runId || runId), entry = owner && result.get(owner);
    if (!entry) continue;
    if (event.type === 'file_change' && event.data.change?.path) {
      const path = event.data.change.path.replaceAll('\\', '/');
      if (/^(?:\.zelos-review|\.zelos-preview)\//i.test(path)) continue;
      changedPaths.get(owner!)!.add(path);
      entry.changes = changedPaths.get(owner!)!.size;
    }
    if (event.type === 'workspace_preview' && event.data.status !== 'failed') entry.projectPreview = true;
    if (event.type === 'artifact') {
      const file = byId.get(event.data.id);
      if (file) entry.workingFiles.push(file);
    }
    // Registration is a working file, not delivery. Only an explicit choice
    // or finish_task's verified artifact_present belongs below the answer.
    const ids = event.type === 'artifact_present' ? event.data.fileIds || [] : [];
    for (const id of ids) {
      const file = byId.get(id);
      if (file && !entry.files.some(value => value.id === id)) entry.files.push(file);
    }
  }
  for (const entry of result.values()) { entry.files = latestArtifacts(entry.files); entry.workingFiles = latestArtifacts(entry.workingFiles); }
  return result;
}
