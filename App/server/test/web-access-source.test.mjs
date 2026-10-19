import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';

test('source launcher resolves both isolated network workers without relying on dist', {timeout:90000}, async () => {
  const env={...process.env,ZELOS_TEST_SOURCE_WEB:'true'};
  delete env.NODE_TEST_CONTEXT;
  const result=await promisify(execFile)(process.execPath,['--test','--test-reporter=spec',fileURLToPath(new URL('./web-access.test.mjs',import.meta.url))],{
    cwd:fileURLToPath(new URL('..',import.meta.url)),env,windowsHide:true,timeout:80000,maxBuffer:1024*1024,
  });
  assert.match(result.stdout,/source pi-web-access/);
  assert.match(result.stdout,/(?:fail 0|# fail 0)/);
});
