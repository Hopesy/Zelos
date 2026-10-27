import type { AgentToolView, Diagnostic } from './agent-types.ts';
import { isInternalTool, toolKey, toolLabel } from './agent-tools.ts';
import { contextCompactions, type ContextCompaction } from './context-compactions.ts';
export type MessageBlock = { index: number; type: 'text' | 'thinking' | 'toolCall' | 'image'; text?: string; id?: string; name?: string; input?: Diagnostic; unavailable?: boolean; truncated?: boolean; fileId?:string; mimeType?:string; pending?:boolean; error?:string };
export type MessageFrame = { id: string; runId: string; startedAt: number; role: string; customType?: string; blocks: MessageBlock[]; final: boolean; responsePhase?: 'commentary' | 'final'; stopReason?: string; incomplete?: boolean; truncated?: boolean; version?: number; recovering?: boolean; activeBlockIndex?: number | null; retryStatus?: string;
 entryId?:string;contextStatus?:string;presentation?:{version:number;blocks:MessageBlock[];card?:{title:string;text?:string;expanded?:string}};card?:{title:string;text?:string;expanded?:string} };
// Presentation fragments must keep the original streaming position even when
// they contain only a reasoning block from an earlier part of the message.
export function activeFrameBlock(frame: MessageFrame): number | null {
  return frame.final ? null : frame.activeBlockIndex !== undefined ? frame.activeBlockIndex : frame.blocks.at(-1)?.index ?? null;
}
// Event arrays are immutable records appended by SSE; a reload uses a new array.
const frameCache = new WeakMap<object, { length: number; last: unknown; frames: Map<string, MessageFrame>; projections:Map<string,{entryId:string;contextStatus:string}>;presentations:Map<string,any> }>();
export function messageFrames(events: { type: string; data: any }[]) {
  let cache = frameCache.get(events);
  if (!cache || cache.length > events.length || cache.length && events[cache.length - 1] !== cache.last) cache = { length: 0, last: undefined, frames: new Map(),projections:new Map(),presentations:new Map() };
  for (let index = cache.length; index < events.length; index++) {
    const event = events[index]!, data = event.data;
    if(event.type==='context_projection')for(const item of data.entries||[]){const projection={entryId:item.entryId,contextStatus:item.status};cache.projections.set(item.messageId,projection);const frame=cache.frames.get(item.messageId);if(frame)cache.frames.set(frame.id,{...frame,...projection});}
    if (!data?.id) continue;
    if (event.type === 'agent_recovery') for (const id of data.messageIds || []) {
      const frame = cache.frames.get(id);
      if (frame && frame.runId === data.runId && ['error','length'].includes(frame.stopReason||'')) cache.frames.set(id, { ...frame, retryStatus: data.status });
    }
    if (event.type === 'message_frame') cache.frames.set(data.id, {...data,...cache.projections.get(data.id)});
    if(event.type==='message_presentation'){
      cache.presentations.set(data.id,data);
      const frame=cache.frames.get(data.id);if(frame&&frame.runId===data.runId&&frame.version===data.version)cache.frames.set(data.id,{...frame,presentation:data});
    }
    if (event.type === 'message_patch') {
      const previous = cache.frames.get(data.id);
      if (!previous || (previous.version || 0) >= data.version) continue;
      if (previous.version !== data.baseVersion) { cache.frames.set(data.id, { ...previous, recovering: true }); continue; }
      const blocks = new Map(previous.blocks.filter(block => !data.removed?.includes(block.index)).map(block => [block.index, block]));
      for (const update of data.blocks || []) {
        const { append, ...block } = update;
        blocks.set(block.index, typeof append === 'string' ? { ...block, text: (blocks.get(block.index)?.text || '') + append } : block);
      }
      const { baseVersion: _, removed: __, ...metadata } = data;
      cache.frames.set(data.id, { ...previous, ...metadata, recovering: false, blocks: [...blocks.values()].sort((a,b) => a.index-b.index) });
    }
  }
  cache.length = events.length; cache.last = events.at(-1); frameCache.set(events, cache);
  return new Map([...cache.frames].map(([id,frame])=>{const presentation=cache.presentations.get(id)||frame.presentation;return [id,presentation?.runId===frame.runId&&presentation.version===frame.version?{...frame,presentation,card:presentation.card,
    blocks:frame.blocks.map(block=>presentation.blocks.find((item:MessageBlock)=>item.index===block.index)||block)}:frame];}));
}
type Message = { id: string; role: string; content: string; created?: string };
export type TimelineEntry = { message: Message; frame?: MessageFrame; tool?: AgentToolView; compaction?: ContextCompaction; persisted: boolean; time: number };
export type ConversationTurn = { id: string; message: Message; frame?: MessageFrame; runId?: string; runIds: string[]; parts: TimelineEntry[]; persisted: boolean };
export function frameTool(frame: MessageFrame, block: MessageBlock, tools: Map<string, AgentToolView>) {
  const id = toolKey(frame.runId, block.id || `message-${frame.id}-${block.index}`);
  const tool = tools.get(id);
  return tool ? { ...tool, input: tool.input || block.input } : { id, runId: frame.runId, name: block.name || 'tool', label: toolLabel(block.name || '工具'), preparing: true, input: block.input };
}
export function conversationTimeline(messages: Message[], events: { id?: string; type: string; data: any; created?: string }[], tools = new Map<string, AgentToolView>()) {
  const frames = messageFrames(events);
  const compactions = contextCompactions(events);
  // Navigated branches may also carry a native summary frame. The structured
  // record owns its presentation when both refer to the same committed entry.
  for (const [id, frame] of frames) if (frame.role === 'custom' && frame.customType === '上下文压缩' && frame.entryId
    && compactions.some(record => record.status === 'completed' && (record.entryId === frame.entryId || !record.entryId && record.runId === frame.runId && record.summary && record.summary === frame.blocks.filter(block => block.type === 'text').map(block => block.text || '').join('\n\n')))) frames.delete(id);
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
  for (const tool of tools.values()) if (!linked.has(tool.id) && !(tool.parentToolCallId && tools.has(toolKey(tool.runId, tool.parentToolCallId)))) entries.push({ message: { id: `tool-${tool.id}`, role: 'tool', content: '' }, tool, persisted: false, time: tool.startedAt || entries.at(-1)?.time || 0 });
  for (const compaction of compactions) entries.push({ message: { id: `compaction-${compaction.id}`, role: 'assistant', content: '' }, compaction, persisted: false, time: compaction.startedAt });
  return entries.sort((a,b) => a.time - b.time);
}

