import test from 'node:test';
import assert from 'node:assert/strict';
import { extensionNotices } from '../src/lib/extension-events.ts';
import { agentTools, toolIcon } from '../src/lib/agent-tools.ts';
import { previewRevision } from '../src/lib/preview-revision.ts';
import { conversationTimeline } from '../src/lib/message-frames.ts';
test('plugin notices retain messages while working status clears and draft changes require user action', () => {
  const events = [
    { id: '1', type: 'extension_message', data: { message: '已连接', customType: 'zelos-plugins' } },
    { id: '2', type: 'extension_status', data: { runId: 'old', key: 'task', message: '旧状态' } },
    { id: '3', type: 'extension_status', data: { runId: 'new', key: 'task', message: '处理中' } },
    { id: '4', type: 'extension_draft', data: { text: '插件建议的草稿' } },
  ];
  const live = extensionNotices(events, 'new', true);
  assert.deepEqual(live.map(item => item.message), ['已连接', '插件建议的草稿', '处理中']);
  assert.equal(live[0].settings, true); assert.equal(live[1].draft, '插件建议的草稿');
  assert.equal(extensionNotices(events, 'new', false).length, 2);
  events.push({ id: '5', type: 'extension_status', data: { runId: 'new', key: 'task', message: '' } });
  assert.equal(extensionNotices(events, 'new', true).length, 2);
});

test('nested tools retain one owning row, child permissions and changes, including after reload', () => {
  const events = [
    { type: 'message_frame', data: { id: 'message', runId: 'run', startedAt: 1, role: 'assistant', final: true, blocks: [{ index: 0, type: 'toolCall', id: 'script', name: 'codemode' }] } },
    { type: 'tool_start', data: { id: 'script', runId: 'run', name: 'codemode', startedAt: 2 } },
    { type: 'tool_start', data: { id: 'script/1', parentToolCallId: 'script', runId: 'run', name: 'write_file', startedAt: 3 } },
    { type: 'file_change', data: { id: 'script/1', runId: 'run', change: { path: 'index.html' } } },
  ];
  const question = { id: 'permission', kind: 'permission', callId: 'script/1', tool: 'write_file' };
  const tools = agentTools(events, [{ runId: 'run', outcome: 'waiting', question }]);
  const parent = tools.get('run:script');
  assert.equal(parent.children.length, 1); assert.equal(parent.children[0].approval.id, 'permission');
  assert.equal(parent.children[0].changes[0].path, 'index.html');
  assert.equal(conversationTimeline([], events, tools).length, 1, 'a child never becomes another assistant or orphan row');
  events.push({ type: 'tool_end', data: { id: 'script/1', runId: 'run', name: 'write_file', error: true } });
  const restored = agentTools(JSON.parse(JSON.stringify(events)));
  assert.equal(restored.get('run:script').children[0].done.error, true);
  assert.equal(toolIcon('codemode'), 'Code2');
});
test('native MCP records retain their friendly name, server, permission and preview invalidation', () => {
  const name = 'mcp__z_server__write_report';
  const question = { id: 'question', kind: 'permission', tool: 'mcp_call', callId: 'call', options: [] };
  const state = { runId: 'run', outcome: 'waiting', question };
  const events = [
    { id: '1', type: 'tool_prepare', data: { id: 'call', runId: 'run', name } },
    { id: '2', type: 'tool_start', data: { id: 'call', runId: 'run', name, label: '写入报告', mcp: { server: '文档服务', tool: 'write_report' } } },
    { id: '3', type: 'execution', data: state },
  ];
  assert.equal(agentTools(events, [state]).get('run:call').approval.id, 'question');
  events.push({ id: '4', type: 'tool_end', data: { id: 'call', runId: 'run', name } });
  const tool = agentTools(events).get('run:call');
  assert.equal(tool.label, '写入报告'); assert.equal(tool.mcp.server, '文档服务');
  assert.equal(toolIcon(name), 'Plug'); assert.equal(toolIcon('tool_search'), 'Search');
  assert.equal(previewRevision(events), '4');
});
