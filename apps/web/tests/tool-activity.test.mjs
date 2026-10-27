import test from 'node:test';
import assert from 'node:assert/strict';
import { toolActivitySummary, fileName } from '../src/lib/tool-activity.ts';
import { plainActivityText, displayFilePath } from '../src/lib/activity-text.ts';
import { toolChanges } from '../src/lib/tool-changes.ts';
import { toolRequestArgs, toolRequestHint } from '../src/lib/tool-detail.ts';

const call = (id, name, args = {}, extra = {}) => ({ id, name, label: name, args, done: {}, ...extra });
test('prose summaries remove Markdown formatting while preserving their readable content', () => {
  assert.equal(plainActivityText('处理了 **报告.docx** 和 `theme.css` 文件'), '处理了 报告.docx 和 theme.css 文件');
  assert.equal(plainActivityText('### 已处理\n- [**报告**](https://example.com/report)\n- ~~旧版~~ *新版*'), '已处理 报告 旧版 新版');
  assert.equal(plainActivityText('处理了 **`__init__.py`** &amp; `C:\\src\\_draft.txt`'), '处理了 __init__.py & C:\\src\\_draft.txt');
  assert.equal(plainActivityText('编辑了**/three.js**'), '编辑了/three.js');
  assert.equal(plainActivityText('查看了**/src/index.ts**，编辑了__theme.css__与~~旧文件~~'), '查看了/src/index.ts，编辑了theme.css与旧文件');
  assert.equal(plainActivityText('处理了***`/three.js`***'), '处理了/three.js');
});
test('inline request previews pair with action labels and preserve raw commands and payloads', () => {
  const command = 'rg --files --glob "**/*.vue"\nprintf "__init__.py"';
  const shell = call('shell', 'bash', { command: 'short…' }, { input: { text: JSON.stringify({ command }) } });
  assert.equal(toolRequestHint(shell), command);
  const read = call('read', 'read', { path: 'src/__init__.py', offset: 12, limit: 20 });
  assert.equal(toolActivitySummary([read], false, { includeTargets: false }), '读取了文件');
  assert.equal(toolRequestHint(read), 'src/__init__.py · offset: 12 · limit: 20');
  assert.equal(toolRequestHint(call('find', 'find', { pattern: '**/*.vue', path: 'src' })), '**/*.vue · src');
  const edit = call('edit', 'edit', { path: '**/three.js**', oldText: '**old code**', newText: '**new code**' });
  assert.equal(toolRequestHint(edit), '/three.js');
  assert.equal(toolRequestArgs(edit).newText, '**new code**');
  assert.equal(toolRequestHint(call('web', 'fetch_content', { url: 'https://example.com/a?x=1' })), 'https://example.com/a?x=1');
});
test('file presentation wrappers are removed without stripping literal path characters', () => {
  assert.equal(displayFilePath('**`C:\\src\\theme.css`**'), 'C:\\src\\theme.css');
  assert.equal(fileName('**src/theme.css**'), 'theme.css');
  assert.equal(fileName('src/**theme.css**'), 'theme.css');
  assert.equal(fileName('[**报告.docx**](/files/report)'), '报告.docx');
  assert.equal(fileName('src/__init__.py'), '__init__.py');
  assert.equal(fileName('src/data_v2[final].json'), 'data_v2[final].json');
  assert.equal(displayFilePath('src/**/*.ts'), 'src/**/*.ts');
  assert.equal(toolActivitySummary([call('read', 'read', { path: '**src/theme.css**' })]), '读取了 theme.css');
});
test('activity summaries describe actions and unique targets across nested calls', () => {
  const read = call('read', 'read', { path: 'src/main.ts' });
  const tools = [call('wrapper', 'codemode', {}, { children: [read, call('read-again', 'read_file', { path: 'src/main.ts' }), call('command', 'powershell')] }), read];
  assert.equal(toolActivitySummary(tools), '读取了 main.ts，运行了命令');
  assert.equal(toolActivitySummary([...tools, call('read-other', 'read', { path: 'test/main.ts' })]), '读取了多个文件，运行了命令');
  assert.equal(toolActivitySummary([call('edit', 'edit', { path: 'C:\\src\\theme.css' })]), '编辑了 theme.css');
});
test('summaries use complete redacted requests and meaningful web targets', () => {
  assert.equal(toolActivitySummary([call('r', 'read', { path: 'short…' }, { input: { text: '{"path":"src/components/Activity.vue"}' } })]), '读取了 Activity.vue');
  assert.equal(toolActivitySummary([call('web', 'fetch_content', { url: 'https://vuejs.org/guide/introduction.html?ref=test#intro' })]), '浏览了 vuejs.org/guide/introduction.html');
  assert.equal(toolActivitySummary([call('web', 'fetch_content', { urls: ['https://vuejs.org', 'https://vite.dev'] })]), '浏览了多个网页');
  assert.equal(toolActivitySummary([call('search', 'web_search', { query: 'Vue 响应式' })]), '搜索了 “Vue 响应式”');
});
test('command summaries distinguish multiple executions across nested wrappers and replays', () => {
  const first=call('a','bash',{command:'echo ready'}),second=call('b','powershell'),third=call('c','workspace_exec');
  const wrapper=call('wrapper','codemode',{}, {children:[first,call('inner','codemode',{}, {children:[second,third]})]});
  assert.equal(toolActivitySummary([first]),'运行了命令');
  assert.equal(toolActivitySummary([wrapper,first,second,wrapper]),'运行了多条命令');
  assert.equal(toolActivitySummary([wrapper],false,{includeTargets:false}),'运行了多条命令');
  assert.equal(toolActivitySummary([first,call('retry','bash',first.args)]),'运行了多条命令');
});
test('multiple commands retain separate outcomes and live states', () => {
  const pairs=extra=>[call('a','bash',{},extra),call('b','powershell',{},extra)];
  assert.equal(toolActivitySummary(pairs({done:undefined}),true),'正在运行多条命令');
  assert.equal(toolActivitySummary(pairs({done:undefined,preparing:true}),true),'准备运行多条命令');
  assert.equal(toolActivitySummary(pairs({done:undefined})),'运行多条命令未完成');
  assert.equal(toolActivitySummary(pairs({done:{error:true}})),'运行多条命令失败');
  assert.equal(toolActivitySummary(pairs({awaitingApproval:true}),true),'等待许可：运行多条命令');
  assert.equal(toolActivitySummary([...pairs({}),call('failed','bash',{}, {done:{error:true}}),call('live','bash',{}, {done:undefined})],true),'运行了多条命令，运行命令失败，正在运行命令');
});
test('pending, interrupted and failed actions are never summarized as successful', () => {
  assert.equal(toolActivitySummary([call('r', 'read', { path: 'a.ts' }, { done: undefined })], true), '正在读取 a.ts');
  assert.equal(toolActivitySummary([call('r', 'read', { path: 'a.ts' }, { done: undefined })]), '读取 a.ts未完成');
  assert.equal(toolActivitySummary([call('r', 'edit', { path: 'a.ts' }, { done: { error: true } })]), '编辑 a.ts失败');
  assert.equal(toolActivitySummary([call('c', 'bash', {}, { awaitingApproval: true, done: { error: true } })], true), '等待许可：运行命令');
  assert.equal(toolActivitySummary([call('w', 'codemode', {}, { done: { error: true }, children: [call('r', 'read', { path: 'a.ts' })] })]), '读取了 a.ts，工具调度失败');
});
test('multi-file edits identify the actual changed files', () => {
  assert.equal(toolActivitySummary([call('e', 'edit', { path: 'a.ts' }, { changes: [{ path: 'a.ts' }, { path: 'b.ts' }] })]), '编辑了多个文件');
  assert.equal(toolActivitySummary([call('plugin', 'mcp__server__inspect', {}, { mcp: { server: 'server', tool: 'inspect' } })]), '已调用 inspect');
  assert.equal(toolActivitySummary([]), '');
});
test('structured diffs retain independent old/new line numbers and take priority over native duplicates', () => {
  const [change] = toolChanges(call('edit', 'edit', { path: 'a.ts' }, {
    changes: [{ path: 'a.ts', kind: 'modified', oldStart: 10, newStart: 12, beforeBytes: 30, afterBytes: 40, lines: [{ kind: 'context', text: 'unchanged' }, { kind: 'remove', text: 'old' }, { kind: 'add', text: 'new' }, { kind: 'add', text: 'extra' }, { kind: 'context', text: 'tail' }] }],
    done: { output: { text: JSON.stringify({ details: { diff: '-1 old\n+1 new' } }) } },
  }));
  assert.equal(change.lines.length, 5);
  assert.deepEqual(change.lines.map(line => [line.oldLine, line.newLine]), [[10, 12], [11, undefined], [undefined, 13], [undefined, 14], [12, 15]]);
  assert.equal(change.added, 2); assert.equal(change.removed, 1);
});
test('native numbered diffs preserve whitespace, context gaps and shifted line numbers', () => {
  const diff = '  1 first\n- 2   old\n+ 2   new\n+ 3   extra\n    ...\n 20 tail';
  const [change] = toolChanges(call('e', 'edit', { path: 'a.ts' }, { done: { output: { text: JSON.stringify({ details: { diff } }) } } }));
  assert.equal(change.lines[2].text, '  new');
  assert.equal(change.lines[4].kind, 'gap');
  assert.deepEqual([change.lines[5].oldLine, change.lines[5].newLine], [20, 21]);
  assert.equal(change.added, 2); assert.equal(change.removed, 1);
});
test('diff previews disclose clipping and never invent a diff from failed edit arguments', () => {
  const diff = Array.from({ length: 501 }, (_, i) => `+${i + 1} text`).join('\n');
  const [change] = toolChanges(call('e', 'edit', { path: 'a.ts' }, { done: { output: { text: JSON.stringify({ details: { diff } }) } } }));
  assert.equal(change.lines.length, 500); assert.equal(change.truncated, true);
  assert.deepEqual(toolChanges(call('failed', 'edit', { path: 'a.ts', oldText: 'old', newText: 'new' }, { done: { error: true, output: { text: 'Could not find old text' } } })), []);
});
