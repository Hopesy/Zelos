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
  assert.equal(events.at(-1).data.final, true); assert.equal(events.at(-1).data.blocks[0].text.length, 140000); assert.equal(events.at(-1).data.truncated, false);
});

test('streamed answers wait for host verification and return to progress when another tool starts', async t => {
  const { messageFrames } = await import('../../web/src/lib/message-frames.ts');
  let now = 1700000000000, verified = false;
  t.mock.method(Date, 'now', () => now);
  const events = [], transcript = new AgentTranscript('verified-answer', [], (type, data) => events.push({ type, data }), undefined, () => verified);
  const observe = (type, content, stopReason) => {
    now += 110;
    transcript.observe({ type, message: { role: 'assistant', content, ...(stopReason ? { stopReason } : {}) } });
    return messageFrames(events).get(transcript.messageId);
  };

  observe('message_start', [{ type: 'text', text: 'Checking the result.' }]);
  const progress = observe('message_end', [{ type: 'text', text: 'Checking the result.' }], 'stop');
  assert.equal(progress.final, true, 'the model message has ended');
  assert.equal(progress.responsePhase, 'commentary', 'ending a message does not finish the tool loop');

  observe('message_start', [{ type: 'text', text: 'Recording verification.' }]);
  verified = true; // The host accepts finish_task while the existing progress message is still open.
  assert.equal(observe('message_end', [{ type: 'text', text: 'Verification recorded.' }], 'stop').responsePhase, 'commentary');

  const answer = observe('message_start', []);
  assert.equal(answer.final, false);
  assert.equal(answer.responsePhase, 'final', 'the UI can show an answer before its stream ends');
  const streaming = observe('message_update', [{ type: 'text', text: 'The deliverable is ready.' }]);
  assert.equal(streaming.responsePhase, 'final');
  assert.equal(streaming.blocks[0].text, 'The deliverable is ready.');
  assert.equal(observe('message_end', [{ type: 'text', text: 'The deliverable is ready.' }], 'stop').responsePhase, 'final');

  observe('message_start', [{ type: 'text', text: 'Checking one more detail.' }]);
  const withTool = [{ type: 'text', text: 'Checking one more detail.' }, { type: 'toolCall', id: 'read-again', name: 'read', arguments: { path: 'result.txt' } }];
  const resumed = observe('message_update', withTool);
  assert.equal(resumed.responsePhase, 'commentary', 'a new call must reopen progress instead of keeping the answer classification');
  assert.equal(resumed.blocks[1].type, 'toolCall');
  assert.equal(observe('message_end', withTool, 'toolUse').responsePhase, 'commentary');
});

test('long live replies keep updating via deltas, recover from snapshots, and never starve the answer', async t => {
  const { messageFrames, conversationTurns } = await import('../../web/src/lib/message-frames.ts');
  let now = 1700000000000;
  t.mock.method(Date, 'now', () => now);
  const events = [], transcript = new AgentTranscript('long', [], (type,data) => events.push({type,data}));
  transcript.observe({type:'message_start',message:{role:'assistant',content:[]}});
  for (let n=1;n<=100;n++) {
    now+=110;
    transcript.observe({type:'message_update',message:{role:'assistant',content:[{type:'text',text:'x'.repeat(n*1000)}]}});
    assert.equal(messageFrames(events).get(transcript.messageId).blocks[0].text.length,n*1000);
  }
  assert.ok(events.some(e=>e.type==='message_patch'));
  assert.ok(JSON.stringify(events).length < 500000, 'transport should not repeatedly send the entire growing answer');
  transcript.observe({type:'message_end',message:{role:'assistant',stopReason:'stop',content:[{type:'thinking',thinking:'r'.repeat(130000)},{type:'text',text:'Complete answer'}]}});
  const final=messageFrames(events).get(transcript.messageId);
  assert.equal(final.blocks[1].text,'Complete answer');assert.equal(final.blocks[0].text.length,130000);
  const saved=[{id:final.id,role:'assistant',content:'Complete answer',created:new Date(now).toISOString()}];
  assert.equal(conversationTurns(saved,events)[0].message.content,'Complete answer');
  const snapshotIndex=events.findLastIndex(e=>e.type==='message_frame'&&!e.data.final);
  assert.deepEqual([...messageFrames(events.slice(snapshotIndex)).values()], [...messageFrames(events).values()]);
});
