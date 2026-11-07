import test from 'node:test';
import assert from 'node:assert/strict';
import { automaticTitleEligible, initialConversationTitle, normalizeSessionTitle } from '../dist/session-title.js';
import { resolveScene, sceneExecutionContext } from '../dist/task-scenes.js';

test('automatic naming preserves user names, imported sessions and completed naming', () => {
  const task = {title:'新会话',title_source:'initial'};
  assert.equal(automaticTitleEligible(task,'识别图纸'),true);
  for (const override of [{title_source:'manual'}, {title_source:'generated'}, {source:'import'}, {source:'a2a'}, {assistant_id:'assistant'}])
    assert.equal(automaticTitleEligible({...task,...override},'识别图纸'),false);
  assert.equal(automaticTitleEligible(task,'识别图纸','用户命名'),false);
  assert.equal(automaticTitleEligible({title:'用户命名'},'识别图纸'),false);
  assert.equal(automaticTitleEligible({title:'识别图纸'},'识别图纸'),true);
  assert.equal(initialConversationTitle('很长的模板',{name:'图纸识别',templateTitle:'完整识别'}),'图纸识别 · 完整识别');
  assert.equal(normalizeSessionTitle('“龙湖工程端子排识别”'),'龙湖工程端子排识别');
  for(const value of ['', '解释\n标题', 'x'.repeat(61), '<think>分析</think>'])assert.equal(normalizeSessionTitle(value),null);
});

test('explicit scene chips control automatic loading; headless defaults remain available', () => {
  const selection={id:'drawings',templateId:'recognize'};
  assert.deepEqual(resolveScene(selection).requiredSkills,['extract-terminal-strip-drawings']);
  const skill={kind:'skill',id:'extract-terminal-strip-drawings',name:'extract-terminal-strip-drawings'};
  const pdf={kind:'mcp',id:'pdf',name:'PDF 文档'};
  const selected=resolveScene(selection,[skill,pdf]);
  assert.deepEqual(selected.requiredSkills,['extract-terminal-strip-drawings']);
  assert.deepEqual(selected.connectors,['PDF 文档']);
  assert.deepEqual(selected.resources,[skill,pdf]);
  assert.deepEqual(selected.excludedResources,['CAD 图纸']);
  const removed=resolveScene(selection,[]);
  assert.deepEqual(removed.requiredSkills,[]);
  assert.deepEqual(removed.resources,[]);
  assert.match(sceneExecutionContext(removed,['extract-terminal-strip-drawings']),/用户已从场景输入标签中移除：extract-terminal-strip-drawings、PDF 文档、CAD 图纸/);
  assert.doesNotMatch(sceneExecutionContext(removed,['extract-terminal-strip-drawings']),/必需技能的正文已自动加载/);
});
