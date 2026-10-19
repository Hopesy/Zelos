import test from 'node:test';
import assert from 'node:assert/strict';
import {AgentExecution} from '../dist/agent-execution.js';
import {agentPolicy} from '../dist/agent-policy.js';
test('plan mode blocks every effect at the host boundary even with old always grants and nested Codemode calls',async()=>{
 let effects=0,permissionReads=0;const db={query:async()=>({rows:[]}),rows:async()=>[],one:async()=>{permissionReads++;return {allowed:true};}};
 const execution=new AgentExecution(db,{id:'task',owner_id:'owner',permission_mode:'plan'},agentPolicy({}),async()=>{},()=>{});
 for(const name of ['write','edit','bash','powershell','write_file','workspace_exec','install_dependencies','mcp_call','read_mcp_resource','create_document','publish_file','custom_readonly_hint']){
   await assert.rejects(execution.wrap({name,execute:async()=>{effects++;}}).execute(name,{},undefined,undefined,{}),/只读计划/);
 }
 assert.equal(effects,0);assert.equal(permissionReads,0,'stored full-access grants must not bypass plan mode');
 const context={executeTool:(name,args)=>execution.wrap({name,execute:async()=>{effects++;}}).execute(name,args,undefined,undefined,{})};
 await assert.rejects(execution.orchestrate({name:'codemode',execute:(_id,_args,_signal,_update,ctx)=>ctx.executeTool('write',{})}).execute('nested',{},undefined,undefined,context),/只读计划/);
 assert.equal(effects,0);
 for(const name of ['read','ls','find','grep','read_file','search_file','web_search','get_task_state'])await execution.wrap({name,execute:async()=>({content:[{type:'text',text:'read'}],details:{}})}).execute(name,{},undefined,undefined,{});
 const final=await execution.finish(true);assert.equal(final.outcome,'completed');assert.match(final.summary,/方案尚未执行/);
});
