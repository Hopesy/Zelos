import test from 'node:test';
import assert from 'node:assert/strict';
import { contextCompactions } from '../src/lib/context-compactions.ts';
import { conversationTurns } from '../src/lib/message-frames.ts';
import { activitySegments, splitReply } from '../src/lib/reply-content.ts';
import { responseExecutions } from '../src/lib/response-execution.ts';

const event = (id, type, data, at) => ({ id, type, data, created: new Date(at).toISOString() });
const recovery = (id, status, at, extra = {}) => event(`${id}-${status}-${at}`, 'agent_recovery', { id, kind: 'compaction', status, runId: 'run', reason: 'threshold', startedAt: 2000, updatedAt: at, messageIds: [], ...extra }, at);
const result = (id, at = 5000, extra = {}) => event(`result-${id}`, 'agent_compaction', { id, runId: 'run', reason: 'threshold', success: true, summary: '保留任务目标与工具结果', tokensBefore: 120000, estimatedTokensAfter: 22000, ...extra }, at);
const frame = (id, at, text, extra = {}) => event(id, 'message_frame', { id, runId: 'run', role: 'assistant', startedAt: at, final: true, blocks: [{ index: 0, type: 'text', text }], ...extra }, at);

test('automatic compaction folds retries and completion into one durable item across reload and SSE replay', () => {
  const events = [recovery('c1', 'running', 2000), recovery('c1', 'waiting', 3000, { retryAt: 4000, attempt: 1, maxAttempts: 2, error: 'temporary' }), recovery('c1', 'running', 4000, { attempt: 1 }), recovery('c1', 'completed', 5000), result('c1')];
  const source = JSON.stringify(events);
  for (const input of [events, JSON.parse(source), [...events, ...events]]) {
    const records = contextCompactions(input);
    assert.equal(records.length, 1); assert.equal(records[0].id, 'run:c1');
    assert.equal(records[0].startedAt, 2000); assert.equal(records[0].finishedAt, 5000);
    assert.equal(records[0].status, 'completed'); assert.equal(records[0].error, undefined);
    assert.equal(records[0].tokensBefore, 120000); assert.equal(records[0].estimatedTokensAfter, 22000);
    assert.equal(records[0].summary, '保留任务目标与工具结果');
  }
  assert.equal(JSON.stringify(events), source, 'audit events remain immutable');
});

test('legacy completion events correlate once while multiple attempts and standalone results stay distinct', () => {
  const legacy = result(undefined); legacy.id = 'legacy-result';
  const second = recovery('c2', 'running', 6000, { startedAt: 6000 });
  const events = [recovery('c1', 'running', 2000), recovery('c1', 'completed', 5000), legacy, second,
    recovery('c2', 'failed', 7000, { startedAt: 6000, error: 'summary failed' }), result('c2', 7000, { success: false, error: 'summary failed' }),
    event('extension-result', 'agent_compaction', { runId: 'run', reason: 'extension', success: true, entryId: 'entry' }, 8000)];
  const records = contextCompactions([...events, ...events]);
  assert.equal(records.length, 3); assert.deepEqual(records.map(record => record.status), ['completed', 'failed', 'completed']);
  assert.equal(records[1].error, 'summary failed'); assert.equal(records[2].entryId, 'entry');
  assert.equal(contextCompactions([legacy])[0].status, 'completed');
});

test('a cancellation, terminal task or new execution stops an unfinished operation without inventing success', () => {
  assert.equal(contextCompactions([recovery('c1', 'running', 2000), result('c1', 3000, { success: false, aborted: true })])[0].status, 'cancelled');
  for (const status of ['cancelled', 'interrupted', 'failed', 'completed', 'blocked']) {
    const records = contextCompactions([recovery('c1', 'running', 2000), event('stop', 'state', { status }, 3000)]);
    assert.equal(records[0].status, 'interrupted'); assert.equal(records[0].finishedAt, 3000);
  }
  const events = [event('exec1', 'execution', { runId: 'run' }, 1000), recovery('c1', 'running', 2000), event('exec2', 'execution', { runId: 'run2' }, 3000), recovery('c2', 'running', 4000, { runId: 'run2', startedAt: 4000 })];
  assert.deepEqual(contextCompactions([...events, ...events]).map(record => record.status), ['interrupted', 'running']);
});

test('compaction is chronological, owns its execution before the first frame, and leaves copied answers intact', () => {
  const execution = event('execution', 'execution', { runId: 'run', phase: 'compacting', compactions: 0 }, 1000);
  const initial = [execution, recovery('c1', 'running', 2000)];
  const [pending] = conversationTurns([], initial);
  assert.equal(pending.runId, 'run'); assert.equal(pending.message.content, '');
  assert.equal(responseExecutions([pending], initial).responses.get(pending.id).state.phase, 'compacting');
  const events = [execution, frame('before', 1500, '开始检查'), recovery('c1', 'running', 2000), result('c1'), frame('answer', 6000, '最终答案', { responsePhase: 'final' })];
  const [turn] = conversationTurns([], events);
  assert.deepEqual(turn.parts.map(part => part.message.id), ['before', 'compaction-run:c1', 'answer']);
  assert.equal(turn.message.content, '开始检查\n\n最终答案');
  const split = splitReply(turn.parts);
  assert.equal(activitySegments(split.process, new Map(), { hideThinking: true })[1].compaction.status, 'completed');
  assert.equal(activitySegments(split.process, new Map(), { attentionOnly: true }).length, 0);
  assert.equal(split.answer[0].message.id, 'answer');
});

test('maintenance after the final response stays after the visible answer, including failure', () => {
  for (const settled of [true, false]) {
    const [turn] = conversationTurns([], [frame('answer', 1000, '已经完成', { responsePhase: 'final' }), recovery('c1', 'running', 2000), result('c1', 5000, { success: false, error: 'summary failed' })]);
    const split = splitReply(turn.parts, settled);
    assert.equal(split.process.length, 0); assert.equal(split.answer[0].message.content, '已经完成');
    assert.equal(split.answer[1].compaction.status, 'failed');
  }
});

test('incremental history updates do not mutate previously rendered records and reset after replacement', () => {
  const events = [recovery('c1', 'running', 2000)], before = contextCompactions(events)[0];
  events.push(event('stop', 'state', { status: 'interrupted' }, 3000));
  assert.equal(contextCompactions(events)[0].status, 'interrupted'); assert.equal(before.status, 'running');
  events.splice(0, events.length, recovery('c2', 'running', 4000, { startedAt: 4000 }));
  assert.deepEqual(contextCompactions(events).map(record => record.id), ['run:c2']);
});

test('native branch summary and its retained completion event render one compaction record', () => {
  const native = frame('native-summary', 5000, '保留任务目标与工具结果', { role: 'custom', customType: '上下文压缩', entryId: 'entry' });
  for (const extra of [{ entryId: 'entry' }, {}]) {
    const [turn] = conversationTurns([], [recovery('c1', 'running', 2000), result('c1', 5000, extra), native]);
    assert.equal(turn.parts.length, 1); assert.ok(turn.parts[0].compaction);
  }
});
