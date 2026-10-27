import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { eventBatch } from '../src/lib/event-batch.ts';
import { messageFrames } from '../src/lib/message-frames.ts';

test('burst replay preserves all patch versions, final content and tool/input events in one render', async () => {
  const history = [], renders = [];
  const batch = eventBatch(events => { history.push(...events); renders.push(messageFrames(history).get('reply')); }, 1);
  batch.push({type:'message_frame',data:{id:'reply',runId:'run',role:'assistant',version:0,blocks:[{index:0,type:'text',text:''}],final:false}});
  for (let version=1;version<=5000;version++) batch.push({type:'message_patch',data:{id:'reply',runId:'run',baseVersion:version-1,version,blocks:[{index:0,type:'text',append:'x'}]}});
  batch.push({type:'input_delivered',data:{key:'input'}});
  batch.push({type:'tool_end',data:{id:'tool',output:'verified'}});
  batch.push({type:'message_patch',data:{id:'reply',runId:'run',baseVersion:5000,version:5001,final:true,blocks:[]}});
  await delay(20);
  assert.equal(renders.length,1);
  assert.equal(history.length,5004);
  assert.equal(renders[0].blocks[0].text,'x'.repeat(5000));
  assert.equal(renders[0].final,true);
  assert.equal(renders[0].recovering,false);
  assert.deepEqual(history.slice(-3,-1).map(event=>event.type),['input_delivered','tool_end']);
  batch.close();
});

test('switching conversation cancels its pending paint and cannot leak old events into the new view', async () => {
  const received=[];
  const old=eventBatch(events=>received.push(...events),1);
  old.push('old');old.close();old.push('late old');
  const fresh=eventBatch(events=>received.push(...events),1);
  fresh.push('new');await delay(20);
  assert.deepEqual(received,['new']);
  fresh.push('next');await delay(20);
  assert.deepEqual(received,['new','next']);fresh.close();
});
