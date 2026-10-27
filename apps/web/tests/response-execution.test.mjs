import test from 'node:test';
import assert from 'node:assert/strict';
import { responseExecutions } from '../src/lib/response-execution.ts';
import { responseDuration } from '../src/lib/response-timing.ts';

const event = (type, data, at = 1000) => ({ type, data, created: new Date(at).toISOString() });
const status = (status, at) => event('state', { status }, at);
const state = (runId, overrides = {}) => ({ runId, startedAt: 1000, phase: 'completed', turns: 2, tools: 3, tokens: 1200, retryCount: 0, compactions: 0, policy: {}, steps: [], ...overrides });
const turn = (id, runIds) => ({ id, message: { id, role: 'assistant', content: 'Answer' }, runIds, runId: runIds.at(-1), parts: [{ message: { id, role: 'assistant', content: 'Answer' } }] });

test('host publication replaces the stale check in the same run and preserves execution duration',()=>{
  const old=state('run',{phase:'blocked',outcome:'blocked',checks:[{label:'标准目录',passed:false,evidence:'待生成'}]});
  const fresh={...old,phase:'completed',outcome:'completed',checks:[{label:'标准目录',passed:true,evidence:'宿主已发布'}]};
  const events=[status('running',1000),event('execution',old),status('blocked',3000),event('execution',fresh,9000),event('state',{status:'completed',source:'project_output'},9000)];
  for(const latest of [undefined,fresh]){
    const result=responseExecutions([turn('answer',['run'])],events,latest).responses.get('answer');
    assert.equal(result.state.checks.filter(check=>!check.passed).length,0);assert.equal(result.runs.length,1);
    assert.equal(responseDuration(result.timing,10000),2000);assert.equal(result.timing.status,'completed');
  }
});

test('approval resumes accumulate latest snapshots once, including a run without visible frames', () => {
  const first = state('first', { checks: [{ label: 'old check', passed: true, evidence: '' }] });
  const second = state('second', { tokens: 2400, retryCount: 1, compactions: 1 });
  const events = [status('queued', 1000), event('execution', state('first', { tokens: 30, tools: 0 })), event('execution', first), status('waiting', 3000), event('question_answer', {}), status('queued', 8000), event('execution', second), event('execution', second), status('completed', 13000)];
  const result = responseExecutions([turn('answer', ['second'])], events, second);
  const summary = result.responses.get('answer');
  assert.deepEqual(summary.usage, { turns: 4, tools: 6, tokens: 3600, retryCount: 1, compactions: 1 });
  assert.deepEqual(summary.runs, [first, second]);
  assert.equal(summary.state, second);
  assert.equal(summary.state.checks, undefined, 'earlier successful checks must not verify a later run');
  assert.equal(responseDuration(summary.timing, 99000), 12000);
  assert.equal(result.pending, undefined);
});

test('follow-up answers retain separate totals and internal records while new snapshots stream', () => {
  const first = state('first'), second = state('second', { tokens: 800 });
  const events = [status('queued', 1000), event('execution', first), status('completed', 6000), status('queued', 10000), event('execution', second)];
  const internal = { id: 'first:plan', runId: 'first', name: 'update_plan', label: 'Plan' };
  const visible = { id: 'second:read', runId: 'second', name: 'read', label: 'Read' };
  const tools = new Map([[internal.id, internal], [visible.id, visible]]);
  const result = responseExecutions([turn('old', ['first']), turn('new', ['second'])], events, { ...second, tokens: 900 }, tools);
  assert.equal(result.responses.get('old').usage.tokens, 1200);
  assert.equal(result.responses.get('new').usage.tokens, 900);
  assert.equal(responseDuration(result.responses.get('old').timing, 15000), 5000);
  assert.equal(responseDuration(result.responses.get('new').timing, 15000), 5000);
  assert.deepEqual(result.responses.get('old').internalTools, [internal]);
  assert.deepEqual(result.responses.get('new').internalTools, []);
});

test('before the first token, pending details preserve queued and failed execution information', () => {
  const old = state('old');
  const events = [status('queued', 1000), event('execution', old), status('completed', 6000), status('queued', 10000)];
  let result = responseExecutions([turn('answer', ['old'])], events, old);
  assert.equal(result.pending.timing.status, 'queued');
  assert.equal(result.pending.runs.length, 0);
  assert.equal(result.responses.get('answer').timing.status, 'completed');
  const failed = state('failed', { phase: 'failed', summary: 'Connection failed' });
  events.push(event('execution', failed), status('failed', 12000));
  result = responseExecutions([turn('answer', ['old'])], events, failed);
  assert.equal(result.pending.state, failed);
  assert.equal(responseDuration(result.pending.timing, 30000), 2000);
});

test('legacy persisted answers without frames use assistant event ownership', () => {
  const first = state('first'), second = state('second');
  const events = [status('queued', 1000), event('execution', first), event('assistant', { messageId: 'answer1' }), status('completed', 2000), status('queued', 3000), event('execution', second), event('assistant', { messageId: 'answer2' }), status('completed', 4000)];
  const result = responseExecutions([turn('answer1', []), turn('answer2', [])], events, second);
  assert.equal(result.responses.get('answer1').state, first);
  assert.equal(result.responses.get('answer2').state, second);
  assert.equal(result.pending, undefined);
});

test('skill names deduplicate across resumed runs and reviews combine only the same document revision', () => {
  const first = state('first'), second = state('second');
  const skill = { name: 'documents', path: '/skills/documents', checksum: 'old', files: 3, manualOnly: false };
  const page = (runId, page, sha256 = 'same') => event('artifact_review', { runId, source: 'report.pdf', totalPages: 3, renderedPages: [page], files: [{ id: 'page' + page, name: 'Page ' + page }], passed: true, sha256 });
  const events = [status('queued', 1000), event('execution', first), event('skills_ready', { runId: 'first', skills: [skill] }), page('first', 1), status('waiting', 2000), event('question_answer', {}), status('queued', 3000), event('execution', second), event('skills_ready', { runId: 'second', skills: [{ ...skill, checksum: 'new' }] }), page('second', 2)];
  const read = () => responseExecutions([turn('answer', ['first', 'second'])], events, second).responses.get('answer');
  assert.equal(read().skillResources.length, 1);
  assert.equal(read().skillResources[0].checksum, 'new');
  assert.deepEqual(read().documentReviews[0].renderedPages, [1, 2]);
  assert.deepEqual(read().documentReviews[0].files.map(file => file.id), ['page1', 'page2']);
  events.push(page('second', 3, 'changed'));
  assert.deepEqual(read().documentReviews[0].renderedPages, [3]);
  events.push(event('artifact_review', { runId: 'second', source: 'report.pdf', passed: false, error: 'Render failed' }));
  assert.equal(read().documentReviews[0].passed, false);
  assert.equal(read().documentReviews[0].error, 'Render failed');
  assert.equal(events.find(event => event.type === 'artifact_review').data.renderedPages.length, 1, 'source events remain immutable');
});
