import test from 'node:test';
import assert from 'node:assert/strict';
import { completionToken, commandInvocation, commandMatches, composerCommands } from '../src/lib/composer-commands.ts';
test('completion tokens preserve cursor suffixes, quoted paths and ordinary email text', () => {
  assert.equal(completionToken('mail@example.com', 16), null);
  assert.equal(completionToken('mail @docs/file suffix', 12), null);
  assert.deepEqual(completionToken('阅读 @"docs/说明 文档" 然后检查', 15), { kind: 'file', query: 'docs/说明 文档', start: 3, end: 16 });
  assert.deepEqual(completionToken('/thi', 4), { kind: 'command', query: 'thi', start: 0, end: 4 });
  assert.equal(completionToken('text /thinking', 14), null);
  assert.equal(completionToken('/thinking high', 14), null);
  assert.deepEqual(commandInvocation('/compact 保留接口\n和测试要求'), { name: 'compact', args: '保留接口\n和测试要求' });
  assert.equal(commandInvocation('//a'), null);
  assert.equal(commandMatches(composerCommands, '模型')[0].name, 'model');
});
