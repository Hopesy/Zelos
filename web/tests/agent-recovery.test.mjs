import test from 'node:test';
import assert from 'node:assert/strict';
import { recoveryLabel } from '../src/lib/agent-recovery.ts';
import { messageFrames, conversationTurns } from '../src/lib/message-frames.ts';
import { splitReply } from '../src/lib/reply-content.ts';
const recovery = { id: 'recovery', kind: 'retry', status: 'waiting', startedAt: 1000, updatedAt: 1000, retryAt: 3000, attempt: 1, maxAttempts: 2, messageIds: ['failed'] };
test('recovery countdown uses persisted deadlines and never stays animated after stop', () => {
  assert.match(recoveryLabel(recovery, 1500, true), /2 秒后重试/);
  assert.match(recoveryLabel(recovery, 3200, true), /正在重新连接/);
  assert.match(recoveryLabel(recovery, 1500, false), /已停止/);
  assert.equal(recoveryLabel({...recovery, status:'completed'}, 4000, false), '连接已恢复');
  assert.match(recoveryLabel({...recovery, kind:'compaction'}, 1500, true), /摘要请求暂时失败/);
  assert.match(recoveryLabel({...recovery, kind:'branch'}, 1500, true), /分支摘要请求暂时失败/);
  assert.equal(recoveryLabel({...recovery, kind:'branch', status:'completed'}, 4000, false), '分支摘要已生成');
  assert.equal(recoveryLabel({...recovery, kind:'branch', status:'running'}, 4000, false), '分支摘要已停止');
});
test('recovery keeps partial attempts in process history but excludes them from the final copied answer, including reload', () => {
  const frame = (id, text, at, reason = 'stop') => ({type:'message_frame', data:{id, runId:'run', startedAt:at, role:'assistant', blocks:[{index:0,type:'text',text}], final:true, stopReason:reason, incomplete:reason==='error'}});
  const events = [frame('failed','PARTIAL_DO_NOT_COPY',1000,'error'), {type:'agent_recovery',data:{...recovery,runId:'run'}}];
  assert.equal(messageFrames(events).get('failed').retryStatus, 'waiting');
  events.push(frame('success','COMPLETE_ANSWER',4000),{type:'agent_recovery',data:{...recovery,runId:'run',status:'completed'}});
  for (const input of [events, JSON.parse(JSON.stringify(events))]) {
    const frames = messageFrames(input); assert.equal(frames.get('failed').retryStatus, 'completed');
    const [turn] = conversationTurns([], input); assert.equal(turn.message.content, 'COMPLETE_ANSWER');
    const {process,answer} = splitReply(turn.parts); assert.equal(process[0].frame.blocks[0].text, 'PARTIAL_DO_NOT_COPY'); assert.equal(answer[0].frame.blocks[0].text, 'COMPLETE_ANSWER');
  }
});
