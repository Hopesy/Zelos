import test from 'node:test';
import assert from 'node:assert/strict';
import { conversationTimeline, messageFrames } from '../src/lib/message-frames.ts';
const frame = (id, startedAt, text, final = false) => ({ type: 'message_frame', data: { id, startedAt, runId: 'run', role: 'assistant', blocks: [{ index: 0, type: 'text', text }], final } });
test('SSE replay replaces frames by identity and the final content corrects streamed text', () => {
  const events = [frame('a',200,'draft'),frame('a',200,'final',true)];
  const result = messageFrames([...events,...events]); assert.equal(result.size,1); assert.equal(result.get('a').blocks[0].text,'final');
  const timeline = conversationTimeline([{id:'u',role:'user',content:'question',created:new Date(100).toISOString()},{id:'a',role:'assistant',content:'final',created:new Date(400).toISOString()}],events);
  assert.equal(timeline.length,2); assert.equal(timeline[1].persisted,true); assert.equal(timeline[1].frame.final,true);
});
test('reasoning-only and visible custom frames remain in chronological order without fabricated business messages', () => {
  const events = [frame('a',200,'',true),{...frame('custom',250,'notice',true),data:{...frame('custom',250,'notice',true).data,role:'custom',customType:'Notice'}}];
  events[0].data.blocks = [{index:0,type:'thinking',text:'Provider content'}];
  const timeline = conversationTimeline([{id:'u',role:'user',content:'question',created:new Date(100).toISOString()},{id:'u2',role:'user',content:'next',created:new Date(300).toISOString()}],events);
  assert.deepEqual(timeline.map(item=>item.message.id),['u','a','custom','u2']); assert.equal(timeline[1].persisted,false); assert.equal(timeline[1].message.content,'');
});