/** A reply continues until the next user message, even when
 * permission approval or recovery starts a new execution run. Keep each frame and call identity
 * inside it so streaming updates do not remount expanded tool details. */
export function conversationTurns(messages: Message[], events: { type: string; data: any }[], tools = new Map<string, AgentToolView>()) {
  const turns: ConversationTurn[] = [];
  for (const entry of conversationTimeline(messages, events, tools)) {
    const assistant = entry.message.role === 'assistant' || entry.message.role === 'custom' || !!entry.tool;
    const runId = entry.frame?.runId || entry.tool?.runId || entry.compaction?.runId;
    const previous = turns.at(-1);
    const continues = assistant && previous?.message.role === 'assistant';
    if (continues) {
      previous.parts.push(entry);
      previous.runId = runId || previous.runId;
      if (runId && !previous.runIds.includes(runId)) previous.runIds.push(runId);
      if (entry.frame) previous.frame = entry.frame;
      if (entry.persisted) {
        previous.message = { ...entry.message, role: 'assistant' };
        previous.persisted = true;
      }
    } else {
      turns.push({
        id: entry.message.id, message: { ...entry.message, role: assistant ? 'assistant' : entry.message.role },
        frame: entry.frame, runId, runIds: runId ? [runId] : [], parts: [entry], persisted: entry.persisted,
      });
    }
  }
  for (const turn of turns) {
    turn.parts = turn.parts.flatMap(entry => {
      if (entry.tool) return isInternalTool(entry.tool.name) ? [] : [entry];
      if (!entry.frame) return [entry];
      const frame = entry.frame;
      const blocks = frame.blocks.filter(block => block.type !== 'toolCall' || !isInternalTool(frameTool(frame, block, tools).name));
      if (!blocks.length && !frame.incomplete && !frame.truncated && (frame.final || frame.blocks.length)) return [];
      return [{ ...entry, frame: { ...frame, activeBlockIndex: activeFrameBlock(frame), blocks } }];
    });
    if (turn.message.role === 'assistant') {
      turn.message.content = turn.parts.filter(entry => !entry.frame?.retryStatus&&!['omitted','replaced'].includes(entry.frame?.contextStatus||'')).map(entry => entry.persisted && entry.message.content.trim() ? entry.message.content : entry.frame
        ? entry.frame.blocks.filter(block => block.type === 'text').map(block => block.text || '').join('')
        : entry.message.content).filter(text => text.trim()).join('\n\n');
    }
  }
  return turns.filter(turn => turn.parts.length);
}
