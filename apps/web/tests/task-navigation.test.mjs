import test from 'node:test';
import assert from 'node:assert/strict';
import { createPinia } from 'pinia';
import { useZelos } from '../src/stores/zelos.ts';
import { taskDirectories } from '../src/lib/task-directories.ts';

test('visiting and updating child agents does not add standalone sidebar conversations', () => {
  const store = useZelos(createPinia());
  const workspace = { id: 'project', name: '本地工程' };
  const parent = { id: 'parent', title: '图纸识别', workspace_id: workspace.id, status: 'running' };
  const child = { ...parent, id: 'child', title: '识别原图', parent_task_id: parent.id };
  store.upsertTask(parent);
  store.upsertTask(child);
  store.upsertTask({ ...child, status: 'completed' });
  assert.deepEqual(taskDirectories(store.tasks, [workspace], 'active')[0].tasks.map(task => task.id), ['parent']);
  // Remove a child cached by a previous client version when its detail is loaded.
  store.tasks.push(child);
  store.upsertTask(child);
  store.upsertTask({ ...parent, status: 'waiting' });
  assert.deepEqual(store.tasks.map(task => [task.id, task.status]), [['parent', 'waiting']]);
});
