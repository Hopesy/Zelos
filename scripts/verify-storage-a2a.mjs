import {readFile,writeFile} from 'node:fs/promises';
import {randomUUID,createHash} from 'node:crypto';
import {parseArgs} from 'node:util';
import {setTimeout as delay} from 'node:timers/promises';
import {trustedHttpsFetch} from './check-deployed-service.mjs';
const {values}=parseArgs({options:{url:{type:'string'},account:{type:'string'},output:{type:'string'},ca:{type:'string'}}});
if(!values.url||!values.account||!values.output)throw Error('Required: --url --account <private JSON> --output <report> [--ca <certificate>]');
const base=values.url.replace(/\/$/,''),account=JSON.parse(await readFile(values.account,'utf8'));
const request=values.ca?trustedHttpsFetch({ca:await readFile(values.ca,'utf8')}):fetch;
const record=await readFile(values.output,'utf8').then(JSON.parse,e=>{if(e.code==='ENOENT')return{messageId:randomUUID(),startedAt:new Date().toISOString()};throw e;});
const save=()=>writeFile(values.output,JSON.stringify(record,null,2)+'\n');await save();
const rpc=async(method,params)=>{const response=await request(base+'/api/a2a',{method:'POST',headers:{authorization:'Bearer '+account.token,'content-type':'application/json','A2A-Version':'1.0'},body:JSON.stringify({jsonrpc:'2.0',id:randomUUID(),method,params}),signal:AbortSignal.timeout(30000)});const body=await response.json();if(!response.ok||body.error)throw Error(JSON.stringify(body.error||{status:response.status}));return body.result;};
if(!record.taskId){const result=await rpc('SendMessage',{message:{messageId:record.messageId,role:'ROLE_USER',parts:[{text:'执行一次存储迁移验收：在当前项目创建 deliverables/storage-proof.json，内容为 {"storage":"layout-v2","verified":true}。使用 Shell 或 Node 读取文件核对内容，再交付该文件并完成任务。只需执行这个小测试。'},{data:{type:'zelos.task.v1',resultFile:'storage-proof.json',resultSchema:{type:'object',properties:{storage:{const:'layout-v2'},verified:{const:true}},required:['storage','verified'],additionalProperties:false}}}]},configuration:{returnImmediately:true,historyLength:0}});record.taskId=result.task?.id||result.id;await save();}
if(!record.taskId)throw Error('A2A response has no task ID');console.log('Submitted '+record.taskId);
for(let i=0;i<180;i++){const task=await rpc('GetTask',{id:record.taskId,historyLength:0});record.task=task;await save();
  if(/COMPLETED|FAILED|CANCELED|REJECTED|INPUT_REQUIRED/.test(task.status?.state||''))break;await delay(2000);
}
if(record.task?.status?.state!=='TASK_STATE_COMPLETED')throw Error('A2A task ended in '+record.task?.status?.state);
record.downloads=[];
for(const artifact of record.task.artifacts||[])for(const part of artifact.parts||[]){const url=part.url||part.file?.uri;if(!url)continue;const target=new URL(url,base);if(target.origin!==new URL(base).origin)throw Error('Unexpected artifact origin');
  const response=await request(target,{headers:{authorization:'Bearer '+account.token}});if(!response.ok)throw Error('Artifact download failed');const bytes=Buffer.from(await response.arrayBuffer());record.downloads.push({filename:part.filename||part.file?.name,sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length});
  if((part.filename||part.file?.name)==='storage-proof.json'){const value=JSON.parse(bytes.toString('utf8'));if(value.storage!=='layout-v2'||value.verified!==true)throw Error('Unexpected proof file');record.proof=true;}
}
await save();if(!record.proof)throw Error('Expected downloadable proof artifact');console.log(JSON.stringify({taskId:record.taskId,status:record.task.status.state,proof:true,downloads:record.downloads}));
