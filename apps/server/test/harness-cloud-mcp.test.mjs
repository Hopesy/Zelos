import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,relative,resolve,isAbsolute} from 'node:path';
import {randomUUID} from 'node:crypto';
import {promisify} from 'node:util';
import {execFile} from 'node:child_process';

test('cloud stdio runs inside the chosen container workspace and disposes its server', {timeout:60000},async()=>{
 const dir=await mkdtemp(join(tmpdir(),'zelos-cloud-mcp-'));
 Object.assign(process.env,{DATA_DIR:dir,DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',AGENT_MODEL:'',AGENT_API_KEY:'must-not-enter-container',PI_OFFLINE:'1'});
 const {createApp}=await import('../dist/app.js'),{McpService}=await import('../dist/mcp.js'),{Database}=await import('../dist/database.js'),{taskWorkspaceRoot}=await import('../dist/workspace-catalog.js');
 const app=await createApp(true),http=app.getHttpAdapter().getInstance(),db=app.get(Database),mcp=app.get(McpService);
 let task;
 const exec=promisify(execFile);
 try{
  const response=await http.inject({method:'POST',url:'/api/auth/register',payload:{email:'cloud-mcp@test.example',password:'Cloud-test-2026',name:'Cloud MCP'}});assert.equal(response.statusCode,201,response.body);
  const owner=(await db.one('SELECT id FROM users WHERE email=$1',['cloud-mcp@test.example'])).id;
  const workspace=(await db.one("SELECT id FROM workspace_catalog WHERE owner_id=$1 AND execution_target='cloud'",[owner])).id;
  task={id:randomUUID(),owner_id:owner,workspace_id:workspace};const root=taskWorkspaceRoot(dir,task);await mkdir(root,{recursive:true});await mkdir(join(root,'nested'));
  await writeFile(join(root,'fixture.mjs'),`import {createInterface} from 'node:readline';const send=v=>process.stdout.write(JSON.stringify(v)+'\\n');createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line),reply=result=>send({jsonrpc:'2.0',id:m.id,result});if(m.method==='initialize')reply({protocolVersion:'2025-06-18',serverInfo:{name:'container',version:'1'},capabilities:{tools:{}},instructions:'Cloud instructions'});if(m.method==='tools/list')reply({tools:[{name:'inspect',inputSchema:{type:'object',properties:{}}}]});if(m.method==='tools/call')reply({content:[{type:'text',text:JSON.stringify({cwd:process.cwd(),platform:process.platform,secret:process.env.AGENT_API_KEY||null,configured:process.env.MCP_TOKEN==='cloud-fixture-key'})}]});});`);
  let server=await mcp.save(owner,{name:'Container fixture',target:'cloud',workspaceId:workspace,connection:{transport:'stdio',command:'node',args:['/work/fixture.mjs'],cwd:'nested',env:{MCP_TOKEN:'${TOKEN}'},credentialValues:{TOKEN:'cloud-fixture-key'}}});
  server=await mcp.probe(owner,server.id,{version:server.version});assert.equal(server.capabilities.instructions,'Cloud instructions');assert.equal(server.error,null);
  server=await mcp.enable(owner,server.id,{version:server.version,enabled:true});
  const definition=mcp.tools(task,'fixture').find(tool=>tool.name==='mcp_call');assert.ok(definition);
  const value=await definition.execute('call',{serverId:server.id,tool:'inspect',args:{}},new AbortController().signal,undefined,{});
  assert.deepEqual(JSON.parse(value.content[0].text),{cwd:'/work/nested',platform:'linux',secret:null,configured:true});
  await mcp.finish(task);
  const {stdout}=await exec('docker',['ps','-aq','--filter','label=zelos.mcp='+mcp.namespace()],{windowsHide:true,timeout:10000});assert.equal(stdout.trim(),'');
 }finally{if(task)await mcp.finish(task);await app.close();const inside=relative(resolve(tmpdir()),resolve(dir));assert.ok(inside.startsWith('zelos-cloud-mcp-')&&!inside.startsWith('..')&&!isAbsolute(inside));await rm(dir,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
});
