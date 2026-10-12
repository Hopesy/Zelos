import test from 'node:test';
import assert from 'node:assert/strict';
import {subtaskGroups,subtaskProgress,subtaskLabel} from '../src/lib/subtask-progress.ts';
const child=(id,status,extra={})=>({id,title:id,status,parent_tool_call_id:'current',permission_mode:'full',...extra});
test('batch progress distinguishes waiting, stopped and failed tasks from completed work',()=>{
  const items=[child('old','cancelled',{parent_tool_call_id:'old'}),child('a','completed'),child('b','running'),child('c','running',{question:{kind:'permission'}}),child('d','queued'),child('e','failed')];
  const source=structuredClone(items),groups=subtaskGroups(items);
  assert.deepEqual(groups.map(g=>[g.id,g.active]),[['old',false],['current',true]]);
  assert.deepEqual(subtaskProgress(groups[1].items),{total:5,completed:1,running:1,queued:1,waiting:1,failed:1,stopped:0});
  assert.equal(subtaskLabel(items[3]),'等待授权');
  assert.equal(subtaskLabel(child('x','running',{phase:'compacting'})),'整理上下文');
  assert.equal(subtaskLabel(child('x','cancelled',{question:{kind:'permission'}})),'已停止','stale question cannot resurrect a stopped task');
  assert.deepEqual(items,source);
});
