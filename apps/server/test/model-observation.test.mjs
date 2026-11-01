import test from 'node:test';
import assert from 'node:assert/strict';
import { createModels, createAssistantMessageEventStream } from '@earendil-works/pi-ai';
import { observeModelRequest, requestBreakdown } from '../dist/model-observation.js';
import {SettingsManager} from '@earendil-works/pi-coding-agent';
import {conversationRuntimeSettings,agentPolicy} from '../dist/agent-policy.js';

const model = { id:'observed', name:'observed', provider:'fixture', api:'openai-completions', contextWindow:32000, maxTokens:4000,
  reasoning:false, input:['text','image'], cost:{input:1,output:1,cacheRead:1,cacheWrite:1} };
const message = { role:'assistant',provider:model.provider,model:model.id,api:model.api,timestamp:1,content:[{type:'text',text:'private answer'}],stopReason:'stop',
  usage:{input:100,output:10,cacheRead:300,cacheWrite:0,totalTokens:410,cost:{input:0.1,output:0.01,cacheRead:0.3,cacheWrite:0,total:0.41}} };
const context = {messages:[{role:'user',content:'private prompt',timestamp:1}]};
function stream() {
  const output=createAssistantMessageEventStream();
  queueMicrotask(()=>{
    output.push({type:'start',partial:message});
    output.push({type:'thinking_delta',contentIndex:0,delta:'private thought',partial:message});
    output.push({type:'text_delta',contentIndex:0,delta:'private answer',partial:message});
    output.push({type:'text_end',contentIndex:0,content:'private answer',partial:message});
    output.push({type:'done',reason:'stop',message}); output.end(message);
  }); return output;
}
test('native observer dispatches once with unchanged auth, hooks and signal for result-only and iterator consumers',async()=>{
  for(const resultOnly of [true,false]) {
    let calls=0,auth=0,headers=0; const observations=[];
    const runtime=createModels();
    runtime.setProvider({id:model.provider,name:'fixture',auth:{apiKey:{name:'fixture',resolve:async()=>{auth++;return{auth:{apiKey:'secret'}};}}},getModels:()=>[model],
      stream,streamSimple(_model,input,options){calls++;assert.equal(options.apiKey,'secret');assert.equal(options.headers['x-fixture'],'value');assert.equal(input.messages[0].content,'private prompt');return stream();}});
    const options={signal:new AbortController().signal,transformHeaders:()=>{headers++;return{'x-fixture':'value'};}};
    const output=observeModelRequest((selected,input,request)=>{assert.equal(request,options);return runtime.streamSimple(selected,input,request);},model,context,options,{runId:'run',purpose:'conversation'},value=>observations.push(value));
    if(!resultOnly)for await(const _event of output){}
    assert.equal(await output.result(),message);
    assert.deepEqual([calls,auth,headers,observations.length],[1,1,1,1]);
    const [value]=observations;assert.equal(value.native.source,'pi.ai.request');assert.equal(value.native.blocks.text,1);
    assert.equal(value.usage.cacheHitRatio,0.75);assert.equal(value.cost.total,0.41);
    assert.ok(value.timing.firstEventMs<=value.timing.firstContentMs);assert.ok(value.timing.firstContentMs<=value.timing.firstTextMs);
    for(const secret of ['private prompt','private answer','private thought','secret'])assert.ok(!JSON.stringify(value).includes(secret));
  }
});
test('request observations retain abort/error outcome without error contents or invented usage',async()=>{
  for(const abort of [false,true]) {
    const controller=new AbortController(),values=[];
    const output=observeModelRequest(async()=>{if(abort)controller.abort();throw Error('credential-secret');},model,context,{signal:controller.signal},
      {runId:'summary',purpose:'compaction'},value=>values.push(value));
    assert.equal((await output.result()).stopReason,'error');
    assert.equal(values.length,1);assert.equal(values[0].outcome,abort?'aborted':'error');assert.equal(values[0].usage,undefined);
    assert.ok(!JSON.stringify(values).includes('credential-secret'));
  }
});
test('result-only completion joins native observer and source cleanup before returning',async()=>{
  let release,returned=false;const values=[],cleanup=new Promise(resolve=>release=resolve);
  const output=observeModelRequest(()=>({async *[Symbol.asyncIterator](){yield{type:'done',reason:'stop',message};await cleanup;},result:async()=>message}),
    model,context,undefined,{runId:'cleanup',purpose:'compaction'},value=>values.push(value));
  const result=output.result().then(value=>{returned=true;return value;});
  try{await new Promise(resolve=>setImmediate(resolve));assert.equal(returned,false);assert.equal(values.length,0);}
  finally{release();}
  assert.equal(await result,message);assert.equal(values.length,1);
});
test('request breakdown replays native loadout, splits images and attributes loaded Skills',()=>{
  const tool=name=>({name,description:name,parameters:{type:'object',properties:{}}});
  const input={messages:[{role:'system',content:'base',sections:{skills:'catalog'},toolsAdded:[tool('read'),tool('write')],timestamp:1},
    {role:'system',content:'',sections:{skills:'new catalog'},toolsRemoved:[{name:'write'}],timestamp:2},
    {...message,content:[{type:'toolCall',id:'skill',name:'read',arguments:{path:'C:\\private\\SKILL.md'}}]},
    {role:'toolResult',toolCallId:'skill',toolName:'read',content:[{type:'text',text:'private skill body'},{type:'image',mimeType:'image/png',data:'private base64'}],isError:false,timestamp:3}]};
  const value=requestBreakdown(input);assert.equal(value.toolCount,1);assert.equal(value.imageCount,1);assert.ok(value.categories.images>1000);
  assert.ok(value.categories.skillContent>0);assert.equal(value.estimatedTokens,Object.values(value.categories).reduce((a,b)=>a+b,0));
  assert.ok(!JSON.stringify(value).includes('private'));
  const catalog='<available_skills><skill><name>drawing</name><description>Read drawings</description><location>/private/SKILL.md</location></skill></available_skills>';
  const flattened=requestBreakdown({messages:[{role:'system',content:`base\n${catalog}`,timestamp:1}]});
  assert.ok(flattened.categories.skillCatalog>0);assert.equal(flattened.categories.skillContent,0);
  const loaded=requestBreakdown({messages:[{role:'system',content:`base\n${catalog}`,timestamp:1},
    {role:'user',content:'<skill name="drawing" location="/private/SKILL.md">loaded skill instructions</skill>\nDo the task',timestamp:2}]});
  assert.equal(loaded.categories.skillCatalog,flattened.categories.skillCatalog);assert.ok(loaded.categories.skillContent>0);
});

test('compaction tuning resolves through Pi settings and per-model overrides while retaining the user switch',()=>{
  const harness={compaction:{reserveTokens:8000,keepRecentTokens:10000,modelOverrides:{'fixture/observed':{reserveTokens:4000,keepRecentTokens:6000}}}};
  const enabled=SettingsManager.inMemory(conversationRuntimeSettings(agentPolicy({}),harness,32000,4000));
  assert.deepEqual(enabled.getCompactionSettings(model),{enabled:true,reserveTokens:4000,keepRecentTokens:6000});
  assert.deepEqual(enabled.getCompactionSettings({...model,id:'other'}),{enabled:true,reserveTokens:8000,keepRecentTokens:10000});
  const disabled=SettingsManager.inMemory(conversationRuntimeSettings(agentPolicy({autoCompact:false}),harness,32000,4000));
  assert.equal(disabled.getCompactionSettings(model).enabled,false);
});
