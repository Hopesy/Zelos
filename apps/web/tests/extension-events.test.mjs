import test from 'node:test';
import assert from 'node:assert/strict';
import { extensionNotices } from '../src/lib/extension-events.ts';
import { agentTools, toolIcon } from '../src/lib/agent-tools.ts';
import { previewRevision } from '../src/lib/preview-revision.ts';
import { conversationTimeline } from '../src/lib/message-frames.ts';
test('plugin notices and session status survive idle runs; explicit removal clears status', () => {
  const events = [
    { id: '1', type: 'extension_message', data: { message: '已连接', customType: 'zelos-plugins' } },
    { id: '2', type: 'extension_status', data: { runId: 'old', key: 'task', message: '旧状态' } },
    { id: '3', type: 'extension_status', data: { runId: 'new', key: 'task', message: '处理中' } },
    { id: '4', type: 'extension_draft', data: { text: '插件建议的草稿' } },
  ];
  const live = extensionNotices(events, 'new', true);
  assert.deepEqual(live.map(item => item.message), ['已连接', '插件建议的草稿', '处理中']);
  assert.equal(live[0].settings, true); assert.equal(live[1].draft, '插件建议的草稿');
  assert.equal(extensionNotices(events, 'new', false).length, 3);
  events.push({ id: '5', type: 'extension_status', data: { runId: 'new', key: 'task', message: '' } });
  assert.equal(extensionNotices(events, 'new', true).length, 2);
});
test('resume clears stale errors including legacy cancellation without deleting drafts or event history', () => {
  const events=[
    {type:'execution',data:{runId:'old'}},
    {type:'extension_error',data:{message:'读取失败'}},
    {type:'extension_error',data:{message:'任务已停止'}},
    {type:'extension_draft',data:{text:'保留我的草稿'}},
    {type:'extension_status',data:{runId:'old',key:'work',message:'旧进度'}},
    {type:'state',data:{status:'cancelled'}},
  ];
  assert.deepEqual(extensionNotices(events,'old').map(n=>n.message),['读取失败','保留我的草稿','旧进度']);
  events.push({type:'state',data:{status:'queued'}},{type:'execution',data:{runId:'new'}},{type:'extension_error',data:{runId:'new',message:'当前插件需重新登录'}});
  const snapshot=structuredClone(events);
  assert.deepEqual(extensionNotices(events,'new',true).map(n=>n.message),['保留我的草稿','当前插件需重新登录']);
  assert.deepEqual(events,snapshot);
});
test('a new execution clears unscoped errors even when queued state was omitted', () => {
  const events=[{type:'execution',data:{runId:'a'}},{type:'extension_error',data:{message:'旧错误'}},{type:'execution',data:{runId:'b'}}];
  assert.deepEqual(extensionNotices(events,'b',true),[]);
});
test('MCP warnings update per connector and clear on confirmed recovery, including event replay', () => {
  const notice=(key,message)=>({type:'extension_notice',data:{runId:'run',key,message,level:'warning'}});
  const clear=(key,runId='run')=>({type:'extension_notice',data:{runId,key,resolved:true}});
  const events=[{type:'execution',data:{runId:'run'}},notice('mcp-catalog:cad','CAD 配置变化'),notice('mcp-catalog:pdf','PDF 配置变化')];
  events.push(notice('mcp-catalog:cad','CAD 连接中断'));
  assert.deepEqual(extensionNotices(events,'run',true).map(n=>n.message),['CAD 连接中断','PDF 配置变化']);
  events.push(clear('mcp-catalog:cad','older'));
  assert.equal(extensionNotices(events,'run',true).length,2,'old execution recovery cannot hide a current error');
  events.push(clear('mcp-catalog:cad'));
  assert.deepEqual(extensionNotices(events,'run',true).map(n=>n.message),['PDF 配置变化']);
  events.push(clear('mcp-catalog:pdf'));
  const snapshot=JSON.stringify(events);
  assert.deepEqual(extensionNotices(JSON.parse(snapshot),'run',false),[]);
  assert.equal(JSON.stringify(events),snapshot,'history remains intact');
  events.push(notice('mcp-catalog:cad','CAD 再次失败'));
  assert.deepEqual(extensionNotices(events,'run',true).map(n=>n.message),['CAD 再次失败']);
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
