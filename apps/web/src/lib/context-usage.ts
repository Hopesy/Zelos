export type ContextCategory = 'system' | 'tools' | 'conversation' | 'mcp' | 'skills';
export type ContextUsage = {
  tokens: number | null; estimatedTokens?: number; contextWindow: number; percent: number | null; estimated?: boolean;
  breakdown?: { version: 1; estimated: boolean; categories: Record<ContextCategory, number> };
};
export const contextCategories = [
  { key: 'system', name: '系统提示词', color: 'var(--wb-secondary)', description: '系统指令、项目规范和记忆等背景内容' },
  { key: 'tools', name: '工具调用', color: 'var(--z-caution)', description: '内置工具定义、调用参数和返回结果' },
  { key: 'conversation', name: '对话消息', color: 'var(--wb-primary)', description: '当前携带的消息、思考内容、图片和对话摘要' },
  { key: 'mcp', name: 'MCP', color: '#7d8594', description: 'MCP 工具定义、调用参数和返回结果' },
  { key: 'skills', name: '技能', color: 'color-mix(in srgb, var(--wb-tertiary) 72%, var(--wb-canvas))', description: '技能目录和已读取的 SKILL.md 内容；内嵌指令计入系统提示词' },
] as const;
export function usageRows(context?: ContextUsage | null) {
  const data = context?.breakdown;
  const total = context?.tokens;
  if (data?.version !== 1 || total == null || total < 0 || !Number.isFinite(total) || !context || !Number.isFinite(context.contextWindow) || !(context.contextWindow > 0)) return [];
  const values = contextCategories.map(item => data.categories?.[item.key]);
  if (values.some(value => !Number.isFinite(value) || value! < 0)) return [];
  const sum = values.reduce((a, b) => a + b, 0);
  if (Math.abs(sum - total) > 1) return []; // Refuse stale/mismatched snapshots.
  const units = Math.round(total / context.contextWindow * 1000);
  const rows = contextCategories.map((item, index) => {
    const exact = sum ? values[index]! / sum * units : 0;
    return { ...item, tokens: values[index]!, units: Math.floor(exact), remainder: exact % 1, width: sum ? values[index]! / sum * 100 : 0 };
  });
  const missing = units - rows.reduce((sum, row) => sum + row.units, 0);
  [...rows].sort((a, b) => b.remainder - a.remainder).slice(0, missing).forEach(row => row.units++);
  return rows.map(row => ({ ...row, percent: (row.units / 10).toFixed(1) }));
}
export const compactTokens = (count?: number | null) => count == null ? '—' : count >= 1_000_000 ? `${Number((count / 1_000_000).toFixed(2))}M` : count >= 1000 ? `${(count / 1000).toFixed(1)}K` : String(count);
