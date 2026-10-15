import test from 'node:test';
import assert from 'node:assert/strict';
import {subtaskGroups,subtaskProgress,subtaskLabel,sortedSubtasks} from '../src/lib/subtask-progress.ts';
import {activityItem,mergeActivity} from '../src/lib/subtask-activity.ts';
const child=(id,status,extra={})=>({id,title:id,status,parent_tool_call_id:'current',permission_mode:'full',...extra});
test('batch progress distinguishes waiting, stopped and failed tasks from completed work',()=>{
  const items=[child('old','cancelled',{parent_tool_call_id:'old'}),child('a','completed'),child('b','running'),child('c','running',{question:{kind:'permission'}}),child('d','queued'),child('e','failed')];
  const source=structuredClone(items),groups=subtaskGroups(items);
  assert.deepEqual(groups.map(g=>[g.id,g.active]),[['old',false],['current',true]]);
  assert.deepEqual(subtaskProgress(groups[1].items),{total:5,completed:1,running:1,queued:1,coordinating:0,waiting:1,failed:1,stopped:0});
  assert.equal(subtaskLabel(items[3]),'等待授权');
  assert.equal(subtaskLabel(child('x','running',{phase:'compacting'})),'整理上下文');
  assert.equal(subtaskLabel(child('retry','queued',{project_recovery:{status:'waiting',attempt:1,maxAttempts:2}})),'等待断点续跑（1/2）');
  assert.equal(subtaskLabel(child('recovered','running',{project_recovery:{status:'running',attempt:1,maxAttempts:2}})),'执行中');
  assert.equal(subtaskLabel(child('x','cancelled',{question:{kind:'permission'}})),'已停止','stale question cannot resurrect a stopped task');
  assert.deepEqual(items,source);
});

test('running work sorts first across batches without changing the dispatch order',()=>{
  const items=[child('done','completed'),child('queued','queued'),child('run1','running'),child('question','waiting'),child('run2','running',{parent_tool_call_id:'next'})];
  assert.deepEqual(sortedSubtasks(items).map(item=>item.id),['run1','run2','question','queued','done']);
  assert.equal(items[0].id,'done');
});

test('activity patches and tool completions retain safe arguments while omitting output text',()=>{
  const events=[
    {id:'1',type:'message_frame',runId:'r',messageId:'m',block:0,kind:'thinking'},
    {id:'2',type:'message_patch',runId:'r',messageId:'m',block:0,kind:'thinking'},
    {id:'3',type:'tool_prepare',runId:'r',callId:'call',name:'read'},
    {id:'4',type:'tool_start',runId:'r',callId:'call',name:'read',args:{path:'README.md'}},
    {id:'5',type:'tool_end',runId:'r',callId:'call',name:'read',output:{text:'PRIVATE_OUTPUT'}},
    {id:'6',type:'message_patch',runId:'r',messageId:'next',block:0,kind:'thinking'},
  ];
  const items=mergeActivity(mergeActivity([],events.slice(0,4)),events.slice(4));
  assert.equal(items.length,3);assert.equal(items[0].active,false);assert.equal(items[1].text,'已执行 读取文件 工具');
  assert.equal(items[1].icon,'FileText');assert.equal(items[2].liveText,'正在思考');
  assert.match(JSON.stringify(items),/README\.md/);
  assert.doesNotMatch(JSON.stringify(items),/PRIVATE_OUTPUT/);
  assert.equal(items[1].argsText,'{"path":"README.md"}');
  assert.equal(activityItem({id:'7',type:'tool_start',name:'mcp__cad__read',label:'**查看图纸**'}).liveText,'正在执行 查看图纸 工具');
  const retry={id:'8',type:'execution',runId:'r',phase:'retrying'};
  assert.equal(mergeActivity([],[retry,{...retry,id:'9'}]).length,1);
  assert.equal(mergeActivity([],[retry,events[5],{...retry,id:'10'}]).length,3);
});

test('agent questions and replacement attempts retain accurate sidebar progress',()=>{
  const items=[child('first','failed',{superseded_by:'retry'}),child('retry','running',{retry_of:'first'}),
    child('question','waiting',{phase:'coordinating'}),child('done','completed')];
  assert.deepEqual(subtaskProgress(items),{total:3,completed:1,running:1,queued:0,coordinating:1,waiting:0,failed:0,stopped:0});
  assert.equal(subtaskLabel(items[0]),'已创建补跑任务');
  assert.equal(subtaskLabel(items[2]),'等待主任务答复');
});
