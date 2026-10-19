export type ComposerCommand = { name: string; description: string; argumentHint?: string; kind: 'action' | 'prompt' | 'skill' | 'extension'; taskOnly?: boolean; idleOnly?: boolean };
export const composerCommands: ComposerCommand[] = [
  { name: 'plan', description: '开启或退出计划模式，先分析再执行', kind: 'action', idleOnly: true },
  { name: 'model', description: '选择本次使用的模型', argumentHint: '[模型 ID]', kind: 'action', idleOnly: true },
  { name: 'thinking', description: '调整思考程度', argumentHint: '[low / medium / high / xhigh / max]', kind: 'action', idleOnly: true },
  { name: 'compact', description: '主动压缩当前对话上下文', argumentHint: '[需要保留的内容]', kind: 'action', taskOnly: true, idleOnly: true },
  { name: 'reload', description: '刷新规范、技能与提示词', kind: 'action', taskOnly: true },
  { name: 'tree', description: '查看会话历史与分支', kind: 'action', taskOnly: true },
  { name: 'import', description: '导入会话文件并继续对话', kind: 'action' },
  { name: 'export', description: '导出网页（全部分支）或 JSONL（当前分支）', argumentHint: '[html / jsonl]', kind: 'action', taskOnly: true, idleOnly: true },
  { name: 'skills', description: '管理技能', kind: 'action' },
  { name: 'mcp', description: '管理连接器', kind: 'action' },
  { name: 'settings', description: '打开设置', kind: 'action' },
  { name: 'new', description: '开始新对话', kind: 'action' },
];
export function commandInvocation(text: string) {
  const match = /^\/([^\s/]+)(?:\s+([\s\S]*))?$/.exec(text.trim());
  return match ? { name: match[1]!, args: (match[2] || '').trim() } : null;
}
export function completionToken(text: string, caret: number) {
  const before = text.slice(0, caret);
  const slash = /^\/([^\s/]*)$/.exec(before);
  if (slash && !text.slice(caret).match(/^\S/)) return { kind: 'command' as const, query: slash[1]!, start: 0, end: caret };
  const match = /(?:^|\s)([$@])(?:"([^"\n]*)|([^\s$@"<>]*))$/.exec(before);
  if (!match) return null;
  const at = match.index + match[0].indexOf(match[1]!);
  if (text[caret] && !/[\s"]/.test(text[caret]!)) return null;
  return { kind: match[1] === '$' ? 'skill' as const : 'mcp' as const, query: match[2] ?? match[3] ?? '', start: at, end: caret + (text[caret] === '"' ? 1 : 0) };
}
export function commandMatches(commands: ComposerCommand[], query: string) {
  const needle = query.toLocaleLowerCase();
  return commands.filter(command => [command.name, command.description].some(value => value.toLocaleLowerCase().includes(needle)))
    .sort((a, b) => Number(!a.name.startsWith(needle)) - Number(!b.name.startsWith(needle)));
}
