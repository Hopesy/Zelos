import test from 'node:test';
import assert from 'node:assert/strict';
import {capabilityCatalog,bindCapabilityContext,observeCapabilityLoadout} from '../dist/capability-catalog.js';
const sourceInfo={source:'C:/private/path',path:'C:/private/path',scope:'project',origin:'top-level'};
test('capability directory projects native exposure, callable sets, request loadout and resource revisions without executing hooks',()=>{
  let hooks=0;const tool=(name,exposure)=>({name,description:'private schema',parameters:{type:'object',properties:{key:{type:'string',default:'credential-secret'}}},exposure,sourceInfo});
  let tools=[tool('direct','direct'),tool('nested','codemode'),{...tool('hidden','hidden'),sourceInfo:undefined}];
  const session={getAllTools:()=>tools,getActiveToolNames:()=>['direct'],getCallableToolNames:()=>['direct','nested'],getToolDefinition:()=>({prepareLoadout:()=>{hooks++;}}),
    resourceLoader:{getSkills:()=>({skills:[{name:'drawing',description:'private skill',sourceInfo,disableModelInvocation:false}]})}};
  let revision='resource-v1';bindCapabilityContext(session,()=>({target:'desktop',permission:'full',resourceVersion:revision,skills:[{name:'drawing',checksum:'sha256-content'}]}));
  const metadata=new Map([['nested',{serverId:'server',serverName:'MCP',toolName:'remote',target:'cloud',definitionKey:'version-1'}]]);
  assert.equal(capabilityCatalog(session,metadata).tools[0].declaredInLastRequest,undefined);
  observeCapabilityLoadout(session,{messages:[{role:'system',content:'private prompt',toolsAdded:[tools[0]],timestamp:1}]});
  const before=capabilityCatalog(session,metadata);
  assert.equal(before.tools[0].active,true);assert.equal(before.tools[0].declaredInLastRequest,true);
  assert.equal(before.tools[1].callable,true);assert.equal(before.tools[1].declaredInLastRequest,false);assert.equal(before.tools[1].target,'cloud');assert.equal(before.tools[2].callable,false);
  assert.equal(before.skills[0].version,'sha256-content');assert.equal(hooks,0);
  for(const secret of ['private','credential-secret'])assert.ok(!JSON.stringify(before).includes(secret));
  tools=tools.slice(0,1);revision='resource-v2';const after=capabilityCatalog(session,metadata);assert.notEqual(after.revision,before.revision);assert.equal(after.tools.length,1);
});
