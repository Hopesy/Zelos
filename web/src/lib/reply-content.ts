import { activeFrameBlock, frameTool, type TimelineEntry, type MessageFrame } from './message-frames.ts';
import type { AgentToolView } from './agent-types.ts';
export type ReplySegment = { key: string; tools?: AgentToolView[]; frame?: MessageFrame; text?: string; notice?: boolean; custom?: string };
export function replySegments(parts: TimelineEntry[], tools: Map<string, AgentToolView>) {
  const result: ReplySegment[] = [];
  const addTool = (tool: AgentToolView) => {
    const previous = result.at(-1);
    if (previous?.tools) previous.tools.push(tool);
    else result.push({ key: 'tools:' + tool.id, tools: [tool] });
  };
  for (const part of parts) {
    if (part.tool) { addTool(part.tool); continue; }
    if (!part.frame) { result.push({ key: part.message.id, text: part.message.content }); continue; }
    const frame = part.frame;
    if (frame.role === 'custom') { result.push({ key: frame.id, text: frame.blocks.filter(block => block.type === 'text').map(block => block.text || '').join(''), custom: frame.customType || '提示' }); continue; }
    for (const block of frame.blocks) {
      if (block.type === 'toolCall') addTool(frameTool(frame, block, tools));
      else result.push({ key: frame.id + ':' + block.index, frame: { ...frame, activeBlockIndex: activeFrameBlock(frame), blocks: [block] } });
    }
    if (!frame.blocks.length || frame.incomplete || frame.truncated || frame.recovering) result.push({ key: frame.id + ':notice', frame: { ...frame, blocks: [] }, notice: true });
  }
  return result;
}

/** A model message ending is not an entire response ending. Keep the final
 * text separate from tool-loop commentary, without parsing prose for intent. */
export function splitReply(parts: TimelineEntry[]) {
  const last = parts.at(-1);
  if (!last || last.tool || last.message.role !== 'assistant' || last.frame?.incomplete || last.frame?.blocks.some(block => block.type === 'toolCall')) return { process: parts, answer: [] as TimelineEntry[] };
  const text = last.persisted && last.message.content.trim() ? last.message.content : last.frame?.blocks.filter(block => block.type === 'text').map(block => block.text || '').join('') || last.message.content;
  if (!text.trim()) return { process: parts, answer: [] as TimelineEntry[] };
  const process = parts.slice(0, -1);
  if (last.frame) {
    const frame = { ...last.frame, activeBlockIndex: activeFrameBlock(last.frame) };
    const blocks = last.frame.blocks.filter(block => block.type !== 'text');
    if (blocks.length) process.push({ ...last, frame: { ...frame, blocks, incomplete: false, truncated: false } });
    return { process, answer: [{ ...last, frame: { ...frame, blocks: [{ index: last.frame.blocks.find(block => block.type === 'text')?.index || 0, type: 'text' as const, text }] } }] };
  }
  return { process, answer: [last] };
}
