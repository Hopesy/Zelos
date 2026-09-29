export type MessageBlock = { index: number; type: 'text' | 'thinking' | 'toolCall'; text?: string; id?: string; name?: string; unavailable?: boolean; truncated?: boolean };
export type MessageFrame = { id: string; runId: string; startedAt: number; role: string; customType?: string; blocks: MessageBlock[]; final: boolean; stopReason?: string; incomplete?: boolean; truncated?: boolean };
export function messageFrames(events: { type: string; data: any }[]) {
  const frames = new Map<string, MessageFrame>();
  for (const event of events) if (event.type === 'message_frame' && event.data.id) frames.set(event.data.id, event.data);
  return frames;
}
export function conversationTimeline(messages: { id: string; role: string; content: string; created?: string }[], events: { type: string; data: any }[]) {
  const frames = messageFrames(events);
  const entries = messages.map((message, index) => ({ message, frame: frames.get(message.id), persisted: true, time: frames.get(message.id)?.startedAt || Date.parse(message.created || '') || index }));
  const saved = new Set(messages.map(message => message.id));
  for (const frame of frames.values()) if (!saved.has(frame.id) && (!frame.final || frame.blocks.length)) entries.push({ message: { id: frame.id, role: frame.role, content: frame.blocks.filter(block => block.type === 'text').map(block => block.text || '').join('') }, frame, persisted: false, time: frame.startedAt });
  return entries.sort((a,b) => a.time - b.time);
}
