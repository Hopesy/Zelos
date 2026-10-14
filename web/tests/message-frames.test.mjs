import test from 'node:test';
import assert from 'node:assert/strict';
import { activeFrameBlock, conversationTimeline, conversationTurns, messageFrames } from '../src/lib/message-frames.ts';
import { agentTools } from '../src/lib/agent-tools.ts';
import { splitReply, replySegments } from '../src/lib/reply-content.ts';
const frame = (id, startedAt, text, final = false) => ({ type: 'message_frame', data: { id, startedAt, runId: 'run', role: 'assistant', blocks: [{ index: 0, type: 'text', text }], final } });

test('late authoritative frames preserve context projection and recovered image presentation',()=>{
  const events=[{type:'context_projection',data:{entries:[{messageId:'a',entryId:'native-a',status:'omitted'}]}},
    {type:'message_presentation',data:{id:'a',runId:'run',version:2,blocks:[{index:0,type:'image',fileId:'saved-image'}]}},
    {...frame('a',1,'pending'),data:{...frame('a',1,'pending').data,version:1}}];
  assert.equal(messageFrames(events).get('a').contextStatus,'omitted');
  events.push({...frame('a',1,'final',true),data:{...frame('a',1,'final',true).data,version:2}});
  const final=messageFrames(events).get('a');assert.equal(final.entryId,'native-a');assert.equal(final.contextStatus,'omitted');assert.equal(final.blocks[0].fileId,'saved-image');
});

test('reasoning stops streaming when the answer begins, including split presentation fragments', () => {
  const event=frame('reply',200,'');
  event.data.blocks=[{index:0,type:'thinking',text:'Consider the constraints.'}];
  const thinking=replySegments(splitReply(conversationTurns([],[event])[0].parts).process,new Map())[0];
  assert.equal(activeFrameBlock(thinking.frame),0);
  event.data.blocks.push({index:1,type:'text',text:'The answer.'});
  const split=splitReply(conversationTurns([],[event])[0].parts);
  const process=replySegments(split.process,new Map())[0],answer=replySegments(split.answer,new Map())[0];
  assert.equal(process.key,thinking.key);
  assert.equal(process.frame.blocks[0].type,'thinking');
  assert.notEqual(activeFrameBlock(process.frame),process.frame.blocks[0].index);
  assert.equal(activeFrameBlock(answer.frame),answer.frame.blocks[0].index);
  event.data.final=true;
  const completed=splitReply(conversationTurns([],[event])[0].parts);
  assert.equal(activeFrameBlock(replySegments(completed.process,new Map())[0].frame),null);
});
test('SSE replay replaces frames by identity and the final content corrects streamed text', () => {
  const events = [frame('a',200,'draft'),frame('a',200,'final',true)];
  const result = messageFrames([...events,...events]); assert.equal(result.size,1); assert.equal(result.get('a').blocks[0].text,'final');
  const timeline = conversationTimeline([{id:'u',role:'user',content:'question',created:new Date(100).toISOString()},{id:'a',role:'assistant',content:'final',created:new Date(400).toISOString()}],events);
  assert.equal(timeline.length,2); assert.equal(timeline[1].persisted,true); assert.equal(timeline[1].frame.final,true);
});

test('incremental frames detect a missing update and recover from an authoritative snapshot', () => {
  const initial=frame('live',100,'A');initial.data.version=1;
  const patch=(version,baseVersion,append)=>({type:'message_patch',data:{...initial.data,version,baseVersion,blocks:[{index:0,type:'text',append}]}});
  const events=[initial,patch(2,1,'B')];
  assert.equal(messageFrames(events).get('live').blocks[0].text,'AB');
  events.push(patch(4,3,'D'));assert.equal(messageFrames(events).get('live').recovering,true);
  assert.equal(messageFrames(events).get('live').blocks[0].text,'AB');
  events.push({type:'message_frame',data:{...initial.data,version:5,final:true,blocks:[{index:0,type:'text',text:'ABCD'}]}});
  const recovered=messageFrames(events).get('live');assert.equal(recovered.blocks[0].text,'ABCD');assert.ok(!recovered.recovering);
  assert.equal(messageFrames([...events,...events]).get('live').blocks[0].text,'ABCD');
});
test('reasoning-only and visible custom frames remain in chronological order without fabricated business messages', () => {
  const events = [frame('a',200,'',true),{...frame('custom',250,'notice',true),data:{...frame('custom',250,'notice',true).data,role:'custom',customType:'Notice'}}];
  events[0].data.blocks = [{index:0,type:'thinking',text:'Provider content'}];
  const timeline = conversationTimeline([{id:'u',role:'user',content:'question',created:new Date(100).toISOString()},{id:'u2',role:'user',content:'next',created:new Date(300).toISOString()}],events);
  assert.deepEqual(timeline.map(item=>item.message.id),['u','a','custom','u2']); assert.equal(timeline[1].persisted,false); assert.equal(timeline[1].message.content,'');
});

