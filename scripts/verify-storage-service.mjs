// Read-only compatibility proof for an existing deployment and its historical files.
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {parseArgs} from 'node:util';
const {values}=parseArgs({options:{url:{type:'string'},account:{type:'string'},output:{type:'string'},compare:{type:'string'}}});
if(!values.url||!values.account||!values.output)throw Error('Required: --url --account <private JSON> --output <report> [--compare <prior report>]');
const base=values.url.replace(/\/$/,''),account=JSON.parse(await readFile(values.account,'utf8'));
const login=await fetch(base+'/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:account.email,password:account.password})});
if(!login.ok)throw Error('Historical account login failed: '+login.status);
const cookie=login.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ');
const get=async path=>{const r=await fetch(base+path,{headers:{cookie}});if(!r.ok)throw Error(`${path}: ${r.status}`);return r;};
const listing=await (await get('/api/tasks')).json(),tasks=Array.isArray(listing)?listing:listing.tasks||listing.items;
if(!Array.isArray(tasks))throw Error('Unexpected tasks response');
const history=[];
for(const item of tasks){const task=await(await get('/api/tasks/'+item.id)).json(),files=[];
  for(const file of task.files||[]){const bytes=Buffer.from(await(await get('/api/files/'+file.id+'/download')).arrayBuffer());files.push({id:file.id,name:file.name,size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')});}
  history.push({id:task.id,status:task.status,files:files.sort((a,b)=>a.id.localeCompare(b.id))});
}
history.sort((a,b)=>a.id.localeCompare(b.id));
if(values.compare){const prior=JSON.parse(await readFile(values.compare,'utf8'));if(JSON.stringify(prior.history)!==JSON.stringify(history))throw Error('Historical task or downloaded file differs from the pre-migration report');}
const report={checkedAt:new Date().toISOString(),url:base,login:true,history,compared:values.compare||null};
await writeFile(values.output,JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({login:true,tasks:history.length,files:history.reduce((n,t)=>n+t.files.length,0),matched:Boolean(values.compare)}));
