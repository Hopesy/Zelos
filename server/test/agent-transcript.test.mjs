import test from 'node:test';
import assert from 'node:assert/strict';
import { AgentTranscript } from '../dist/agent-transcript.js';

test('presentation preserves block order, authoritative corrections and stable identities without private fields', () => {
  const events = [], transcript = new AgentTranscript('run', ['model-secret'], (type, data) => events.push({ type, data }));
  const start = { role: 'assistant', content: [{ type: 'text', text: 'draft model-sec' }, { type: 'thinking', thinking: 'Public provider reasoning', thinkingSignature: 'SIGNATURE_PRIVATE' }, { type: 'toolCall', id: 'call', name: 'read', arguments: { path: 'a.txt', credential: 'model-sec' } }] };
  transcript.observe({ type: 'message_start', message: start });
  const id = transcript.messageId;
  const first = events.find(e => e.type === 'message_frame').data;
  assert.equal(first.blocks[0].text, 'draft '); assert.equal(first.blocks[2].input, undefined);
  assert.equal(events[0].type, 'tool_prepare');
  transcript.observe({ type: 'message_start', message: { role: 'custom', display: true, content: 'Interleaved notice' } });
  transcript.observe({ type: 'message_end', message: { role: 'custom', display: true, content: 'Interleaved notice' } });
  transcript.observe({ type: 'message_end', message: { ...start, stopReason: 'length', content: [{ type: 'thinking', thinking: 'Public provider reasoning', thinkingSignature: 'SIGNATURE_PRIVATE' }, { type: 'text', text: 'corrected model-secret' }] } });
  const final = events.at(-1).data;
  assert.equal(final.id, id); assert.deepEqual(final.blocks.map(b => b.type), ['thinking', 'text']); assert.equal(final.blocks[1].text, 'corrected [REDACTED]'); assert.equal(final.incomplete, true);
  assert.ok(!JSON.stringify(events).includes('SIGNATURE_PRIVATE')); assert.ok(!JSON.stringify(events).includes('model-sec'));
});
test('hidden custom messages never reach presentation; visible content omits details and opaque reasoning', () => {
  const events = [], transcript = new AgentTranscript('run', [], (type, data) => events.push({ type, data }));
  transcript.observe({ type: 'message_start', message: { role: 'custom', display: false, content: 'HIDDEN_CONTEXT' } });
  transcript.observe({ type: 'message_end', message: { role: 'custom', display: false, content: 'HIDDEN_CONTEXT' } }); assert.equal(events.length, 0);
  transcript.observe({ type: 'message_start', message: { role: 'custom', customType: 'Workspace notice', display: true, content: 'Visible notice', details: 'INTERNAL_DETAILS' } });
  transcript.observe({ type: 'message_end', message: { role: 'custom', customType: 'Workspace notice', display: true, content: 'Visible notice', details: 'INTERNAL_DETAILS' } });
  assert.equal(events.at(-1).data.blocks[0].text, 'Visible notice'); assert.ok(!JSON.stringify(events).includes('INTERNAL_DETAILS'));
  transcript.observe({ type: 'message_start', message: { role: 'assistant', content: [{ type: 'thinking', redacted: true, thinking: 'OPAQUE_REDACTED', thinkingSignature: 'private' }] } });
  assert.equal(events.at(-1).data.blocks[0].unavailable, true); assert.ok(!JSON.stringify(events).includes('OPAQUE_REDACTED'));
});
test('final message survives stream throttling and presentation limits', () => {
  const events = [], transcript = new AgentTranscript('run', [], (type, data) => events.push({ type, data }));
  transcript.observe({ type: 'message_start', message: { role: 'assistant', content: [] } });
  for (let n=0;n<20;n++) transcript.observe({ type: 'message_update', message: { role: 'assistant', content: [{ type: 'text', text: 'outdated' }] } });
  transcript.observe({ type: 'message_end', message: { role: 'assistant', stopReason: 'stop', content: [{ type: 'text', text: 'x'.repeat(140000) }] } });
  assert.equal(events.at(-1).data.final, true); assert.equal(events.at(-1).data.blocks[0].text.length, 128000); assert.equal(events.at(-1).data.blocks[0].truncated, true);
});
