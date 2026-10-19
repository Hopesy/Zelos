import test from 'node:test';
import assert from 'node:assert/strict';
import { subtaskExecutionDuration } from '../src/lib/subtask-timing.ts';

test('live execution adds to completed intervals and pauses without losing progress',()=>{
  assert.equal(subtaskExecutionDuration({elapsedMs:15000,runningSince:100000},105000),20000);
  assert.equal(subtaskExecutionDuration({elapsedMs:20000,runningSince:null},900000),20000);
  assert.equal(subtaskExecutionDuration({elapsedMs:20000,runningSince:900000},905000),25000);
  const reopened=JSON.parse(JSON.stringify({elapsedMs:25000,runningSince:null}));
  assert.equal(subtaskExecutionDuration(reopened,9999999),25000);
});

test('missing timing never falls back to task age, invalid values and future clocks are safe',()=>{
  assert.equal(subtaskExecutionDuration(undefined,10000),undefined);
  assert.equal(subtaskExecutionDuration({elapsedMs:NaN,runningSince:null},10000),undefined);
  assert.equal(subtaskExecutionDuration({elapsedMs:-1,runningSince:null},10000),undefined);
  assert.equal(subtaskExecutionDuration({elapsedMs:0,runningSince:null},10000),0);
  assert.equal(subtaskExecutionDuration({elapsedMs:3000,runningSince:20000},10000),3000);
});
