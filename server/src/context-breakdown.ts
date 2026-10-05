export const contextCategories = ['system', 'tools', 'conversation', 'mcp', 'skills'] as const;
export type ContextCategory = typeof contextCategories[number];
export type ContextBreakdown = { version: 1; estimated: true; categories: Record<ContextCategory, number> };

// Match Pi's character/image heuristic. Only counts leave the server; prompts,
// schemas, file paths and tool arguments are never included in the response.
const textSize = (value: unknown): number => typeof value === 'string' ? value.length : 0;
function contentSize(content: any): number {
  if (typeof content === 'string') return content.length;
  return Array.isArray(content) ? content.reduce((sum, block) => sum + (block.type === 'image' ? 4800 : textSize(block.text ?? block.thinking)), 0) : 0;
}
function toolCategory(name: string, args?: any): ContextCategory {
  if (name.startsWith('mcp_')) return 'mcp';
  const path = args?.path ?? args?.file_path ?? '';
  if (['read', 'read_file'].includes(name) && typeof path === 'string' && /(?:^|[/\\])SKILL\.md$/i.test(path)) return 'skills';
  return 'tools';
}
export function contextBreakdown(messages: readonly any[], system: any, total: number): ContextBreakdown | undefined {
  // Older transcripts don't contain a complete prompt/tool loadout. Do not
  // present a misleading breakdown made solely from their conversation text.
  if (!system || !Number.isFinite(total) || total < 0) return undefined;
  const weights: Record<ContextCategory, number> = { system: contentSize(system.content), tools: 0, conversation: 0, mcp: 0, skills: 0 };
  for (const [name, content] of Object.entries(system.sections || {})) {
    const category = name === 'skills' ? 'skills' : name === 'tools' ? 'tools' : 'system';
    weights[category] += textSize(content);
  }
  for (const tool of system.toolsAdded || []) weights[toolCategory(tool.name || '')] += JSON.stringify(tool).length;
  const calls = new Map<string, ContextCategory>();
  for (const message of messages) {
    if (message.role === 'system') continue; // Count the replayed current loadout once.
    if (message.role === 'assistant') {
      for (const block of message.content || []) {
        if (block.type === 'toolCall') {
          const category = toolCategory(block.name || '', block.arguments);
          calls.set(block.id, category);
          weights[category] += textSize(block.name) + JSON.stringify(block.arguments || {}).length;
        } else weights.conversation += contentSize([block]);
      }
    } else if (message.role === 'toolResult') {
      weights[calls.get(message.toolCallId) || toolCategory(message.toolName || '')] += contentSize(message.content);
    } else if (message.role === 'bashExecution') {
      weights.tools += textSize(message.command) + textSize(message.output);
    } else weights.conversation += contentSize(message.content) + textSize(message.summary);
  }
  const sum = Object.values(weights).reduce((a, b) => a + b, 0);
  if (!sum && total) return undefined;
  // Reconcile estimated shares with the current context total, never cumulative
  // billed usage. Largest remainders keep displayed token counts additive.
  const target = Math.round(total);
  const parts = contextCategories.map(key => ({ key, exact: sum ? weights[key] / sum * target : 0 }));
  const categories = Object.fromEntries(parts.map(({ key, exact }) => [key, Math.floor(exact)])) as Record<ContextCategory, number>;
  const remainder = target - Object.values(categories).reduce((a, b) => a + b, 0);
  parts.sort((a, b) => (b.exact % 1) - (a.exact % 1)).slice(0, remainder).forEach(({ key }) => categories[key]++);
  return { version: 1, estimated: true, categories };
}