test('tool-loop frames form one reply with ordered parts and one persisted replay target', () => {
  const question = {id:'u',role:'user',content:'question',created:new Date(100).toISOString()};
  const opening = frame('a',200,'First read the file.',true);
  opening.data.blocks.push({index:1,type:'toolCall',id:'read',name:'read'});
  const events = [opening, frame('b',300,'Now check the build.',true), frame('c',400,'All checks passed.')];
  const live = conversationTurns([question], events);
  assert.equal(live.length,2);
  assert.deepEqual(live[1].parts.map(part=>part.message.id),['a','b','c']);
  assert.equal(live[1].frame.final,false);
  assert.equal(live[1].persisted,false);
  assert.equal(live[1].message.content,'First read the file.\n\nNow check the build.\n\nAll checks passed.');
  const completed = conversationTurns([question,{id:'c',role:'assistant',content:'All checks passed.',created:new Date(500).toISOString()}], [...events,frame('c',400,'All checks passed.',true)]);
  assert.equal(completed[1].id,live[1].id);
  assert.equal(completed[1].message.id,'c');
  assert.equal(completed[1].persisted,true);
  assert.equal(completed[1].frame.final,true);
  assert.deepEqual(completed[1].parts.map(part=>part.message.id),['a','b','c']);
  assert.equal(opening.data.blocks.length,2);
});

test('only new user input separates replies; notices and resumed runs remain in the same answer', () => {
  const events = [frame('a',200,'First'),frame('b',400,'Second'),frame('c',500,'Resumed')];
  events[2].data.runId = 'resumed';
  events.push({...frame('notice',600,'Extension'),data:{...frame('notice',600,'Extension').data,role:'custom',customType:'Notice'}},frame('d',700,'After notice'));
  const turns = conversationTurns([{id:'u',role:'user',content:'Follow up',created:new Date(300).toISOString()}],events);
  assert.deepEqual(turns.map(turn=>turn.parts.map(part=>part.message.id)),[['a'],['u'],['b','c','notice','d']]);
  assert.equal(turns[2].runId,'run');
  assert.deepEqual(turns[2].runIds,['run','resumed']);
  assert.equal(turns[2].parts[2].message.role,'custom');
});

test('permission approval preserves one reply identity across repeated execution runs and replay', () => {
  const messages = [{id:'u',role:'user',content:'Run checks',created:new Date(100).toISOString()}];
  const request = frame('request',200,'Checking the project.',true);
  request.data.blocks.push({index:1,type:'toolCall',id:'check',name:'bash'});
  const events = [request,
    {type:'tool_start',data:{id:'check',messageId:'request',runId:'run',name:'bash',startedAt:201}},
    {type:'execution',data:{runId:'run',outcome:'waiting',question:{id:'permission',kind:'permission',tool:'bash',callId:'check'}}},
  ];
  const waiting = conversationTurns(messages,events,agentTools(events));
  events.push({type:'question_answer',data:{questionId:'permission',answer:'允许本次操作'}});
  const resumed = frame('resumed',300,'Permission received.'); resumed.data.runId='run-2';
  events.push(resumed,{type:'tool_start',data:{id:'check',messageId:'resumed',runId:'run-2',name:'bash',startedAt:301}});
  const live = conversationTurns(messages,events,agentTools(events));
  assert.equal(live.length,2); assert.equal(live[1].id,waiting[1].id); assert.equal(live[1].runId,'run-2');
  assert.equal(live[1].frame.final,false);
  assert.deepEqual(live[1].parts.map(part=>part.message.id),['request','resumed']);
  const completed = frame('done',400,'Checks passed.',true); completed.data.runId='run-3';
  events.push(completed);
  messages.push({id:'done',role:'assistant',content:'Checks passed.',created:new Date(500).toISOString()});
  const reloaded = conversationTurns(messages,[...events,...events],agentTools(events));
  assert.equal(reloaded.length,2); assert.equal(reloaded[1].id,waiting[1].id);
  assert.equal(reloaded[1].message.id,'done'); assert.equal(reloaded[1].persisted,true);
  assert.equal(reloaded[1].message.content,'Checking the project.\n\nPermission received.\n\nChecks passed.');
  assert.equal(reloaded[1].parts[0].frame.runId,'run');
  assert.equal(reloaded[1].parts[1].frame.runId,'run-2');
});

