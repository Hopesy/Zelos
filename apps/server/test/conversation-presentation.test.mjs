import test from 'node:test';
import assert from 'node:assert/strict';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { navigationPresentation, appendConversationView } from '../dist/conversation-presentation.js';
import { agentTools, toolStatus } from '../../web/src/lib/agent-tools.ts';
import { conversationTurns } from '../../web/src/lib/message-frames.ts';

test('branch rendering preserves public mixed blocks, excludes private metadata and keeps recovered attempts out of the copied answer', () => {
  const manager = SessionManager.inMemory(process.cwd()), events = [], rows = [];
  let time = 1000;
  const emit = (type, data) => events.push({ id: String(events.length + 1), type, data });
  const message = (role, content, id, options = {}) => {
    const timestamp = ++time, entry = manager.appendMessage({ role, content, timestamp,
      ...(role === 'assistant' ? { api: 'openai-completions', provider: 'fixture', model: 'fixture', stopReason: 'stop', usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } } : {}), ...options });
    emit('message_link', { entryId: entry, messageId: id, runId: 'run', role });
    if (role === 'user' || content.some(part => part.type === 'text')) rows.push({ id, role, content: role === 'user' ? content : content.filter(part => part.type === 'text').map(part => part.text).join(''), created: new Date(timestamp).toISOString() });
    emit('message_frame', { id, runId: 'run', startedAt: Date.parse(manager.getEntry(entry).timestamp) }); return entry;
  };
  message('user', 'Inspect the result', 'user');
  message('assistant', [{ type: 'text', text: 'FAILED_PARTIAL_TEXT' }], 'failed', { stopReason: 'error' });
  emit('agent_recovery', { id: 'recovery', runId: 'run', messageIds: ['failed'], status: 'completed', kind: 'retry' });
  manager.appendCustomMessageEntry('hidden-state', 'PRIVATE_HIDDEN_TEXT', false);
  const call = message('assistant', [
    { type: 'thinking', thinking: 'Public reasoning', signature: 'PRIVATE_SIGNATURE' },
    { type: 'thinking', thinking: 'PRIVATE_REDACTED_TEXT', redacted: true },
    { type: 'text', text: 'Inspecting' }, { type: 'toolCall', id: 'parent', name: 'codemode', arguments: { code: 'call tools', token: 'secret-value' } },
  ], 'call', { stopReason: 'toolUse' });
  emit('tool_start', { id: 'parent', name: 'codemode', runId: 'run', messageId: 'call' });
  emit('tool_start', { id: 'child', parentToolCallId: 'parent', name: 'read', runId: 'run', messageId: 'call' });
  emit('tool_end', { id: 'child', name: 'read', parentToolCallId: 'parent', runId: 'run', result: { id: 'child-result' } });
  manager.appendMessage({ role: 'toolResult', toolCallId: 'parent', toolName: 'codemode', content: [{ type: 'text', text: 'Done' }, { type: 'image', mimeType: 'image/png', data: 'PRIVATE_IMAGE_BYTES' }], isError: false, timestamp: ++time });
  emit('tool_end', { id: 'parent', name: 'codemode', runId: 'run', result: { id: 'full-result' } });
  const final = message('assistant', [{ type: 'text', text: 'FINAL_ANSWER' }], 'final');
  const original = structuredClone([rows, events]);
  const view = navigationPresentation('task', manager, rows, events, final, ['secret-value']);
  const text = JSON.stringify(view);
  for (const secret of ['PRIVATE_SIGNATURE', 'PRIVATE_HIDDEN_TEXT', 'PRIVATE_REDACTED_TEXT', 'PRIVATE_IMAGE_BYTES', 'secret-value']) assert.ok(!text.includes(secret), secret);
  assert.match(text, /Public reasoning/); assert.match(text, /full-result/); assert.match(text, /child-result/);
  const frames = view.events.filter(event => event.type === 'message_frame');
  assert.equal(frames.find(event => event.data.id === 'failed').data.retryStatus, 'completed');
  const tools = agentTools(view.events), turns = conversationTurns(view.messages, view.events, tools);
  assert.ok(!turns.at(-1).message.content.includes('FAILED_PARTIAL_TEXT')); assert.match(turns.at(-1).message.content, /FINAL_ANSWER/);
  assert.deepEqual([rows, events], original, 'projection cannot rewrite audit history');
  manager.branch(call); const partial = navigationPresentation('task', manager, rows, events, call, []);
  const pending = [...agentTools(partial.events).values()].find(tool => tool.name === 'codemode');
  assert.equal(toolStatus(pending, false).text, '此节点尚无结果');
  assert.ok(!partial.events.some(event => event.type === 'tool_end')); assert.ok(!JSON.stringify(partial).includes('FINAL_ANSWER'));
  const appended = appendConversationView(view, [...rows, { id: 'next-user', role: 'user', content: 'NEXT' }], [...events, { id: String(events.length + 1), type: 'message_attachments', data: { messageId: 'next-user' } }]);
  assert.equal(appended.messages.at(-1).content, 'NEXT'); assert.equal(appended.events.at(-1).type, 'message_attachments');
});
