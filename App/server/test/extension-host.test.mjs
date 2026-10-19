import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ExtensionHost } from '../dist/extension-host.js';
import { ExtensionEditorState } from '../../web/src/lib/extension-editor.ts';

test('editor bridge chains replacements and selected pastes, acknowledges retries and preserves human edits', () => {
  const host = new ExtensionHost(), editor = new ExtensionEditorState(randomUUID());
  const sync = () => host.sync('task', { ...editor.snapshot(), active: true });
  try {
    editor.update('你好 world!', 3, 8); sync();
    assert.equal(host.edit('task', '世界🌏', true), true);
    assert.equal(host.text('task'), '你好 世界🌏!');
    host.edit('task', ' 新草稿', true);
    const edits = sync().edits;
    assert.equal(edits.length, 2);
    for (const edit of edits) assert.equal(editor.apply(edit), 'applied');
    assert.equal(editor.text, '你好 世界🌏 新草稿!');
    assert.equal(editor.apply(edits[0]), 'ignored');
    assert.deepEqual(sync().edits, []);
    host.edit('task', '插件新建议', false);
    const pending = sync().edits[0];
    editor.update('用户正在写');
    assert.equal(editor.apply(pending), 'conflict');
    assert.equal(editor.text, '用户正在写');
    assert.deepEqual(sync().edits, []);
    assert.equal(host.text('task'), '用户正在写');
    assert.throws(() => host.sync('task', { ...editor.snapshot(), text: '过期冲突', start: 4, end: 4, active: true }), /版本冲突/);
    host.editors.get('task').expires = 0;
    assert.equal(host.edit('task', '未挂载', false), false);
  } finally { host.onModuleDestroy(); }
});

test('another window cannot receive or overwrite editor edits until activated; conversations are isolated', () => {
  const host = new ExtensionHost(), a = new ExtensionEditorState(randomUUID()), b = new ExtensionEditorState(randomUUID());
  try {
    a.update('甲'); b.update('乙');
    host.sync('task', { ...a.snapshot(), active: true }); host.edit('task', '甲建议', false);
    assert.deepEqual(host.sync('task', { ...b.snapshot(), active: false }).edits, []);
    assert.equal(host.text('task'), '甲建议');
    const edit = host.sync('task', { ...a.snapshot(), active: true }).edits[0];
    assert.equal(b.apply(edit), 'ignored');
    host.sync('task', { ...b.snapshot(), active: true });
    assert.equal(host.text('task'), '乙');
    assert.equal(host.text('other'), '');
  } finally { host.onModuleDestroy(); }
});

test('native argument and wrapped provider completions preserve suffixes and multline cursor positions', async () => {
  const host = new ExtensionHost(), identity = {};
  try {
    host.bind('task', identity, () => [{ invocationName: 'deploy', description: '\x1b[31m部署\x1b[0m', getArgumentCompletions: prefix => [{ value: prefix + 'east', label: '华东' }] }]);
    assert.equal(host.catalog('task').commands[0].description, '部署');
    assert.deepEqual((await host.complete('task', '/deploy e 后文', 9, AbortSignal.timeout(1000))).items[0], { text: '/deploy eeast 后文', caret: 13, label: '华东', description: '' });
    host.addProvider('task', base => ({ triggerCharacters: ['#'], getSuggestions: (lines, row, col, opts) => lines[row].slice(0, col).endsWith('#中') ? { items: [{ value: '中国', label: '中国' }], prefix: '#中' } : base.getSuggestions(lines, row, col, opts),
      applyCompletion: (lines, row, col, item, prefix) => base.applyCompletion(lines, row, col, item, prefix) }));
    assert.deepEqual((await host.complete('task', '说明\n#中 后文', 5, AbortSignal.timeout(1000))).items[0], { text: '说明\n中国 后文', caret: 5, label: '中国', description: '' });
    host.bind('task', identity, () => []);
    assert.equal(host.catalog('task').providers, true);
    host.bind('task', {}, () => []);
    assert.equal(host.catalog('task').providers, false);
  } finally { host.onModuleDestroy(); }
});

test('stale and aborted completions never return a replacement from the previous runtime', async () => {
  const host = new ExtensionHost(); let done;
  try {
    const commands = () => [{ invocationName: 'later', getArgumentCompletions: () => new Promise(resolve => { done = resolve; }) }];
    host.bind('task', {}, commands);
    const stale = host.complete('task', '/later ', 7, AbortSignal.timeout(1000));
    host.release('task'); done([{ value: 'old', label: 'old' }]); assert.deepEqual(await stale, { items: [] });
    host.bind('task', {}, commands);
    const abort = new AbortController(), pending = host.complete('task', '/later ', 7, abort.signal);
    abort.abort(Error('cancelled')); await assert.rejects(pending, /cancelled/);
  } finally { host.onModuleDestroy(); }
});
