import { activeFrameBlock, frameTool, type TimelineEntry, type MessageFrame } from './message-frames.ts';
import type { AgentToolView } from './agent-types.ts';
export { isFileOperation, toolActivitySummary } from './tool-activity.ts';
export type ReplySegment = { key: string; tools?: AgentToolView[]; frame?: MessageFrame; compaction?: TimelineEntry['compaction']; text?: string; notice?: boolean; custom?: string };
export type ActivitySegment = ReplySegment & { activity?: boolean };

/** Concise mode omits reasoning before grouping tools. Detailed mode retains
 * independent reasoning blocks in their original positions. */
export function activitySegments(parts: TimelineEntry[], tools: Map<string, AgentToolView>, options: { hideThinking?: boolean; attentionOnly?: boolean; excludeAttention?: boolean } = {}) {
  const result: ActivitySegment[] = [];
  for (const segment of replySegments(parts, tools, options)) {
    if (segment.tools) result.push({ ...segment, key: 'activity:' + segment.key, activity: true });
    else if (segment.compaction || segment.text?.trim() || segment.frame?.blocks.some(block => block.type !== 'text' || block.text?.trim()) || segment.notice || segment.custom) result.push(segment);
  }
  return result;
}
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
    if (part.compaction) { if (!options.attentionOnly) result.push({ key: part.message.id, compaction: part.compaction }); continue; }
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
export function splitReply(parts: TimelineEntry[], settled = true): { process: TimelineEntry[]; answer: TimelineEntry[] } {
  // Pi may compact after its final text. Keep that answer visible and place
  // the maintenance record after it, including a stopped/failed maintenance.
  if (parts.at(-1)?.compaction) {
    let end = parts.length - 1;
    while (end >= 0 && parts[end]?.compaction) end--;
    if (end >= 0) {
      const split = splitReply(parts.slice(0, end + 1), settled);
      if (split.answer.length) return { process: split.process, answer: [...split.answer, ...parts.slice(end + 1)] };
    }
  }
  const last = parts.at(-1);
  // Message completion is never sufficient to classify a streaming answer.
  // New servers mark the post-verification message; old sessions wait until
  // the execution has actually settled.
  if (!settled && last?.frame?.responsePhase !== 'final') return { process: parts, answer: [] as TimelineEntry[] };
  if (!last || last.tool || last.compaction || last.message.role !== 'assistant' || last.frame?.incomplete && !settled || last.frame?.blocks.some(block => block.type === 'toolCall')) return { process: parts, answer: [] as TimelineEntry[] };
  const text = last.persisted && last.message.content.trim() && !last.frame?.presentation ? last.message.content : last.frame?.blocks.filter(block => block.type === 'text').map(block => block.text || '').join('') || last.message.content;
  if (!text.trim() && !last.frame?.blocks.some(block => block.type === 'image')) return { process: parts, answer: [] as TimelineEntry[] };
  const process = parts.slice(0, -1);
  if (last.frame) {
    const frame = { ...last.frame, activeBlockIndex: activeFrameBlock(last.frame) };
    const blocks = last.frame.blocks.filter(block => block.type === 'thinking');
    if (blocks.length) process.push({ ...last, frame: { ...frame, blocks, incomplete: false, truncated: false } });
    let answerBlocks = last.frame.blocks.filter(block => block.type !== 'thinking');
    // Saved answers may outlive an empty or truncated streaming snapshot. Use
    // their complete text without discarding images or overriding a deliberate
    // presentation projection, and leave the source transcript untouched.
    if (last.persisted && last.message.content.trim() && !last.frame.presentation && answerBlocks.filter(block => block.type === 'text').map(block => block.text || '').join('') !== text) {
      const firstText = answerBlocks.find(block => block.type === 'text');
      const savedText = { index: firstText?.index ?? Math.max(-1, ...last.frame.blocks.map(block => block.index)) + 1, type: 'text' as const, text };
      answerBlocks = firstText ? answerBlocks.flatMap(block => block.type !== 'text' ? [block] : block === firstText ? [savedText] : []) : [savedText, ...answerBlocks];
    }
    return { process, answer: [{ ...last, frame: { ...frame, blocks: answerBlocks } }] };
  }
  return { process, answer: [last] };
}
