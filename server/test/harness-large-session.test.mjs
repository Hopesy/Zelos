import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,open,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {CURRENT_SESSION_VERSION} from '@earendil-works/pi-coding-agent';
import {readNativeContext} from '../dist/agent-context-native.js';
import {sessionFileHash} from '../dist/session-jsonl.js';
test('long histories remain readable and copyable after the former 64 MiB boundary',async()=>{
 const root=await mkdtemp(join(tmpdir(),'zelos-history-'));
 try{const path=join(root,'session.jsonl'),file=await open(path,'wx');
  try{await file.writeFile(JSON.stringify({type:'session',version:CURRENT_SESSION_VERSION,id:'large-session',cwd:root,timestamp:new Date().toISOString()})+'\n');
   for(let i=0;i<1050;i++)await file.writeFile(JSON.stringify({type:'custom',id:'item-'+i,parentId:i?'item-'+(i-1):null,timestamp:new Date().toISOString(),customType:'large-fixture',data:'x'.repeat(65536)})+'\n');
  }finally{await file.close();}
  const value=await readNativeContext(path,128000);assert.ok(value.size>64*1024*1024);assert.equal(value.branch.length,1050);assert.equal(value.branch[0].id,'item-0');
  const copy=join(root,'copy.jsonl');await value.copyTo(copy);assert.equal(await sessionFileHash(copy),value.version);
  await writeFile(path,'{}\n',{flag:'a'});await assert.rejects(value.copyTo(join(root,'changed.jsonl')),/变化/);
 }finally{await rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
});