test('internal bookkeeping stays out of replies without losing actual tool details or text', () => {
  const first = frame('plan',200,'',true);
  first.data.blocks = [{index:0,type:'toolCall',id:'plan',name:'update_plan'}];
  const answer = frame('answer',300,'The result.',true);
  answer.data.blocks.push({index:1,type:'toolCall',id:'read',name:'read'},{index:2,type:'toolCall',id:'check',name:'finish_task'});
  const events = [first,answer,
    {type:'tool_start',data:{id:'plan',runId:'run',messageId:'plan',name:'update_plan',startedAt:200}},
    {type:'tool_start',data:{id:'state',runId:'run',messageId:'answer',name:'get_task_state',startedAt:301}},
    {type:'tool_end',data:{id:'plan',runId:'run',name:'update_plan',error:true,output:{text:'Missing evidence'}}},
  ];
  const tools = agentTools(events), turns = conversationTurns([],events,tools);
  assert.equal(turns.length,1);
  assert.equal(turns[0].id,'plan');
  assert.deepEqual(turns[0].parts.map(part=>part.message.id),['answer']);
  assert.deepEqual(turns[0].parts[0].frame.blocks.map(block=>block.type),['text','toolCall']);
  assert.equal(turns[0].parts[0].frame.blocks[1].name,'read');
  assert.equal(turns[0].message.content,'The result.');
  assert.equal(tools.get('run:plan').done.output.text,'Missing evidence');
  assert.equal(first.data.blocks.length,1);
  assert.equal(conversationTurns([], [first], agentTools(events.slice(2,3))).length,0);
});

test('legacy tools are part of a single reply and repeated event replays do not duplicate parts', () => {
  const messages = [{id:'u',role:'user',content:'Question',created:new Date(100).toISOString()},{id:'a',role:'assistant',content:'Done',created:new Date(400).toISOString()}];
  const events = [{type:'tool_start',data:{id:'read',runId:'run',name:'read',startedAt:200}},{type:'tool_start',data:{id:'plan',runId:'run',name:'update_plan',startedAt:250}}];
  const turns = conversationTurns(messages,events,agentTools(events));
  assert.equal(turns.length,2);
  assert.deepEqual(turns[1].parts.map(part=>part.message.role),['tool','assistant']);
  assert.equal(turns[1].message.id,'a');
  assert.equal(turns[1].message.content,'Done');
  const streamed = [frame('one',500,'Draft'),frame('one',500,'Final',true),frame('two',600,'Next',true)];
  const replayed = conversationTurns([], [...streamed,...streamed]);
  assert.deepEqual(replayed[0].parts.map(part=>part.message.id),['one','two']);
  assert.equal(replayed[0].message.content,'Final\n\nNext');
});

test('empty live replies and incomplete frames remain visible after internal tools are folded away', () => {
  const live = frame('live',200,''); live.data.blocks = [];
  assert.equal(conversationTurns([], [live]).length,1);
  const stopped = frame('stopped',300,'',true);
  Object.assign(stopped.data,{incomplete:true,stopReason:'aborted',blocks:[{index:0,type:'toolCall',id:'plan',name:'update_plan'}]});
  const turns = conversationTurns([], [stopped]);
  assert.equal(turns.length,1);
  assert.equal(turns[0].parts[0].frame.incomplete,true);
  assert.deepEqual(turns[0].parts[0].frame.blocks,[]);
});

