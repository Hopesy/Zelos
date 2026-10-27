import test from 'node:test';
import assert from 'node:assert/strict';
import { usageDateQuery,localDate,usageModelKey } from '../src/lib/usage-filters.ts';

test('usage date presets use local calendar boundaries and include the entire selected end date',()=>{
  const now=new Date(2026,9,3,16,40);
  const dates=period=>usageDateQuery(period,'','',now);
  assert.equal(dates('today').get('from'),new Date(2026,9,3).toISOString());
  assert.equal(dates('today').get('to'),new Date(2026,9,4).toISOString());
  assert.equal(dates('7d').get('from'),new Date(2026,8,27).toISOString());
  assert.equal(dates('30d').get('from'),new Date(2026,8,4).toISOString());
  assert.equal(dates('month').get('from'),new Date(2026,9,1).toISOString());
  const sameDay=usageDateQuery('custom','2026-10-01','2026-10-01',now);
  assert.equal(sameDay.get('from'),new Date(2026,9,1).toISOString());assert.equal(sameDay.get('to'),new Date(2026,9,2).toISOString());
  assert.equal(dates('all').toString(),'all=true');
  assert.throws(()=>usageDateQuery('custom','2026-02-31','2026-03-03'),/有效日期/);
  assert.throws(()=>usageDateQuery('custom','2026-10-03','2026-10-01'),/早于/);
  assert.notEqual(usageModelKey({model:'same',provider:'a'}),usageModelKey({model:'same',provider:'b'}));
  assert.equal(localDate(now),'2026-10-03');
});
