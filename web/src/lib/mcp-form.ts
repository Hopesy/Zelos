export type McpEntry = { id: string; key: string; value: string };
export const entry = (value = '', key = ''): McpEntry => ({ id: crypto.randomUUID(), key, value });
export function entries(values: Record<string, string> = {}): McpEntry[] {
  const rows = Object.entries(values).map(([key, value]) => entry(value, key));
  return rows.length ? rows : [entry()];
}
export function entryValues(rows: McpEntry[], label: string, ignoreCase = false) {
  const seen = new Set<string>();
  const values = rows.filter(row => row.key.trim() || row.value).map(row => {
    const key = row.key.trim(), identity = ignoreCase ? key.toLowerCase() : key;
    if (!/^[A-Za-z_][A-Za-z0-9_-]{0,99}$/.test(key)) throw Error(`${label}名称需以字母或下划线开头，仅包含字母、数字、下划线或连字符。`);
    if (seen.has(identity)) throw Error(`${label}「${key}」重复，请合并为一项。`);
    seen.add(identity);
    return [key, row.value];
  });
  return Object.fromEntries(values) as Record<string, string>;
}
