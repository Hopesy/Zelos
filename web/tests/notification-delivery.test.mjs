import test from 'node:test';
import assert from 'node:assert/strict';
import { createNoticeTracker, noticePath } from '../src/lib/notification-delivery.ts';

test('notification polling skips historical records, alerts once for new records and resets on account switch', () => {
  const tracker=createNoticeTracker(), old={id:'old',title:'Old',status:'completed',created:'1'}, fresh={...old,id:'fresh',created:'2',task_id:'task'};
  assert.deepEqual(tracker.update([old]),[]);
  assert.deepEqual(tracker.update([fresh,old]),[fresh]);
  assert.deepEqual(tracker.update([fresh,old]),[]);
  assert.deepEqual(tracker.update([{...fresh,id:'already-read',read_at:'now'},fresh]),[]);
  assert.equal(noticePath(fresh),'/task/task');
  tracker.reset(); assert.deepEqual(tracker.update([fresh]),[]);
});
