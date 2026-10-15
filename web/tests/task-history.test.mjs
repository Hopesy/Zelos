import test from 'node:test';
import assert from 'node:assert/strict';
import { taskDirectories } from '../src/lib/task-directories.ts';
import { compareTaskHistory, taskHistoryDate } from '../src/lib/task-history.ts';

test('recent activity promotes older chats while pins and workspace order stay intact', () => {
  const tasks = [
    { id:'new', workspace_id:'a', created:'2026-10-14T20:00:00Z' },
    { id:'resumed', workspace_id:'a', created:'2026-01-01', updated:'2026-10-15T06:00:00Z' },
    { id:'offset', workspace_id:'a', created:'2026-10-01', updated:'2026-10-15T01:00:00+08:00' },
    { id:'pinned', workspace_id:'a', created:'2026-01-01', pinned_at:'2026-01-02' },
    { id:'elsewhere', workspace_id:'b', created:'2026-10-16' },
  ];
  const groups = () => taskDirectories(tasks, [{id:'a',name:'A'}, {id:'b',name:'B'}], 'active');
  assert.deepEqual(groups().map(group => group.id), ['a','b']);
  assert.deepEqual(groups()[0].tasks.map(task => task.id), ['pinned','resumed','new','offset']);
  tasks[3].pinned_at = null;
  assert.deepEqual(groups()[0].tasks.map(task => task.id), ['resumed','new','offset','pinned']);
  assert.deepEqual(tasks.map(task => task.id), ['new','resumed','offset','pinned','elsewhere']);
});

test('equal activity times have a stable order, and invalid update dates fall back to creation', () => {
  const tasks = [
    {id:'a',created:'2026-10-15T06:00:00Z',updated:'invalid'},
    {id:'b',created:'2026-10-15T06:00:00Z'},
    {id:'missing',created:'invalid'},
  ];
  assert.deepEqual([...tasks].sort(compareTaskHistory).map(task=>task.id), ['b','a','missing']);
  assert.deepEqual([...tasks].reverse().sort(compareTaskHistory).map(task=>task.id), ['b','a','missing']);
  assert.equal(taskHistoryDate(tasks[2]), null);
});

test('history dates use the local calendar across midnight, month and year boundaries', () => {
  const now = new Date(2026, 0, 1, 0, 5);
  const task = {id:'chat',created:new Date(2025,11,31,23,55).toISOString()};
  assert.equal(taskHistoryDate(task, now).label, '昨天 23:55');
  const updated = new Date(2026,0,1,0,1).toISOString();
  assert.deepEqual(taskHistoryDate({...task,updated}, now), {
    datetime:updated, label:'今天 00:01', title:'最近更新：2026年1月1日 00:01',
  });
  assert.equal(taskHistoryDate(task, new Date(2026,0,2)).label, '2025年12月31日 23:55');
  assert.equal(taskHistoryDate({...task,updated:'bad'}, new Date(2025,11,31)).label, '今天 23:55');
  assert.equal(taskHistoryDate({id:'chat',created:new Date(2026,8,30,12,30).toISOString()}, new Date(2026,9,1)).label, '昨天 12:30');
  assert.equal(taskHistoryDate({id:'chat',created:new Date(2026,8,30,12,30).toISOString()}, new Date(2026,9,5)).label, '9月30日 12:30');
});
