import type { AgentToolView } from './agent-types.ts';
import { toolLabel } from './agent-tools.ts';
import { isCommandTool, toolRequestArgs } from './tool-detail.ts';
import { displayFilePath } from './activity-text.ts';

export const isFileOperation = (tool: AgentToolView) => ['write', 'write_file', 'edit'].includes(tool.name) || !!tool.changes?.length;
export const fileName = (path: string) => displayFilePath(displayFilePath(path).replace(/\\/g, '/').replace(/\/$/, '').split('/').pop() || path);

type Action = { key: string; verb: string; completed: string; noun: string; targets: string[]; file?: boolean };
const strings = (value: unknown): string[] => (Array.isArray(value) ? value : [value]).filter((item): item is string => typeof item === 'string' && !!item.trim());
function actionFor(tool: AgentToolView): Action {
  const args = toolRequestArgs(tool), path = strings(args.path || args.file_path || args.filePath);
  const action = (key: string, verb: string, completed: string, noun: string, targets: string[] = [], file = false) => ({ key, verb, completed, noun, targets, file });
  if (isCommandTool(tool.name)) return action('command', '运行', '运行了', '命令');
  if (['write', 'write_file', 'edit'].includes(tool.name) || tool.changes?.length) return action('edit', '编辑', '编辑了', '文件', tool.changes?.length ? tool.changes.map(change => change.path) : path, true);
  if (['read', 'read_file'].includes(tool.name)) return action('read', '读取', '读取了', '文件', path, true);
  if (['ls', 'list_files'].includes(tool.name)) return action('list', '查看', '查看了', '目录', path, true);
  if (tool.name === 'find') return action('find', '查找', '查找了', '文件', strings(args.pattern));
  if (['grep', 'search_file'].includes(tool.name)) return action('grep', '搜索', '搜索了', '文件内容', strings(args.pattern || args.query || args.findText));
  if (['web_search', 'search_web'].includes(tool.name)) return action('search', '搜索', '搜索了', '网页', strings(args.queries || args.query));
  if (['fetch_content', 'read_webpage', 'browse_url'].includes(tool.name) || tool.name === 'cloud_browser' && args.url) return action('browse', '浏览', '浏览了', '网页', strings(args.urls || args.url));
  if (tool.name === 'get_search_content') return action('browse', '读取', '读取了', '网页资料');
  if (tool.name === 'view_image') return action('image', '查看', '查看了', '图片', path, true);
  if (tool.name === 'run_code') return action('code', '执行', '执行了', '代码');
  if (tool.name === 'codemode') return action('dispatch', '准备', '完成了', '工具调度');
  const label = tool.mcp?.tool || toolLabel(tool.name);
  return action(tool.name, tool.mcp || tool.name.startsWith('mcp__') ? `调用 ${label}` : label, tool.mcp || tool.name.startsWith('mcp__') ? `已调用 ${label}` : `已${label}`, '');
}

function targetText(action: Action) {
  const targets = [...new Set(action.targets)];
  if (!targets.length) return action.noun;
  if (targets.length > 1) return `多个${action.noun}`;
  const target = targets[0]!;
  if (action.file) return fileName(target);
  if (action.key === 'browse') {
    try { const url = new URL(target); return (url.hostname + url.pathname).replace(/\/$/, ''); } catch { return target; }
  }
  return `“${target}”`;
}

/** Summarize observed actions, preserving their outcome and deduplicating nested records. */
export function toolActivitySummary(tools: AgentToolView[], running = false, options: { includeTargets?: boolean } = {}): string {
  const seen = new Set<string>();
  const groups = new Map<string, { action: Action; phase: string; count: number }>();
  let failedWrapper = false;
  function visit(tool: AgentToolView) {
    if (seen.has(tool.id)) return;
    seen.add(tool.id);
    if (tool.name === 'codemode' && tool.children?.length) {
      failedWrapper ||= !!tool.done?.error;
      tool.children.forEach(visit);
      return;
    }
    const action = actionFor(tool);
    const phase = tool.awaitingApproval ? 'approval' : tool.done?.error ? 'failed' : tool.done ? 'done' : !running ? 'interrupted' : tool.preparing ? 'preparing' : 'running';
    const key = `${action.key}:${phase}`;
    const group = groups.get(key);
    if (group) { group.action.targets.push(...action.targets); group.count++; }
    else groups.set(key, { action, phase, count: 1 });
    tool.children?.forEach(visit);
  }
  tools.forEach(visit);
  const summaries = [...groups.values()].map(({ action, phase, count }) => {
    const targets = new Set(action.targets);
    const target = options.includeTargets === false ? (action.file && targets.size > 1 ? '多个' : '') + action.noun : targetText(action);
    const object = action.key === 'command' && count > 1 ? '多条命令' : target ? (options.includeTargets !== false && targets.size === 1 ? ' ' : '') + target : '';
    const phrase = action.verb + object;
    if (phase === 'done') return action.completed + object;
    if (phase === 'failed') return `${phrase}失败`;
    if (phase === 'approval') return `等待许可：${phrase}`;
    if (phase === 'interrupted') return `${phrase}未完成`;
    return `${phase === 'preparing' ? '准备' : '正在'}${phrase}`;
  });
  if (failedWrapper) summaries.push('工具调度失败');
  return summaries.join('，');
}
