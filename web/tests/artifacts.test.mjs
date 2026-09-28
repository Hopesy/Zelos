import test from 'node:test';
import assert from 'node:assert/strict';
import { freshArtifacts, addArtifact, openArtifact, applyArtifactEvent, latestArtifacts } from '../src/lib/artifact-state.ts';
import { createPinia, setActivePinia } from 'pinia';
import { useArtifacts } from '../src/stores/artifacts.ts';
const file = (id, key = id, version = 1) => ({ id, name: 'index.ts', artifact_key: key, version, kind: 'artifact', size: 12, created: '2026-09-27', starred: false });
test('same names in separate directories remain distinct; updates retain version history', () => {
  const state = freshArtifacts();
  [file('one', 'src', 1), file('two', 'test', 1), file('three', 'src', 2), file('three', 'src', 2)].forEach(f => addArtifact(state, f));
  assert.equal(state.files.length, 3); assert.deepEqual(latestArtifacts(state.files).map(f => f.id), ['three', 'two']);
});
test('only delivery opens the pane, once per run; replay and manual collapse never steal focus', () => {
  const state = freshArtifacts();
  applyArtifactEvent(state, { id: '1', type: 'execution', data: { runId: 'r1' } });
  applyArtifactEvent(state, { id: '2', type: 'artifact', data: file('one') }); assert.equal(state.open, false);
  const delivery = { id: '3', type: 'artifact_present', data: { runId: 'r1', fileIds: ['one'] } };
  applyArtifactEvent(state, delivery); assert.equal(state.open, true); assert.equal(state.active, 'file:one');
  state.open = false; state.manualRun = 'r1'; applyArtifactEvent(state, delivery); applyArtifactEvent(state, { ...delivery, id: '4' }); assert.equal(state.open, false);
  applyArtifactEvent(state, { id: '5', type: 'execution', data: { runId: 'r2' } });
  applyArtifactEvent(state, { id: '6', type: 'artifact_present', data: { runId: 'r2', fileIds: ['one'] } }); assert.equal(state.open, true);
  const replay = freshArtifacts(); addArtifact(replay, file('one')); applyArtifactEvent(replay, delivery, false); assert.equal(replay.open, false);
});
test('manual reading is protected before the first presentation; task tabs and account state are isolated', () => {
  setActivePinia(createPinia()); const store = useArtifacts();
  const one = store.session('task1'); one.runId = 'r1'; openArtifact(one, file('one'));
  applyArtifactEvent(one, { id: '1', type: 'artifact', data: file('two') });
  applyArtifactEvent(one, { id: '2', type: 'artifact_present', data: { runId: 'r1', fileIds: ['two'] } }); assert.equal(one.active, 'file:one');
  store.diff('task1', { id: 'diff-one', change: { path: 'index.ts', lines: [] } }); assert.equal(one.tabs.length, 2);
  assert.equal(store.session('task2').tabs.length, 0);
  store.close('task1', 'diff:diff-one'); assert.equal(one.active, 'file:one');
  store.reset('another-user'); assert.equal(store.session('task1').files.length, 0);
});
test('history reload does not resurrect deleted files or duplicate change entries', () => {
  setActivePinia(createPinia()); const store = useArtifacts();
  const events = [{ id: '1', type: 'artifact', data: file('deleted') }, { id: '2', type: 'file_change', data: { change: { path: 'index.ts', lines: [] } } }];
  store.hydrate('t', [file('kept')], events); store.hydrate('t', [file('kept')], events);
  assert.deepEqual(store.session('t').files.map(f => f.id), ['kept']); assert.equal(store.session('t').changes.length, 1);
});

test('automatic preview follows a new revision while manual historical reading and collapse remain stable', () => {
  const state = freshArtifacts(); state.runId = 'r1';
  openArtifact(state, file('one', 'report', 1), false);
  applyArtifactEvent(state, { id: '1', type: 'artifact', data: file('two', 'report', 2) });
  assert.equal(state.active, 'file:two'); assert.equal(state.tabs.length, 1);
  assert.equal(state.files.length, 2);
  openArtifact(state, file('one', 'report', 1));
  applyArtifactEvent(state, { id: '2', type: 'artifact', data: file('three', 'report', 3) });
  assert.equal(state.active, 'file:one');
  state.open = false;
  applyArtifactEvent(state, { id: '3', type: 'artifact', data: file('four', 'report', 4) });
  assert.equal(state.open, false); assert.equal(state.active, 'file:one');
});
