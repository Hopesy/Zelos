import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {join,resolve,relative,isAbsolute} from 'node:path';
import {tmpdir} from 'node:os';
import {mcpConnection,resolveMcpConnection,mcpInput} from '../dist/mcp-schema.js';
import {toolExposure,orderedMcpExposure} from '../dist/mcp-exposure.js';
import {McpRuntime} from '../dist/mcp-runtime.js';

test('MCP config supports scoped secrets, ordinary URL queries and ordered exposure patterns',()=>{
 const value=mcpConnection.parse({transport:'http',url:'https://example.com/mcp?tenant=a&version=2',headers:{Authorization:'Bearer ${TOKEN}'},credentialValues:{TOKEN:'account-key'}});
 assert.equal(resolveMcpConnection(value).headers.Authorization,'Bearer account-key');
 assert.throws(()=>resolveMcpConnection({...value,credentialValues:{}}),/缺少凭据值 TOKEN/);
 assert.equal(mcpConnection.safeParse({...value,url:'https://example.com/mcp?token=secret'}).success,false);
 assert.equal(mcpInput.safeParse({name:'Long',target:'cloud',connection:value,timeoutMs:300000}).success,true);
 const row={exposure:'deferred',tool_exposure:{'write_*':'hidden','*':'codemode',write_allowed:'direct'},tool_exposure_order:['write_*','*','write_allowed']};
 assert.deepEqual(Object.keys(orderedMcpExposure(row)),['write_*','*','write_allowed']);
 assert.equal(toolExposure(row,'write_any'),'hidden');assert.equal(toolExposure(row,'read'),'codemode');assert.equal(toolExposure(row,'write_allowed'),'direct');
});

test('MCP progress renews idle timeout beyond old total deadline; cwd, instructions and redacted stderr survive', {timeout:25000},async()=>{
 const base=await mkdtemp(join(tmpdir(),'zelos-mcp-policy-')),cwd=join(base,'nested'),script=join(base,'fixture.mjs'),runtime=new McpRuntime();await mkdir(cwd);
 await writeFile(script,`import {createInterface} from 'node:readline';const send=v=>process.stdout.write(JSON.stringify(v)+'\\n');createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);const reply=result=>send({jsonrpc:'2.0',id:m.id,result});if(m.method==='initialize')return reply({protocolVersion:'2025-06-18',serverInfo:{name:'pulse',version:'1'},capabilities:{tools:{}},instructions:'Server-specific guidance'});if(m.method==='tools/list')return reply({tools:[{name:'pulse',inputSchema:{type:'object',properties:{}}}]});if(m.method==='tools/call'){process.stderr.write('log '+process.env.TOKEN+'\\n');let n=0;const timer=setInterval(()=>{send({jsonrpc:'2.0',method:'notifications/progress',params:{progressToken:m.params._meta.progressToken,progress:++n,total:28}});if(n===28){clearInterval(timer);reply({content:[{type:'text',text:JSON.stringify({cwd:process.cwd(),configured:process.env.TOKEN==='fixture-secret'})}]});}},600);}});`);
 const input={connection:{transport:'stdio',command:process.execPath,args:[script],env:{TOKEN:'${TOKEN}'},credentialValues:{TOKEN:'fixture-secret'},cwd:'nested'},cwd:base,stateDir:base,cloud:false,timeoutMs:1000,sessionKey:'pulse'};
 try{
  const scan=await runtime.request({...input,operation:{action:'scan'}});assert.equal(scan.capabilities.instructions,'Server-specific guidance');
  const updates=[],result=await runtime.request({...input,operation:{action:'call',tool:'pulse',args:{}}},undefined,value=>updates.push(value));
  assert.deepEqual(JSON.parse(result.content[0].text),{cwd,configured:true});assert.equal(updates.filter(value=>value.details?.progress).length,28);
  assert.ok(updates.some(value=>value.details?.mcpLog));assert.ok(!JSON.stringify(updates).includes('fixture-secret'));
 }finally{await runtime.close();const inside=relative(resolve(tmpdir()),resolve(base));assert.ok(inside.startsWith('zelos-mcp-policy-')&&!inside.startsWith('..')&&!isAbsolute(inside));await rm(base,{recursive:true,force:true});}
});
