import { storage } from './storage.js';
import { SessionManager, parseSessionEntries, type SessionEntry } from '@earendil-works/pi-coding-agent';
import { resolve, relative } from 'node:path';
import { readNativeContext } from './agent-context-native.js';
import { defaultContextWindow } from './agent-policy.js';
import { workspacePath } from './workspace.js';
import { diagnostic } from './agent-observation.js';

/** Tree inspection uses a stable in-memory snapshot. It cannot migrate the
 * source file, discover resources, start tools or change the live SDK leaf. */
export async function conversationSnapshot(dataDir: string, task: { id: string; owner_id: string; session_path?: string }) {
  if (!task.session_path) return null;
  const directory = storage.session(dataDir, task);
  const path = await workspacePath(directory, relative(directory, resolve(task.session_path)).replaceAll('\\', '/'));
  if (path !== resolve(task.session_path)) throw Error('原生会话路径无效');
  const snapshot = await readNativeContext(path, defaultContextWindow);
  const manager = SessionManager.inMemory(directory, undefined, snapshot.entries);
  return { ...snapshot, manager, directory, path };
}

export function treeEntryContent(entry: SessionEntry, secrets: string[], limit = 64000) {
  const clean = (value: unknown) => diagnostic(value, secrets, limit);
  const parts = (content: unknown): string => {
    if (typeof content === 'string') return content;
    if (!Array.isArray(content)) return '';
    return content.map(part => {
      if (part.type === 'text') return String(part.text || '');
      if (part.type === 'thinking') return part.redacted ? '[思考内容不可用]' : String(part.thinking || '');
      if (part.type === 'image') return `[图片 · ${String(part.mimeType || '')}]`;
      if (part.type === 'toolCall') return `工具调用 · ${String(part.name || '')}\n${clean(part.arguments).text}`;
      return `[${String(part.type || '内容')}]`;
    }).join('\n\n');
  };
  switch (entry.type) {
    case 'message': {
      const message = entry.message;
      if (message.role === 'bashExecution') return clean(`${message.command}\n\n${message.output}`);
      if (message.role === 'branchSummary' || message.role === 'compactionSummary') return clean(message.summary);
      if (message.role === 'custom' && !message.display) return clean('扩展内部消息，内容不在界面中展示。');
      return clean(parts(message.content));
    }
    case 'compaction': case 'branch_summary': return clean(entry.summary);
    case 'model_change': return clean(entry.modelId);
    case 'thinking_level_change': return clean(entry.thinkingLevel);
    case 'label': return clean(entry.label ? `标记：${entry.label}` : '已移除标签');
    case 'session_info': return clean(entry.name || '会话信息');
    case 'custom_message': return clean(entry.display ? parts(entry.content) : '扩展内部消息，内容不在界面中展示。');
    case 'custom': return clean(`扩展状态 · ${entry.customType}`);
    case 'context_edit': return clean(entry.replacement === null ? '已从模型上下文中省略一条记录，原记录仍保留。' : '已更新一条记录在模型上下文中的内容，原记录仍保留。');
    case 'usage': return clean(`${entry.kind} · ${entry.model}`);
    default: return clean('会话记录');
  }
}

export function conversationTree(manager: SessionManager, secrets: string[]) {
  const active = new Set(manager.getBranch().map(entry => entry.id)), leafId = manager.getLeafId();
  const titles: Record<string, string> = { system: '系统提示词', user: '你', assistant: 'Zelos', toolResult: '工具结果', bashExecution: '命令记录', custom: '扩展记录',
    branchSummary: '分支摘要', compactionSummary: '上下文压缩', compaction: '上下文压缩', branch_summary: '分支摘要', model_change: '模型切换', thinking_level_change: '思考程度', label: '标签更新', session_info: '会话信息', custom_message: '扩展消息', context_edit: '上下文更新', usage: '用量记录' };
  const roots = manager.getTree(), stack = [...roots].reverse().map(node => ({ node, depth: 0 })), seen = new Set<string>();
  const nodes = [];
  while (stack.length) {
    const { node, depth } = stack.pop()!, entry = node.entry;
    if (seen.has(entry.id)) throw Error('会话树包含重复或循环节点，请先检查记录');
    if (entry.parentId && !manager.getEntry(entry.parentId)) throw Error('会话树缺少祖先节点，请先检查记录');
    seen.add(entry.id);
    const role = entry.type === 'message' ? entry.message.role : undefined;
    const content = treeEntryContent(entry, secrets, 600);
    const title = entry.type === 'message' && entry.message.role === 'toolResult'
      ? `工具结果 · ${diagnostic(entry.message.toolName, secrets, 200).text}` : titles[role || entry.type] || '会话记录';
    nodes.push({ id: entry.id, parentId: entry.parentId, type: entry.type, role, title,
      content: content.text, truncated: content.truncated, timestamp: entry.timestamp,
      label: node.label ? diagnostic(node.label, secrets, 240).text : undefined, depth, children: node.children.length,
      active: active.has(entry.id), current: leafId === entry.id,
      error: entry.type === 'message' && (entry.message.role === 'toolResult' ? entry.message.isError : entry.message.role === 'assistant' && ['error', 'aborted', 'length'].includes(entry.message.stopReason)),
    });
    for (const child of [...node.children].reverse()) stack.push({ node: child, depth: depth + Number(node.children.length > 1) });
  }
  if (seen.size !== manager.getEntries().length) throw Error('会话树包含无法连接的节点，请先检查记录');
  return nodes;
}
