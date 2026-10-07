import test from 'node:test';
import assert from 'node:assert/strict';
import { ExtensionEditorState } from '../src/lib/extension-editor.ts';
test('draft revisions include selection and reject malformed, duplicate and racing patches', () => {
  const state = new ExtensionEditorState('window');
  state.update('文字🌏', 2, 4);
  const edit = { id: 'a', clientId: 'window', before: '文字🌏', baseRevision: 1, revision: 2, text: '文字世界', start: 4, end: 4 };
  assert.equal(state.apply({ ...edit, id: 'bad', start: 0.1 }), 'ignored');
  assert.equal(state.apply(edit), 'applied');
  assert.equal(state.apply(edit), 'ignored');
  state.update(state.text, 0, 2);
  assert.equal(state.apply({ ...edit, id: 'late', before: state.text, baseRevision: 2, revision: 3 }), 'conflict');
  assert.equal(state.start, 0);
  state.update('短', -2, 100); assert.equal(state.start, 0); assert.equal(state.end, 1);
});
