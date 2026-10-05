import test from 'node:test';
import assert from 'node:assert/strict';
import {taskDirectories} from '../src/lib/task-directories.ts';
test('directory lifecycle controls all conversations together and pins sort whole directories',()=>{
  const workspaces=[{id:'default',name:'Default',is_default:true},{id:'pinned',name:'Pinned',pinned_at:'2026-10-05'},{id:'archived',name:'Archived',archived_at:'2026-10-05'},{id:'removed',name:'Removed',deleted_at:'2026-10-05'}];
  const tasks=[{id:'one',workspace_id:'pinned'},{id:'two',workspace_id:'pinned',archived_at:'old task archive'},{id:'three',workspace_id:'archived'},{id:'four',workspace_id:'removed'},{id:'legacy'}];
  const active=taskDirectories(tasks,workspaces,'active');
  assert.deepEqual(active.map(group=>group.id),['pinned','default','legacy']);
  assert.deepEqual(active[0].tasks.map(task=>task.id),['one','two']);
  assert.equal(active[1].tasks.length,0);
  assert.deepEqual(taskDirectories(tasks,workspaces,'archived').map(group=>group.id),['archived']);
  workspaces[1].archived_at='2026-10-05';
  assert.equal(taskDirectories(tasks,workspaces,'active').some(group=>group.id==='pinned'),false);
  assert.equal(taskDirectories(tasks,workspaces,'archived')[0].tasks.length,2);
});
