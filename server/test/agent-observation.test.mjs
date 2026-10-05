import test from 'node:test';
import assert from 'node:assert/strict';
import { diagnostic, fileDifference } from '../dist/agent-observation.js';
test('public diagnostics redact credentials, bound output and omit image bytes', () => {
  const value = diagnostic({ apiKey:'hidden', content:[{type:'text',text:'Provider secret abc-private and Bearer token123'}, {type:'image',data:'private-image-data',mimeType:'image/png'}] }, ['abc-private']);
  assert.ok(!value.text.includes('hidden') && !value.text.includes('abc-private') && !value.text.includes('token123') && !value.text.includes('private-image-data'));
  const bounded = diagnostic('long'.repeat(100),[],20); assert.equal(bounded.truncated,true); assert.equal(bounded.text.length,20);
  const tail = diagnostic('long'.repeat(100)+'LATEST',[],20,true);assert.equal(tail.tail,true);assert.ok(tail.text.endsWith('LATEST'));
});
test('file differences retain actual removed and added text and flag binary or oversized views', () => {
  const before={exists:true,bytes:20,text:'title\nold\nend'}, after={exists:true,bytes:21,text:'title\nnew\nend'};
  const diff=fileDifference('report.md',before,after);
  assert.deepEqual(diff.lines.filter(l=>l.kind!=='context'),[{kind:'remove',text:'old'},{kind:'add',text:'new'}]);
  assert.equal(fileDifference('report.md',before,before),null);
  assert.equal(fileDifference('photo.png',{exists:false,bytes:0,text:''},{exists:true,bytes:500}).binary,true);
  assert.equal(fileDifference('long.txt',{exists:false,bytes:0,text:''},{exists:true,bytes:1000,text:'line\n'.repeat(300)}).truncated,true);
});
