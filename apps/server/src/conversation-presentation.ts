import type { SessionManager } from '@earendil-works/pi-coding-agent';
import { diagnostic } from './agent-observation.js';

type Event = { id: string; type: string; data: any; created?: string };
type Message = { id: string; role: string; content: string; created?: string };
const toolKey = (run: string, id: string) => `${run}:${id}`;
export function contextContributions(manager:SessionManager){
  const branch=manager.getBranch(),edits=new Map(branch.filter(entry=>entry.type==='context_edit').map(entry=>[entry.targetId,entry.replacement]));
  const projected=new Map(manager.buildSessionProjection().entries.map(entry=>[entry.sourceEntry.id,entry.messages]));
  return branch.filter(entry=>entry.type==='message'||entry.type==='custom_message').map(entry=>({entryId:entry.id,
    status:edits.has(entry.id)?edits.get(entry.id)===null?'omitted':'replaced':projected.get(entry.id)?.length?'active':'summarized'}));
}

/** Rebuild a branch from native ancestry, while retaining authoritative tool
 * result references and audit details for calls actually on that branch.
 * The source events/messages are immutable. New streaming events are appended
 * to this snapshot by TasksService until the next explicit navigation. */
export function navigationPresentation(taskId: string, manager: SessionManager, rawMessages: Message[], rawEvents: Event[], targetId: string, secrets: string[]) {
  const safe = (text: string, limit = Number.MAX_SAFE_INTEGER) => diagnostic(text, secrets, limit).text.replace(/[\ud800-\udfff]/gu, '\uFFFD').replaceAll('\0', '\\u0000');
  const branch = manager.getBranch(), activeIds = new Set(branch.map(entry => entry.id));
  const contributions=new Map(contextContributions(manager).map(value=>[value.entryId,value.status]));
  const links = new Map<string, { messageId: string; runId?: string }>();
  for(const entry of branch){
    const presentation=entry.type==='message'?(entry.message as any).zelosPresentation:entry.type==='custom_message'?(entry.details as any)?.zelosPresentation:undefined;
    if(presentation?.taskId===taskId&&presentation.messageId)links.set(entry.id,presentation);
  }
  const inputs = new Map(rawEvents.filter(event => event.type === 'agent_input').map(event => [event.data.key, event.data.messageId]));
  for (const event of rawEvents) {
    if (event.type === 'message_link') links.set(event.data.entryId, event.data);
    if (event.type === 'input_delivered' && inputs.has(event.data.key)) links.set(event.data.entryId, { messageId: inputs.get(event.data.key) });
  }
  const original = new Map(rawMessages.map(message => [message.id, message]));
  const originalFrames = new Map(rawEvents.filter(event => event.type === 'message_frame').map(event => [event.data.id, event.data]));
  const retried = new Map<string, string>();
  for (const source of rawEvents) if (source.type === 'agent_recovery')
    for (const id of source.data.messageIds || []) retried.set(toolKey(source.data.runId || '', id), source.data.status);
  const activeMessageIds = new Set([...links].filter(([id]) => activeIds.has(id)).map(([, link]) => link.messageId));
  const runs = new Set<string>(), calls = new Map<string, { run: string; call: any; result?: any; at: string; messageId: string }>();
  const callOwners = new Map<string, string>();
  let currentRun = `native-${taskId}`, sequence = 0;
  const synthetic: Event[] = [], messages: Message[] = [];
  const event = (type: string, data: any, created: string) => synthetic.push({ id: String(--sequence), type, data, created });
  for (const entry of branch) {
    if(entry.type==='custom'&&entry.customType==='zelos:run'&&(entry.data as any)?.taskId===taskId)currentRun=(entry.data as any).runId;
    if(entry.type==='message'&&(entry.message as any).zelosContinuation)continue;
    const link = links.get(entry.id), messageId = link?.messageId || (entry.type==='custom_message'?entry.id:`native-${entry.id}`), previous = original.get(messageId);
    if (link?.runId) currentRun = link.runId;
    const at = entry.timestamp, startedAt = Date.parse(at) || 0;
    if (entry.type === 'message' && entry.message.role === 'toolResult') {
      const owner = callOwners.get(entry.message.toolCallId); if (owner && calls.has(owner)) calls.get(owner)!.result = entry.message;
      continue;
    }
    let role: string, content: unknown, customType: string | undefined;
    if (entry.type === 'message') {
      if (entry.message.role === 'user' || entry.message.role === 'assistant') { role = entry.message.role; content = entry.message.content; }
      else if (entry.message.role === 'custom' && entry.message.display) { role = 'custom'; content = entry.message.content; customType = entry.message.customType; }
      else if (entry.message.role === 'bashExecution') { role = 'custom'; customType = '命令记录'; content = `${entry.message.command}\n\n${entry.message.output}`; }
      else continue;
    } else if (entry.type === 'custom_message' && entry.display) { role = 'custom'; content = entry.content; customType = entry.customType; }
    else if (entry.type === 'branch_summary' || entry.type === 'compaction') { role = 'custom'; customType = entry.type === 'branch_summary' ? '分支摘要' : '上下文压缩'; content = entry.summary; }
    else continue;
    const parts: any[] = typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? content : [];
    const blocks = parts.flatMap<any>((part, index) => {
      if (part.type === 'text') return [{ index, type: 'text', text: safe(String(part.text || '')) }];
      if (part.type === 'thinking') return [{ index, type: 'thinking', text: part.redacted ? '' : safe(String(part.thinking || '')), ...(part.redacted ? { unavailable: true } : {}) }];
      if (part.type === 'toolCall') {
        const shown=originalFrames.get(messageId)?.blocks?.find((block:any)=>block.type==='toolCall'&&block.index===index);
        const legacy=rawEvents.some(event=>['tool_start','tool_end'].includes(event.type)&&event.data.runId===currentRun&&event.data.id===part.id);
        const id=shown?.id||(legacy?part.id:`${messageId}:${part.id}`);
        const key = toolKey(currentRun, id); calls.set(key, { run: currentRun, call: {...part,id}, at, messageId }); callOwners.set(part.id, key);
        return [{ index, type: 'toolCall', id,providerCallId:part.id, name: part.name, input: diagnostic(part.arguments, secrets, 16000) }];
      }
      if (part.type === 'image' && role === 'user') return [{ index, type: 'text', text: '[附加图片]' }];
      if (part.type === 'image') return [{index,type:'image',mimeType:part.mimeType,pending:true}];
      return [];
    });
    const text = blocks.filter(block => block.type === 'text').map(block => block.text).join('\n\n');
    if (role === 'user') {
      messages.push({ id: messageId, role, content: safe(previous?.content ?? text), created: at });
    } else {
      runs.add(currentRun);
      const stopReason = entry.type === 'message' && entry.message.role === 'assistant' ? entry.message.stopReason : undefined;
      event('message_frame', { id: messageId, role, customType, runId: currentRun, startedAt: originalFrames.get(messageId)?.startedAt || startedAt,
        blocks, final: true, responsePhase: originalFrames.get(messageId)?.responsePhase, version: originalFrames.get(messageId)?.version||1, stopReason, entryId:entry.id,contextStatus:contributions.get(entry.id),incomplete: ['length', 'error', 'aborted'].includes(stopReason || ''),
        ...(['error','length'].includes(stopReason||'') && retried.has(toolKey(currentRun, messageId)) ? { retryStatus: retried.get(toolKey(currentRun, messageId)) } : {}) }, at);
      // Frames retain thinking and calls even if a legacy DB row has only text.
      if (text && role === 'assistant' && previous) messages.push({ id: messageId, role, content: text, created: at });
    }
  }
  const parents = new Map(rawEvents.filter(event => event.type === 'tool_start' && event.data.parentToolCallId)
    .map(event => [toolKey(event.data.runId || '', event.data.id), toolKey(event.data.runId || '', event.data.parentToolCallId)]));
  const rootCall = (key: string) => { const seen = new Set<string>(); while (parents.has(key) && !seen.has(key)) { seen.add(key); key = parents.get(key)!; } return key; };
  const allowedTool = (data: any) => { const key = toolKey(data.runId || '', data.id); return calls.get(key)?.result || calls.get(rootCall(key))?.result; };
  const wholeRuns = new Set(runs);
  for (const source of rawEvents) {
    if (source.type === 'message_link' && source.data.runId && !activeIds.has(source.data.entryId)) wholeRuns.delete(source.data.runId);
    if (source.type === 'tool_end' && !allowedTool(source.data)) wholeRuns.delete(source.data.runId);
  }
  // Assign run-less state/permission events by their surrounding execution,
  // including queued/running states emitted before the first execution event.
  const inferred = new Map<string, string>(); let run = '', pending: Event[] = [];
  for (const source of rawEvents) {
    if (source.type === 'state' && source.data.status === 'queued') run = '';
    const explicit = source.data?.runId;
    if (explicit) { run = explicit; for (const item of pending) inferred.set(item.id, run); pending = []; }
    if (run) inferred.set(source.id, run); else pending.push(source);
  }
  const retained = rawEvents.filter(source => {
    if (['tool_prepare', 'tool_start', 'tool_update', 'tool_end', 'file_change'].includes(source.type)) return !!allowedTool(source.data);
    if (['message_attachments', 'agent_input', 'input_updated', 'input_cancelled'].includes(source.type)) return activeMessageIds.has(source.data.messageId);
    if (['message_frame', 'message_patch', 'assistant', 'delta', 'response_reset', 'message_link', 'extension_message', 'input_delivered'].includes(source.type)) return false;
    return wholeRuns.has(source.data?.runId || inferred.get(source.id) || '') && !['tool_receipt', 'context_compaction', 'context_navigation', 'conversation_label'].includes(source.type);
  });
  const completed = new Set(retained.filter(source => source.type === 'tool_end').map(source => toolKey(source.data.runId || '', source.data.id)));
  for (const [key, item] of calls) if (!completed.has(key)) {
    const { run, call, result, at, messageId } = item;
    event('tool_prepare', { id: call.id, name: call.name, runId: run, messageId, startedAt: Date.parse(at), branchBoundary: !result, input: diagnostic(call.arguments, secrets) }, at);
    if (result) event('tool_end', { id: call.id, name: call.name, runId: run, error: result.isError, output: diagnostic(result.content, secrets) }, at);
  }
  const cutoff = rawEvents.at(-1)?.id || '0', target = manager.getEntry(targetId), targetLink = links.get(targetId);
  const targetMessage = targetLink ? original.get(targetLink.messageId) : undefined;
  const targetContent = target?.type === 'message' && target.message.role === 'user' ? target.message.content
    : target?.type === 'custom_message' && target.display ? target.content : undefined;
  const draftText = targetMessage?.content ?? (typeof targetContent === 'string' ? targetContent : targetContent?.filter(part => part.type === 'text').map(part => part.text).join('\n'));
  const attachment = targetLink && rawEvents.find(source => ['message_attachments', 'agent_input'].includes(source.type) && source.data.messageId === targetLink.messageId);
  const draft = targetContent !== undefined ? { text: safe(draftText || ''), files: attachment ? attachment.data.files || [] : [] } : null;
  // A numeric cursor remains last even when the history ends in a synthetic
  // frame. SSE always resumes from the raw audit cursor, not a display ID.
  return { messages, events: [...retained, ...synthetic, { id: cutoff, type: 'conversation_cursor', data: {} }], cutoff, draft };
}

export function appendConversationView(view: { messages: Message[]; events: Event[]; cutoff: string }, messages: Message[], events: Event[]) {
  const after = events.filter(event => BigInt(event.id) > BigInt(view.cutoff));
  const added = new Set(after.map(event => event.data?.messageId).filter(Boolean));
  return { messages: [...view.messages, ...messages.filter(message => added.has(message.id))], events: [...view.events, ...after] };
}
