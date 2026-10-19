import type { AgentToolView, Diagnostic } from './agent-types.ts';
import { displayFilePath } from './activity-text.ts';

export const isCommandTool = (name: string) => ['bash', 'powershell', 'workspace_exec'].includes(name);
export const hasCompactToolDetail = (name: string) => isCommandTool(name) || ['find', 'ls'].includes(name);

// The lightweight args field contains shortened strings. Prefer the complete,
// already-redacted request for copying and for the full-record view.
export function toolRequestArgs(tool: AgentToolView): Record<string, unknown> {
  if (tool.input?.text && !tool.input.truncated) {
    try {
      const value = JSON.parse(tool.input.text);
      if (value && typeof value === 'object' && !Array.isArray(value)) return value;
    } catch { /* Arguments can still be streaming. */ }
  }
  return tool.args || {};
}

// Decode the tool envelope once. The command's text may itself be JSON or a
// filename that resembles a status message; preserve that content verbatim.
export function toolOutputText(output?: Diagnostic): { text: string; truncated: boolean } {
  if (!output?.text) return { text: '', truncated: false };
  try {
    const value = JSON.parse(output.text);
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const text = Array.isArray(value.content)
        ? value.content.filter((part: any) => part.type === 'text' && typeof part.text === 'string').map((part: any) => part.text).join('\n')
        : [value.stdout, value.stderr].some(part => typeof part === 'string')
          ? [value.stdout, value.stderr].filter(part => typeof part === 'string').join('\n')
          : typeof value.output === 'string' ? value.output : output.text;
      return { text, truncated: !!(output.truncated || value.details?.truncation?.truncated || value.details?.resultLimitReached || value.details?.entryLimitReached) };
    }
  } catch { /* Streaming output and older records may be plain text. */ }
  return { text: output.text, truncated: !!output.truncated };
}

export function toolRequestHint(tool: AgentToolView): string {
  const args = toolRequestArgs(tool);
  if (isCommandTool(tool.name)) return String(args.command || '');
  const parts: string[] = [];
  const paths = tool.changes?.length ? [...new Set(tool.changes.map(change => change.path))] : [args.path || args.file_path || args.filePath].filter(Boolean);
  if (tool.name === 'find') parts.push(String(args.pattern || '*'));
  if (paths.length) parts.push(paths.map(path => displayFilePath(String(path))).join(' · '));
  else if (['ls', 'find'].includes(tool.name)) parts.push('.');
  // Full file bodies and patches remain in the full record. The row identifies
  // the operation's scope without repeating a document in the heading.
  const payload = new Set(['path', 'file_path', 'filePath', 'content', 'text', 'code', 'script', 'oldText', 'newText', 'old_text', 'new_text', 'edits', 'patch', 'diff']);
  if (tool.name === 'find') payload.add('pattern');
  for (const [key, value] of Object.entries(args)) {
    if (payload.has(key) || value === undefined || value === null || value === '') continue;
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    parts.push(['url', 'query', 'pattern'].includes(key) ? text : `${key}: ${text}`);
  }
  return parts.join(' · ');
}
