import { createServer } from 'node:http';
import { mkdtemp, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { respond } from './mcp-fixture.mjs';

const dir=await mkdtemp(join(tmpdir(),'zelos-mcp-ui-'));
const fixture=createServer(async(req,res)=>{if(req.method!=='POST'){res.writeHead(405);res.end();return;}let raw='';for await(const c of req)raw+=c;try{const result=await respond(JSON.parse(raw));res.writeHead(result?200:202,{'Content-Type':'application/json'});res.end(result?JSON.stringify(result):'');}catch{res.writeHead(400);res.end();}});
await new Promise(done=>fixture.listen(0,'127.0.0.1',done));
Object.assign(process.env,{DATA_DIR:dir,DATABASE_URL:'',NODE_ENV:'test',ZELOS_TEST_ALLOW_LOOPBACK:'true',ALLOW_REGISTRATION:'true',AGENT_MODEL:'',AGENT_API_KEY:'',WEB_DIST:resolve('../web/dist'),PI_OFFLINE:'1'});
const {createApp}=await import('../dist/app.js'),{McpService}=await import('../dist/mcp.js'),{AuthService}=await import('../dist/auth.js'),{DeviceExecution}=await import('../dist/device-execution.js');
const app=await createApp(true),auth=app.get(AuthService),mcp=app.get(McpService),devices=app.get(DeviceExecution);
const owner=await auth.register('mcp@zelos.test','Mcp-test-2026','MCP 验收');
const spaceId=randomUUID(),device=await devices.register(owner.id,{name:'我的电脑',platform:process.platform});await devices.bind(owner.id,device.id,{id:spaceId,name:'本机项目'});
const url=`http://127.0.0.1:${fixture.address().port}/mcp`;
let row=await mcp.save(owner.id,{name:'项目文档',target:'cloud',workspaceId:null,connection:{transport:'http',url,headers:{}}});row=await mcp.probe(owner.id,row.id,{version:row.version});await mcp.enable(owner.id,row.id,{version:row.version,enabled:true});
await mcp.save(owner.id,{name:'本机工具',target:'desktop',workspaceId:spaceId,connection:{transport:'stdio',command:'npx',args:['-y','example-mcp@1.0.0'],env:{}}});
await app.listen(3056,'127.0.0.1');console.log(JSON.stringify({origin:'http://127.0.0.1:3056',fixtureUrl:url,directory:dir,pid:process.pid}));
async function stop(){await app.close();fixture.closeAllConnections();fixture.close(()=>process.exit());}
process.on('SIGTERM',stop);process.on('SIGINT',stop);
