import type { ConversationTurn } from './message-frames.ts';
import type { StoredFile } from '../stores/zelos.ts';
import { latestArtifacts } from './artifact-state.ts';
export function responseArtifacts(turns: ConversationTurn[], events: { id?: string; type: string; data: any }[], files: StoredFile[]) {
  const result = new Map<string, { files: StoredFile[]; changes: number; projectPreview: boolean }>();
  const owners = new Map<string, string>();
  for (const turn of turns) { result.set(turn.id, { files: [], changes: 0, projectPreview: false }); for (const run of turn.runIds) owners.set(run, turn.id); }
  const last = [...turns].reverse().find(turn => turn.message.role === 'assistant');
  let runId = '';
  const assigned = new Set<string>();
  const seen = new Set<string>(), byId = new Map(files.map(file => [file.id, file]));
  for (const event of events) {
    if (event.id && seen.has(event.id)) continue;
    if (event.id) seen.add(event.id);
    if (event.type === 'execution') runId = event.data.runId || runId;
    const owner = owners.get(event.data.runId || runId) || (event.type === 'workspace_preview' ? last?.id : undefined), entry = owner && result.get(owner);
    if (!entry) continue;
    if (event.type === 'file_change') entry.changes++;
    if (event.type === 'workspace_preview') entry.projectPreview = true;
    const ids = event.type === 'artifact_present' ? event.data.fileIds || [] : event.type === 'artifact' ? [event.data.id] : [];
    for (const id of ids) {
      const file = byId.get(id);
      if (file && !entry.files.some(value => value.id === id)) { entry.files.push(file); assigned.add(id); }
    }
  }
  if (last) result.get(last.id)!.files.push(...files.filter(file => file.kind === 'artifact' && !assigned.has(file.id)));
  for (const entry of result.values()) entry.files = latestArtifacts(entry.files);
  return result;
}
