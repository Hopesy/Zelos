import type { AgentToolView } from './agent-types.ts';
import { toolRequestArgs } from './tool-detail.ts';

export type ChangeLine = { kind: string; text: string; oldLine?: number; newLine?: number };
export type ToolChange = { path: string; kind: string; beforeBytes?: number; afterBytes?: number; binary?: boolean; truncated?: boolean; lines: ChangeLine[]; added: number; removed: number };
const stats = (lines: ChangeLine[]) => ({ added: lines.filter(line => line.kind === 'add').length, removed: lines.filter(line => line.kind === 'remove').length });

export function toolChanges(tool: AgentToolView): ToolChange[] {
  if (tool.changes?.length) return tool.changes.map(change => {
    let oldLine = change.oldStart ?? 1, newLine = change.newStart ?? 1;
    const lines = change.lines.map(line => ({ ...line, oldLine: line.kind === 'add' ? undefined : oldLine++, newLine: line.kind === 'remove' ? undefined : newLine++ }));
    return { ...change, lines, ...stats(lines) };
  });
  const output = tool.done?.output || tool.progress;
  if (tool.name !== 'edit' || !output?.text) return [];
  try {
    const diff = JSON.parse(output.text).details?.diff;
    if (typeof diff !== 'string' || !diff) return [];
    const source = diff.replace(/\r\n/g, '\n').split('\n');
    if (source.at(-1) === '') source.pop();
    let delta = 0;
    const lines: ChangeLine[] = source.slice(0, 500).map(raw => {
      const match = /^([ +\-])\s*(\d+) (.*)$/.exec(raw);
      const kind = raw.startsWith('+') ? 'add' : raw.startsWith('-') ? 'remove' : 'context';
      if (!match) return { kind: /^\s*\.\.\.$/.test(raw) ? 'gap' : kind, text: raw };
      const number = Number(match[2]);
      const line = { kind, text: match[3]!, oldLine: kind === 'add' ? undefined : number, newLine: kind === 'remove' ? undefined : kind === 'add' ? number : number + delta };
      if (kind === 'add') delta++;
      if (kind === 'remove') delta--;
      return line;
    });
    const args = toolRequestArgs(tool);
    return [{ path: String(args.path || args.file_path || '文件变更'), kind: 'modified', lines, ...stats(lines), truncated: source.length > 500 || output.truncated }];
  } catch { return []; }
}
