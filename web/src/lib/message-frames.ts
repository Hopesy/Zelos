import type { AgentToolView, Diagnostic } from './agent-types.ts';
import { toolKey, toolLabel } from './agent-tools.ts';
export type MessageBlock = { index: number; type: 'text' | 'thinking' | 'toolCall'; text?: string; id?: string; name?: string; input?: Diagnostic; unavailable?: boolean; truncated?: boolean };
export type MessageFrame = { id: string; runId: string; startedAt: number; role: string; customType?: string; blocks: MessageBlock[]; final: boolean; stopReason?: string; incomplete?: boolean; truncated?: boolean };
export function messageFrames(events: { type: string; data: any }[]) {
  const frames = new Map<string, MessageFrame>();
  for (const event of events) if (event.type === 'message_frame' && event.data.id) frames.set(event.data.id, event.data);
  return frames;
}
type Message = { id: string; role: string; content: string; created?: string };
type TimelineEntry = { message: Message; frame?: MessageFrame; tool?: AgentToolView; persisted: boolean; time: number };
export function frameTool(frame: MessageFrame, block: MessageBlock, tools: Map<string, AgentToolView>) {
  const id = toolKey(frame.runId, block.id || `message-${frame.id}-${block.index}`);
  const tool = tools.get(id);
  return tool ? { ...tool, input: tool.input || block.input } : { id, runId: frame.runId, name: block.name || 'tool', label: toolLabel(block.name || '工具'), preparing: true, input: block.input };
}
export function conversationTimeline(messages: Message[], events: { type: string; data: any }[], tools = new Map<string, AgentToolView>()) {
  const frames = messageFrames(events);
  const linked = new Set<string>();
  for (const [id, source] of frames) {
    const blocks = [...source.blocks];
    for (const block of blocks) if (block.type === 'toolCall' && block.id) linked.add(toolKey(source.runId, block.id));
    // Preparation can arrive before the throttled frame update. Keep the call
    // in its owning message, including calls beyond the frame display limit.
    for (const tool of tools.values()) if (tool.runId === source.runId && tool.messageId === id && !linked.has(tool.id)) {
      linked.add(tool.id);
      blocks.push({ index: Math.max(-1, ...blocks.map(block => block.index)) + 1, type: 'toolCall', id: tool.id.slice((tool.runId || '').length + 1), name: tool.name });
    }
    frames.set(id, { ...source, blocks });
  }
  const entries: TimelineEntry[] = messages.map((message, index) => ({ message, frame: frames.get(message.id), persisted: true, time: frames.get(message.id)?.startedAt || Date.parse(message.created || '') || index }));
  const saved = new Set(messages.map(message => message.id));
  for (const frame of frames.values()) if (!saved.has(frame.id) && (!frame.final || frame.blocks.length)) entries.push({ message: { id: frame.id, role: frame.role, content: frame.blocks.filter(block => block.type === 'text').map(block => block.text || '').join('') }, frame, persisted: false, time: frame.startedAt });
  // Older sessions may have tool events without message frames. Retain their
  // details in the chronological stream instead of dropping or grouping them.
  for (const tool of tools.values()) if (!linked.has(tool.id)) entries.push({ message: { id: `tool-${tool.id}`, role: 'tool', content: '' }, tool, persisted: false, time: tool.startedAt || entries.at(-1)?.time || 0 });
  return entries.sort((a,b) => a.time - b.time);
}
