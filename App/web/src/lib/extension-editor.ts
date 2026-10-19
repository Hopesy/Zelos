export type EditorPatch = { id: string; clientId: string; baseRevision: number; before: string; revision: number; text: string; start: number; end: number };
export class ExtensionEditorState {
  clientId: string;
  revision = 0;
  text = '';
  start = 0;
  end = 0;
  lastEditId?: string;
  private seen = new Set<string>();
  constructor(clientId: string) { this.clientId = clientId; }
  update(text: string, start = text.length, end = start) {
    start = Math.max(0, Math.min(start, text.length)); end = Math.min(Math.max(start, end), text.length);
    if (text === this.text && start === this.start && end === this.end) return;
    this.revision++; this.text = text; this.start = start; this.end = end; this.lastEditId = undefined;
  }
  snapshot() { return { clientId: this.clientId, revision: this.revision, text: this.text, start: this.start, end: this.end, lastEditId: this.lastEditId }; }
  apply(edit: EditorPatch): 'applied' | 'conflict' | 'ignored' {
    if (edit.clientId !== this.clientId || this.seen.has(edit.id)) return 'ignored';
    this.seen.add(edit.id);
    if (this.seen.size > 256) this.seen.delete(this.seen.values().next().value!);
    if (edit.baseRevision !== this.revision || edit.before !== this.text) return 'conflict';
    if (!Number.isSafeInteger(edit.revision) || edit.revision !== edit.baseRevision + 1 || edit.text.length > 256000 || !Number.isInteger(edit.start) || !Number.isInteger(edit.end) || edit.start < 0 || edit.end < edit.start || edit.end > edit.text.length) return 'ignored';
    this.revision = edit.revision; this.text = edit.text; this.start = edit.start; this.end = edit.end; this.lastEditId = edit.id;
    return 'applied';
  }
}
