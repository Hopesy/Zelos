import test from 'node:test';
import assert from 'node:assert/strict';
import { responseTimings, responseDuration, formatResponseDuration } from '../src/lib/response-timing.ts';

const event = (type, at, data) => ({ type, created: new Date(at).toISOString(), data });
const state = (status, at) => event('state', at, { status });
const run = (runId, at) => event('execution', at, { runId, startedAt: at });

test('total starts at submission, includes queueing, and freezes at the terminal event', () => {
  const events = [state('queued', 1000), state('running', 4000), run('first', 4100)];
  assert.equal(responseDuration(responseTimings(events).current, 8500), 7500);
  events.push(state('completed', 10000));
  assert.equal(responseDuration(responseTimings(events).current, 500000), 9000);
  assert.equal(responseDuration(responseTimings(JSON.parse(JSON.stringify(events))).current, 900000), 9000);
});

test('approval waits and resumed execution runs belong to one answer', () => {
  const events = [state('queued', 1000), run('first', 2000), state('waiting', 3000)];
  assert.equal(responseDuration(responseTimings(events).current, 7000), 6000);
  events.push(event('question_answer', 8000, {}), state('queued', 8000), state('running', 9000), run('second', 9100), state('completed', 13000));
  const timings = responseTimings(events);
  assert.equal(responseDuration(timings.current, 99000), 12000);
  assert.equal(timings.runs.get('first'), timings.runs.get('second'));
});

test('a new user request has its own total and history retains the preceding answer', () => {
  const events = [state('queued', 1000), run('old', 2000), state('completed', 6000), state('queued', 20000), run('new', 21000)];
  const timings = responseTimings(events);
  assert.equal(responseDuration(timings.runs.get('old'), 25000), 5000);
  assert.equal(responseDuration(timings.current, 25000), 5000);
  assert.notEqual(timings.runs.get('old'), timings.current);
});

test('cancellation, failure and interruption freeze totals; explicit resume continues them', () => {
  for (const status of ['cancelled', 'failed', 'interrupted', 'blocked']) {
    const events = [state('queued', 1000), run('first', 2000), state(status, 6000)];
    assert.equal(responseDuration(responseTimings(events).current, 20000), 5000);
    events.push(event('resume', 21000, {}), state('queued', 21000), run('second', 22000));
    assert.equal(responseDuration(responseTimings(events).current, 24000), 23000);
  }
});

test('automatic re-queue continues an answer, a fresh request while waiting does not', () => {
  const events = [state('queued', 1000), run('first', 2000), state('queued', 4000), run('second', 4100)];
  assert.equal(responseDuration(responseTimings(events).current, 5000), 4000);
  events.push(state('waiting', 6000), state('queued', 9000), run('third', 9200));
  assert.equal(responseDuration(responseTimings(events).current, 10000), 1000);
  assert.equal(responseDuration(responseTimings(events).runs.get('first'), 100000), 8000);
});

test('legacy execution timestamps provide a start without inventing a missing end time', () => {
  const events = [{ type: 'execution', data: { runId: 'old', startedAt: 1000 } }, state('completed', 4000)];
  assert.equal(responseDuration(responseTimings(events).current, 20000), 3000);
  assert.equal(responseDuration(responseTimings([{ type: 'state', data: { status: 'completed' } }]).current, 20000), undefined);
  assert.equal(responseDuration(undefined, 20000), undefined);
  assert.equal(responseDuration({ startedAt: 1000, status: 'running' }, 500), 0);
});

test('durations cover seconds, minutes and long executions without rounding over boundaries', () => {
  assert.deepEqual([0, 999, 1000, 59999, 60000, 3599999, 3600000, 90061000].map(formatResponseDuration),
    ['不到 1 秒', '不到 1 秒', '1 秒', '59 秒', '1 分 0 秒', '59 分 59 秒', '1 小时 0 分 0 秒', '25 小时 1 分 1 秒']);
});
