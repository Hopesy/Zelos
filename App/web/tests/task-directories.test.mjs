import test from 'node:test';
import assert from 'node:assert/strict';
import {taskDirectories} from '../src/lib/task-directories.ts';
test('directory lifecycle controls all conversations together and pins sort whole directories',()=>{
  const workspaces=[{id:'default',name:'Default',is_default:true},{id:'pinned',name:'Pinned',pinned_at:'2026-10-05'},{id:'archived',name:'Archived',archived_at:'2026-10-05'},{id:'removed',name:'Removed',deleted_at:'2026-10-05'}];
  const tasks=[{id:'one',workspace_id:'pinned'},{id:'two',workspace_id:'pinned',archived_at:'old task archive'},{id:'three',workspace_id:'archived'},{id:'four',workspace_id:'removed'},{id:'legacy'}];
  const active=taskDirectories(tasks,workspaces,'active');
  assert.deepEqual(active.map(group=>group.id),['pinned','default','legacy']);
  assert.deepEqual(active[0].tasks.map(task=>task.id),['one']);
  assert.deepEqual(taskDirectories(tasks,workspaces,'archived-tasks').find(group=>group.id==='pinned').tasks.map(task=>task.id),['two']);
  assert.equal(active[1].tasks.length,0);
  assert.deepEqual(taskDirectories(tasks,workspaces,'archived').map(group=>group.id),['archived']);
  workspaces[1].archived_at='2026-10-05';
  assert.equal(taskDirectories(tasks,workspaces,'active').some(group=>group.id==='pinned'),false);
  assert.equal(taskDirectories(tasks,workspaces,'archived')[0].tasks.length,2);
});
test('conversation pins sort within their own directory and unpin returns to date order',()=>{
  const workspaces=[{id:'a',name:'A'},{id:'b',name:'B'}];
  const tasks=[{id:'new',workspace_id:'a',created:'2026-10-12'},{id:'old',workspace_id:'a',created:'2026-10-01',pinned_at:'2026-10-12'},
    {id:'elsewhere',workspace_id:'b',created:'2026-10-02',pinned_at:'2026-10-13'}];
  const groups=taskDirectories(tasks,workspaces,'active');
  assert.deepEqual(groups.map(group=>group.id),['a','b']);assert.deepEqual(groups[0].tasks.map(task=>task.id),['old','new']);
  tasks[1].pinned_at=null;
  assert.deepEqual(taskDirectories(tasks,workspaces,'active')[0].tasks.map(task=>task.id),['new','old']);
  assert.deepEqual(tasks.map(task=>task.id),['new','old','elsewhere']);
});
