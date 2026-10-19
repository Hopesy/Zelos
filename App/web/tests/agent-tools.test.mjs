import test from 'node:test';
import assert from 'node:assert/strict';
import { agentTools, toolKey, toolStatus } from '../src/lib/agent-tools.ts';
import { conversationTimeline, frameTool } from '../src/lib/message-frames.ts';

const event = (type, data) => ({ type, data: {runId:'run', id:'call', name:'read', ...data} });
const message = (blocks, final = false) => ({type:'message_frame',data:{id:'assistant',runId:'run',role:'assistant',startedAt:200,final,blocks}});
const call = {index:1,type:'toolCall',id:'call',name:'read'};

test('permission is attached to the exact call, and answered/stopped prompts cannot be submitted again', () => {
  const question={id:'q',kind:'permission',tool:'bash',callId:'first',options:['allow']};
  const state={runId:'run',outcome:'waiting',question};
  const events=[event('tool_start',{id:'first',name:'bash'}),event('tool_start',{id:'second',name:'bash'}),{type:'execution',data:state}];
  let tools=agentTools(events,[state]);
  assert.equal(tools.get('run:first').approval.id,'q'); assert.equal(tools.get('run:second').approval,undefined);
  assert.equal(agentTools(events,[]).get('run:first').approval,undefined);
  events.push({type:'question_answer',data:{questionId:'q',answer:'always'}});
  tools=agentTools(events,[state]); assert.equal(tools.get('run:first').approval,undefined); assert.equal(tools.get('run:first').approvalAnswer,'always');
});

test('permission answers never mask ongoing, failed, successful or interrupted executions after replay', () => {
  const state = { runId: 'run', outcome: 'waiting', question: { id: 'q', kind: 'permission', tool: 'bash', callId: 'call' } };
  const events = [event('tool_start', { name: 'bash' }), { type: 'execution', data: state }];
  assert.equal(toolStatus(agentTools(events, [state]).get('run:call'), true).text, '等待许可');
  events.push({ type: 'question_answer', data: { questionId: 'q', answer: '允许本次操作' } });
  const working = agentTools(events, [state]).get('run:call');
  assert.equal(working.approvalAnswer, '允许本次操作');
  assert.equal(toolStatus(working, true).text, '处理中');
  assert.equal(toolStatus(working, false).text, '已中断');
  for (const error of [false, true]) {
    const done = agentTools([...events, event('tool_end', { name: 'bash', error, durationMs: 900, summary: '退出码 ' + (error ? 17 : 0) })]).get('run:call');
    assert.equal(done.approvalAnswer, '允许本次操作');
    assert.equal(done.done.summary, '退出码 ' + (error ? 17 : 0));
    assert.equal(toolStatus(done, false).text, error ? '未完成' : '0.9s');
    assert.equal(toolStatus(done, false).phase, error ? 'failed' : 'completed');
  }
});

test('one inline call retains identity and details through preparation, output and completion', () => {
  const events = [message([{index:0,type:'text',text:'Read first.'}]),event('tool_prepare',{messageId:'assistant'})];
  let tools = agentTools(events), timeline = conversationTimeline([],events,tools);
  assert.equal(timeline.length,1); // preparation precedes the throttled frame update
  assert.equal(timeline[0].frame.blocks[1].id,'call');
  assert.equal(frameTool(timeline[0].frame,call,tools).preparing,true);
  events.push(message([{index:0,type:'text',text:'Read first.'},call],true),event('tool_start',{startedAt:210,input:{text:'{"path":"README.md"}'},args:{path:'README.md'}}),event('tool_update',{output:{text:'line 1'}}));
  tools = agentTools(events); timeline = conversationTimeline([],events,tools);
  assert.equal(timeline.length,1);
  assert.equal(timeline[0].frame.blocks.filter(block=>block.type==='toolCall').length,1);
  const running = frameTool(timeline[0].frame,call,tools);
  assert.equal(running.id,'run:call'); assert.equal(running.preparing,false); assert.equal(running.progress.text,'line 1');
  events.push({id:'change',...event('file_change',{change:{path:'README.md',lines:[]}})},event('tool_end',{output:{text:'line 1\nline 2'},error:false,durationMs:80}));
  tools = agentTools([...events,...events.filter(e=>e.id)]);
  const ended = tools.get('run:call');
  assert.equal(tools.size,1); assert.equal(ended.done.output.text,'line 1\nline 2'); assert.equal(ended.input.text,'{"path":"README.md"}'); assert.equal(ended.messageId,'assistant'); assert.equal(ended.changes.length,1);
});

test('multiple tools stay in message block order and repeated call IDs in another run stay separate', () => {
  const blocks = [{index:0,type:'thinking',text:'Plan'},call,{index:2,type:'text',text:'Then write.'},{index:3,type:'toolCall',id:'write',name:'write'}];
  const events = [message(blocks,true),event('tool_start',{startedAt:220}),event('tool_start',{id:'write',name:'write',startedAt:240}),{type:'message_frame',data:{...message([call],true).data,id:'second',runId:'next',startedAt:400}},event('tool_start',{runId:'next',startedAt:420}),event('tool_end',{runId:'next',error:true,output:{text:'Denied'}})];
  const tools=agentTools(events), entries=conversationTimeline([],events,tools);
  assert.deepEqual(entries.map(entry=>entry.message.id),['assistant','second']);
  assert.deepEqual(entries[0].frame.blocks.map(block=>block.type),['thinking','toolCall','text','toolCall']);
  assert.equal(frameTool(entries[0].frame,call,tools).done,undefined);
  assert.equal(frameTool(entries[1].frame,call,tools).done.error,true);
});

test('legacy unframed tools retain chronological positions and permission/interruption state', () => {
  const messages=[{id:'user',role:'user',content:'Read',created:new Date(100).toISOString()},{id:'answer',role:'assistant',content:'Done',created:new Date(400).toISOString()}];
  const events=[event('tool_start',{startedAt:200}),event('tool_end',{error:true,output:{text:'Permission required'}})];
  const tools=agentTools(events,[{runId:'run',outcome:'waiting',question:{kind:'permission',tool:'read'}}]);
  const entries=conversationTimeline(messages,events,tools);
  assert.deepEqual(entries.map(entry=>entry.message.role),['user','tool','assistant']);
  assert.equal(entries[1].tool.awaitingApproval,true);
  assert.equal(entries[1].tool.done.error,true);
});

test('a frame without execution events shows an unexecuted call with its final parameters', () => {
  const block={...call,input:{text:'{"path":"README.md"}'}};
  const tool=frameTool(message([block],true).data,block,new Map());
  assert.equal(tool.preparing,true); assert.equal(tool.done,undefined); assert.equal(tool.input,block.input);
  assert.equal(tool.id,toolKey('run','call'));
});
