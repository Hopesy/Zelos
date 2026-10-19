import { toolIcon, toolLabel } from './agent-tools.ts';
import { plainActivityText } from './activity-text.ts';

export type SubtaskActivityEvent = {
  id: string; type: string; created?: string; runId?: string; callId?: string;
  name?: string; label?: string; error?: boolean; messageId?: string;
  kind?: string; block?: number; phase?: string; final?: boolean;
  args?: Record<string, unknown>;
};
export type SubtaskActivityItem = {
  key: string; icon: string; text: string; liveText: string; active: boolean; failed?: boolean;
  argsText?: string;
};
function argsText(args?: Record<string, unknown>) {
  if (!args || !Object.keys(args).length) return undefined;
  try { return JSON.stringify(args); } catch { return undefined; }
}
export function activityItem(event: SubtaskActivityEvent): SubtaskActivityItem {
  if (event.type.startsWith('tool_')) {
    const label = plainActivityText(event.label || toolLabel(event.name || '工具'));
    const ended = event.type === 'tool_end';
    return { key: `tool:${event.runId || ''}:${event.callId}`, icon: toolIcon(event.name || ''),
      text: `${event.error ? '执行失败' : ended ? '已执行' : '执行'} ${label} 工具`,
      liveText: `${event.error ? '执行失败' : ended ? '已执行' : event.type === 'tool_prepare' ? '准备执行' : '正在执行'} ${label} 工具`,
      active: !ended, failed: event.error, argsText: argsText(event.args) };
  }
  if (event.kind) return { key: event.type === 'agent_activity' ? `request:${event.runId || ''}:${event.messageId}` : `message:${event.runId || ''}:${event.messageId}:${event.block}`,
    icon: event.kind === 'thinking' ? 'Brain' : 'MessageSquare',
    text: event.kind === 'thinking' ? '思考' : '整理回复',
    liveText: event.kind === 'thinking' ? '正在思考' : event.final ? '已整理回复' : '正在整理回复', active: !event.final };
  const text = ({ preparing: '准备执行', retrying: '恢复连接', compacting: '整理上下文', verifying: '核验成果', coordinating: '等待主任务答复' } as Record<string, string>)[event.phase || ''] || '执行';
  return { key: `phase:${event.runId || ''}:${event.phase}`, icon: event.phase === 'retrying' ? 'RefreshCw' : event.phase === 'coordinating' ? 'MessageCircleQuestion' : 'LoaderCircle', text, liveText: event.phase === 'coordinating' ? text : `正在${text}`, active: true };
}

/** Stream patches and tool completions update a row instead of repeating it. */
export function mergeActivity(previous: SubtaskActivityItem[], events: SubtaskActivityEvent[]) {
  const items = previous.map(item => ({ ...item }));
  for (const event of events) {
    const item = activityItem(event);
    if (event.kind === 'thinking' && event.type !== 'agent_activity' && items.at(-1)?.key.startsWith('request:')) {
      items[items.length - 1] = item;
      continue;
    }
    const index = event.type === 'execution'
      ? items.at(-1)?.key.startsWith(`${item.key}:`) ? items.length - 1 : -1
      : items.findIndex(row => row.key === item.key);
    // A phase can recur later (e.g. a second retry); only adjacent repeats collapse.
    if (index >= 0) items[index] = { ...item, key: items[index]!.key, argsText: item.argsText || items[index]!.argsText };
    else {
      if (items.length && !items.at(-1)!.key.startsWith('tool:')) items.at(-1)!.active = false;
      items.push({ ...item, key: event.type === 'execution' ? `${item.key}:${event.id}` : item.key });
    }
  }
  return items;
}
