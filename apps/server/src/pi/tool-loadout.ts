import { getCurrentTools } from '@earendil-works/pi-ai';
import type { SessionEntry } from '@earendil-works/pi-coding-agent';

/** noTools=builtin keeps execution in the host, and opts out of Pi's startup
 * loadout restoration. Use its public delta replay over the complete branch,
 * including pre-compaction declarations, once the host tools are registered. */
export function restoreToolNamesFromBranch(branch: readonly SessionEntry[], current: string[], eligible: ReadonlySet<string>): string[] {
  const messages = branch.flatMap(entry => entry.type === 'message' && entry.message.role === 'system' ? [entry.message] : []);
  if (!messages.length) return current;
  const mentioned = new Set(messages.flatMap(message => [...(message.toolsAdded ?? []), ...(message.toolsRemoved ?? [])]).map(tool => tool.name));
  const recorded = getCurrentTools(messages).map(tool => tool.name).filter(name => eligible.has(name));
  // Newly installed tools retain registration defaults; explicit removals on
  // this branch remain inactive. The current registry enforces exposure/policy.
  return [...new Set([...current.filter(name => !eligible.has(name) || !mentioned.has(name)), ...recorded])];
}