test('persisted full answers remain copyable when loading older truncated presentation frames', () => {
  const old=frame('answer',200,'',true);old.data.truncated=true;
  old.data.blocks=[{index:0,type:'thinking',text:'long reasoning'},{index:1,type:'text',text:'',truncated:true}];
  const turn=conversationTurns([{id:'answer',role:'assistant',content:'Full saved answer',created:new Date(200).toISOString()}],[old])[0];
  assert.equal(turn.message.content,'Full saved answer');
  const split=splitReply(turn.parts);assert.equal(split.answer[0].frame.blocks[0].text,'Full saved answer');
  assert.equal(split.process[0].frame.blocks[0].type,'thinking');
});

test('persisted final text restores empty and truncated frames while retaining image blocks and source data', () => {
  for (const blocks of [[],[{index:0,type:'text',text:'Partial',truncated:true}],[{index:0,type:'thinking',text:'Reasoning'},{index:1,type:'text',text:'Partial',truncated:true},{index:2,type:'image',fileId:'image'},{index:3,type:'text',text:' tail'}]]) {
    const part={message:{id:'saved',role:'assistant',content:'Complete saved answer'},persisted:true,time:1,frame:{id:'saved',runId:'r',startedAt:1,role:'assistant',final:true,truncated:true,blocks}};
    const source=structuredClone(part),split=splitReply([part]);
    assert.equal(split.answer[0].frame.blocks.filter(block=>block.type==='text').map(block=>block.text).join(''),'Complete saved answer');
    assert.deepEqual(split.answer[0].frame.blocks.filter(block=>block.type==='image'),blocks.filter(block=>block.type==='image'));
    assert.deepEqual(part,source);
  }
});

test('final images and deliberate presentation text are preserved instead of replaced by raw saved content', () => {
  const blocks=[{index:0,type:'text',text:'Presented answer'},{index:1,type:'image',fileId:'image'}];
  const part={message:{id:'saved',role:'assistant',content:'Raw provider content'},persisted:true,time:1,frame:{id:'saved',runId:'r',startedAt:1,role:'assistant',final:true,blocks,presentation:{version:1,blocks}}};
  assert.deepEqual(splitReply([part]).answer[0].frame.blocks,blocks);
  const imageOnly={...part,message:{...part.message,content:''},frame:{...part.frame,blocks:[blocks[1]]}};
  assert.deepEqual(splitReply([imageOnly]).answer[0].frame.blocks,[blocks[1]]);
});

test('consecutive tool calls share a stable group, while commentary and the final answer retain their order', () => {
  const one=frame('one',200,'Reading',true);one.data.blocks.push({index:1,type:'toolCall',id:'a',name:'read'});
  const two=frame('two',300,'',true);two.data.blocks=[{index:0,type:'toolCall',id:'b',name:'read'}];
  const final=frame('final',400,'Delivered',true);
  const turn=conversationTurns([], [one,two,final])[0], split=splitReply(turn.parts), segments=replySegments(split.process,new Map());
  assert.equal(segments[1].tools.length,2);assert.equal(segments[0].frame.blocks[0].text,'Reading');assert.equal(split.answer[0].frame.blocks[0].text,'Delivered');
});

test('persisted extension notices do not split a reply or become its final answer', () => {
  const events=[frame('a',100,'Start'),{...frame('notice',200,'Extension'),data:{...frame('notice',200,'Extension').data,role:'custom'}},frame('end',300,'Answer')];
  const saved=[{id:'notice',role:'custom',content:'Extension',created:new Date(200).toISOString()}];
  const turns=conversationTurns(saved,events);
  assert.equal(turns.length,1);assert.equal(turns[0].message.role,'assistant');
  assert.equal(splitReply(turns[0].parts).answer[0].message.id,'end');
  assert.equal(splitReply(turns[0].parts.slice(0,2)).answer.length,0);
});
