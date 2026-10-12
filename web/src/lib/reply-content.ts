import { activeFrameBlock, frameTool, type TimelineEntry, type MessageFrame } from './message-frames.ts';
import type { AgentToolView } from './agent-types.ts';
export type ReplySegment = { key: string; tools?: AgentToolView[]; frame?: MessageFrame; text?: string; notice?: boolean; custom?: string };
export function toolNeedsAttention(tool: AgentToolView): boolean {
  // A failed attempt is history. Only an outstanding decision needs to escape
  // the collapsed process; the task's terminal error owns recovery actions.
  return !!(tool.awaitingApproval || tool.children?.some(toolNeedsAttention));
}
export function replySegments(parts: TimelineEntry[], tools: Map<string, AgentToolView>, options: { hideThinking?: boolean; attentionOnly?: boolean; excludeAttention?: boolean } = {}) {
  const result: ReplySegment[] = [];
  const addTool = (tool: AgentToolView) => {
    if (options.attentionOnly && !toolNeedsAttention(tool)) return;
    if (options.excludeAttention && toolNeedsAttention(tool)) return;
    const previous = result.at(-1);
    if (previous?.tools) previous.tools.push(tool);
    else result.push({ key: 'tools:' + tool.id, tools: [tool] });
  };
  for (const part of parts) {
    if (part.tool) { addTool(part.tool); continue; }
    if (!part.frame) { if (!options.attentionOnly) result.push({ key: part.message.id, text: part.message.content }); continue; }
    const frame = part.frame;
    if (frame.role === 'custom') { if (!options.attentionOnly) result.push({ key: frame.id, frame, custom: frame.customType || '提示' }); continue; }
    for (const block of frame.blocks) {
      if (block.type === 'toolCall') addTool(frameTool(frame, block, tools));
      // Hidden reasoning must not split successive tool calls into separate groups.
      // This is a projection only: source frames, order and transcript remain intact.
      else if (!options.attentionOnly && !(options.hideThinking && block.type === 'thinking')) result.push({ key: frame.id + ':' + block.index, frame: { ...frame, activeBlockIndex: activeFrameBlock(frame), blocks: [block] } });
    }
    if (!options.attentionOnly && ((!frame.blocks.length && !options.hideThinking) || frame.incomplete || frame.truncated || frame.recovering)) result.push({ key: frame.id + ':notice', frame: { ...frame, blocks: [] }, notice: true });
  }
  return result;
}

/** A model message ending is not an entire response ending. Keep the final
 * text separate from tool-loop commentary, without parsing prose for intent. */
export function splitReply(parts: TimelineEntry[]) {
  const last = parts.at(-1);
  if (!last || last.tool || last.message.role !== 'assistant' || last.frame?.incomplete || last.frame?.blocks.some(block => block.type === 'toolCall')) return { process: parts, answer: [] as TimelineEntry[] };
  const text = last.persisted && last.message.content.trim() && !last.frame?.presentation ? last.message.content : last.frame?.blocks.filter(block => block.type === 'text').map(block => block.text || '').join('') || last.message.content;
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
