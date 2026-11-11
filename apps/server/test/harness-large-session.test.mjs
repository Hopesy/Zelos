import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,open,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {CURRENT_SESSION_VERSION} from '@earendil-works/pi-coding-agent';
import {readNativeContext} from '../dist/agent-context-native.js';
import {sessionFileHash} from '../dist/session-jsonl.js';
import {AgentContext} from '../dist/agent-context.js';
test('long histories remain readable, cached, invalidated and copyable after the former 64 MiB boundary',async t=>{
 const root=await mkdtemp(join(tmpdir(),'zelos-history-'));
 try{const directory=join(root,'runtime','owner','task');await mkdir(directory,{recursive:true});const path=join(directory,'session.jsonl'),file=await open(path,'wx');
  try{await file.writeFile(JSON.stringify({type:'session',version:CURRENT_SESSION_VERSION,id:'large-session',cwd:root,timestamp:new Date().toISOString()})+'\n');
   for(let i=0;i<1050;i++)await file.writeFile(JSON.stringify({type:'custom',id:'item-'+i,parentId:i?'item-'+(i-1):null,timestamp:new Date().toISOString(),customType:'large-fixture',data:'x'.repeat(65536)})+'\n');
  }finally{await file.close();}
  const value=await readNativeContext(path,128000);assert.ok(value.size>64*1024*1024);assert.equal(value.branch.length,1050);assert.equal(value.branch[0].id,'item-0');
  const copy=join(root,'copy.jsonl');await value.copyTo(copy);assert.equal(await sessionFileHash(copy),value.version);
  const task={id:'task',owner_id:'owner',session_path:path,status:'completed',agent_state:{},model:'fixture'},config={provider:'openai-completions',baseUrl:'https://fixture.test',apiKey:'fixture',model:'fixture',options:{contextWindow:128000}};
  const context=new AgentContext({one:async()=>task,rows:async()=>[]},{dataDir:root},{resolveTask:async()=>config,resolve:async()=>config,require:async()=>config},{},{},{effectiveHarness:async()=>({}),runtimeDiagnostics:()=>({})});
  const started=performance.now(),memory=process.memoryUsage().rss,first=await context.detail(task),coldMs=performance.now()-started;
  const cachedAt=performance.now(),cached=await context.detail(task),cachedMs=performance.now()-cachedAt;
  assert.equal(first.version,value.version);assert.equal(cached.version,first.version);assert.equal(first.reason,'对话尚短或已经压缩，无需再次整理');
  await writeFile(path,JSON.stringify({type:'custom',id:'fresh',parentId:'item-1049',timestamp:new Date().toISOString(),customType:'changed',data:{}})+'\n',{flag:'a'});
  assert.notEqual((await context.detail(task)).version,first.version);
  t.diagnostic(JSON.stringify({bytes:value.size,entries:value.branch.length,coldMs:Math.round(coldMs),cachedMs:Math.round(cachedMs),rssDeltaMiB:Math.round((process.memoryUsage().rss-memory)/1024/1024)}));
  await writeFile(path,'{}\n',{flag:'a'});await assert.rejects(value.copyTo(join(root,'changed.jsonl')),/变化/);
 }finally{await rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
});
