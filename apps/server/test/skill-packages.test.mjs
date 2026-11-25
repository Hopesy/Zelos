import test from 'node:test';
import {answerTitleRequest} from './helpers/model-title-fixture.mjs';
import assert from 'node:assert/strict';
import { mkdtemp,rm,readFile,mkdir,writeFile,stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
test('native skill packages: validation, isolation, Pi expansion and immutable run snapshots',{timeout:60000},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'zelos-skills-'));Object.assign(process.env,{DATA_DIR:dir,DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',AGENT_MODEL:'skill-fixture',AGENT_API_KEY:'fixture-skills-only',AGENT_PROVIDER:'openai-completions'});
  await mkdir(join(dir,'state'));await writeFile(join(dir,'state','layout.json'),JSON.stringify({version:2,scope:'accounts'}));
  let requests=[];
  const remote=createServer(async(req,res)=>{let raw='';for await(const c of req)raw+=c;const input=JSON.parse(raw);if(answerTitleRequest(input,res))return;requests.push(input);const n=input.messages.flatMap(m=>m.tool_calls||[]).length;
    const text=input.messages.map(m=>typeof m.content==='string'?m.content:(m.content||[]).filter(c=>c.type==='text').map(c=>c.text).join('\n')).join('\n');
    const location=text.match(/location="([^"]+SKILL.md)"/)?.[1];
    const name=n===0?'read_file':'finish_task',args=n===0?{path:location?.replace(/SKILL.md$/,'references/checks.md')}:{outcome:'completed',summary:'原生技能与参考资料已载入',checks:[{label:'参考资料',passed:true,evidence:'已读取 reference-evidence-73'}]};
    const delta=n<2?{role:'assistant',tool_calls:[{index:0,id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}}]}:{role:'assistant',content:'技能执行完成'};
    res.writeHead(200,{'Content-Type':'text/event-stream'});res.end(`data: ${JSON.stringify({id:'skill',object:'chat.completion.chunk',model:'skill-fixture',created:1,choices:[{index:0,delta,finish_reason:delta.tool_calls?'tool_calls':'stop'}]})}\n\ndata: [DONE]\n\n`);
  });await new Promise(r=>remote.listen(0,'127.0.0.1',r));process.env.AGENT_BASE_URL=`http://127.0.0.1:${remote.address().port}/v1`;
  const {createApp}=await import('../dist/app.js'),{SkillPackagesService}=await import('../dist/skill-packages.js');let app=await createApp(true),server=app.getHttpAdapter().getInstance(),cookie='';
  const api=async(method,url,payload,auth=cookie)=>{const r=await server.inject({method,url:'/api'+url,payload,headers:{cookie:auth}});return {status:r.statusCode,data:r.json(),cookie:r.cookies.map(c=>c.name+'='+c.value).join('; ')};};
  const file=(path,text)=>({path,data:Buffer.from(text).toString('base64')});
  const files=[file('SKILL.md','---\nname: report-review\ndescription: Review reports using the bundled checklist\n---\nRead references/checks.md before reviewing. Native-body-marker.\n'),file('references/checks.md','reference-evidence-73'),file('scripts/check.py','print("reference-evidence-73")')];let installed,owner,other;
  try {
    owner=await api('POST','/auth/register',{email:'skills@test.example',password:'Skills-test-only-2026',name:'Skills'});cookie=owner.cookie;
    other=await api('POST','/auth/register',{email:'skills-other@test.example',password:'Skills-test-only-2026',name:'Other'},'');
    await t.test('advertises bounded import capacity and accepts a package larger than the old HTTP body limit',async()=>{
      const capability=await api('GET','/skill-packages/capabilities',undefined,'');
      assert.equal(capability.status,200);assert.equal(capability.data.maxBytes,4*1024**2);assert.equal(capability.data.maxFiles,512);
      const expanded=[file('SKILL.md','---\nname: large-skill\ndescription: Capacity fixture\n---\nRead references/blob.txt.\n'),file('references/blob.txt','x'.repeat(2400*1024))];
      const result=await api('POST','/skill-packages',{name:'large-skill',files:expanded});
      assert.equal(result.status,201,JSON.stringify(result.data));
      assert.equal((await api('GET','/skill-packages/'+result.data.id,undefined,other.cookie)).status,404);
      const read=await api('GET','/skill-packages/'+result.data.id);
      assert.equal(read.data.package_files.find(f=>f.path==='references/blob.txt').data,expanded[1].data);
      assert.equal((await api('DELETE','/skills/'+result.data.id)).status,200);
    });
    await t.test('imports actual SKILL.md and resources with owner isolation',async()=>{installed=await api('POST','/skill-packages',{name:'report-review',files});assert.equal(installed.status,201,JSON.stringify(installed.data));assert.equal(installed.data.native,true);assert.equal((await api('GET','/skill-packages/'+installed.data.id)).data.package_files.length,3);assert.equal((await api('GET','/skill-packages/'+installed.data.id,undefined,other.cookie)).status,404);assert.equal((await api('GET','/skills')).data[0].native,true);});
    await t.test('rejects traversal, case collisions, invalid manifest and size abuse',async()=>{
      for(const bad of [[...files,file('../escape','bad')],[...files,file('skill.md','duplicate')],[file('SKILL.md','no frontmatter')],[...files,file('huge.txt','x'.repeat(4*1024*1024))]])assert.equal((await api('POST','/skill-packages',{name:'report-review',files:bad})).status,400);
    });
    await t.test('Pi expands slash skill command and reads the real bundled reference',async()=>{
      const task=(await api('POST','/tasks',{prompt:'/skill:report-review 请核对报告',idempotencyKey:randomUUID()})).data;let done;
      for(let n=0;n<400;n++){done=(await api('GET','/tasks/'+task.id)).data;if(!['queued','running'].includes(done.status))break;await delay(30);}
      assert.equal(done.status,'completed',done.error);assert.ok(JSON.stringify(requests[0].messages).includes('Native-body-marker'));assert.ok(JSON.stringify(requests.at(-1).messages).includes('reference-evidence-73'));
      assert.ok(done.events.some(e=>e.type==='tool_end'&&e.data.name==='read_file'&&!e.data.error&&e.data.output.text.includes('reference-evidence-73')), JSON.stringify(done.events.filter(e=>['tool_start','tool_end'].includes(e.type))));
    });
    await t.test('updating or disabling skills does not rewrite a running snapshot; restart keeps packages',async()=>{
      const root=join(dir,'snapshots');const first=await app.get(SkillPackagesService).forTask(owner.data.id,root,randomUUID());const original=await readFile(first.skills[0].filePath,'utf8');
      const updated=files.map(f=>f.path==='SKILL.md'?file('SKILL.md',Buffer.from(f.data,'base64').toString().replace('Native-body-marker','Updated-marker')):f);
      assert.equal((await api('POST','/skill-packages',{name:'report-review',files:updated})).status,201);assert.equal(await readFile(first.skills[0].filePath,'utf8'),original);
      await api('PATCH','/skill-packages/'+installed.data.id,{enabled:false});assert.ok(!(await app.get(SkillPackagesService).forTask(owner.data.id,root,randomUUID())).skills.some(skill=>skill.name==='report-review'));
      const discovered=[{name:'report-review',path:'$ZELOS_HOME/skills/report-review/SKILL.md',entryPath:'SKILL.md',files:updated}];
      assert.ok(!(await app.get(SkillPackagesService).forTask(owner.data.id,root,randomUUID(),discovered)).skills.some(skill=>skill.name==='report-review'));
      await app.close();app=await createApp(true);server=app.getHttpAdapter().getInstance();assert.equal((await api('GET','/skill-packages/'+installed.data.id)).data.package_files.length,3);
      assert.equal((await api('DELETE','/skills/'+installed.data.id)).status,200);
      assert.equal(await stat(join(dir,'accounts',owner.data.id,'skills','report-review')).catch(()=>null),null);
    });
  }finally{await app.close();remote.closeAllConnections();await new Promise(r=>remote.close(r));await rm(dir,{recursive:true,force:true});}
});
