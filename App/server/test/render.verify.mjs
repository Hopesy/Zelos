import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { imageSize } from 'image-size';
import { OfficeService } from '../dist/office.js';
import { SandboxService } from '../dist/sandbox.js';

test('real rendering, model image handoff, failure rejection and repair',{timeout:180000},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'zelos-render-'));Object.assign(process.env,{DATA_DIR:dir,DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',AGENT_MODEL:'render-fixture',AGENT_API_KEY:'fixture-render-only',AGENT_VISION:'true'});
  const bad='<html><head><meta charset="utf-8"></head><body><h1 style="width:2400px">Overflow evidence</h1></body></html>',good='<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:24px;font-family:sans-serif"><h1 style="max-width:100%">Layout repaired</h1><p>Desktop and mobile layout.</p></body></html>';
  const finish={outcome:'completed',summary:'实际渲染与响应式检查完成',checks:[{label:'响应式',passed:true,evidence:'真实桌面与手机截图'}]};
  const plan=[['write',{path:'layout.html',content:bad}],['render_artifact',{path:'layout.html'}],['finish_task',finish],['write',{path:'layout.html',content:good}],['render_artifact',{path:'layout.html'}],['finish_task',finish]];
  const requests=[];
  const remote=createServer(async(req,res)=>{let raw='';for await(const c of req)raw+=c;const input=JSON.parse(raw);requests.push(input);const n=input.messages.flatMap(m=>m.tool_calls||[]).length,step=plan[n];const delta=step?{role:'assistant',tool_calls:[{index:0,id:'render-'+n,type:'function',function:{name:step[0],arguments:JSON.stringify(step[1])}}]}:{role:'assistant',content:'已根据实际渲染修复横向溢出，并再次检查。'};res.writeHead(200,{'Content-Type':'text/event-stream'});res.end(`data: ${JSON.stringify({id:randomUUID(),object:'chat.completion.chunk',created:1,model:'render-fixture',choices:[{index:0,delta,finish_reason:step?'tool_calls':'stop'}]})}\n\ndata: [DONE]\n\n`);});
  await new Promise(r=>remote.listen(0,'127.0.0.1',r));process.env.AGENT_BASE_URL=`http://127.0.0.1:${remote.address().port}/v1`;
  const {createApp}=await import('../dist/app.js');const app=await createApp(true),server=app.getHttpAdapter().getInstance();let cookie='';
  const api=async(method,url,payload)=>{const r=await server.inject({method,url:'/api'+url,payload,headers:{cookie}});assert.ok(r.statusCode<400,r.body);return r;};
  try{
    const auth=await api('POST','/auth/register',{email:'render@test.example',password:'Rendering-test-2026',name:'Render'});cookie=auth.cookies.map(c=>c.name+'='+c.value).join('; ');
    await t.test('Pi receives actual desktop/mobile images and cannot finish before repairing a detected overflow',async()=>{
      const task=(await api('POST','/tasks',{prompt:'检查页面并修复溢出',idempotencyKey:randomUUID()})).json();let done;
      for(let i=0;i<800;i++){done=(await api('GET','/tasks/'+task.id)).json();if(!['queued','running'].includes(done.status))break;await delay(100);}
      assert.equal(done.status,'completed',JSON.stringify({error:done.error,tools:done.events.filter(e=>e.type==='tool_end').map(e=>e.data)}));const reviews=done.events.filter(e=>e.type==='artifact_review');assert.equal(reviews.length,2);assert.equal(reviews[0].data.passed,false);assert.equal(reviews[1].data.passed,true);
      assert.ok(done.events.some(e=>e.type==='tool_end'&&e.data.name==='finish_task'&&e.data.error));
      const modelImages=requests.flatMap(r=>r.messages).flatMap(m=>Array.isArray(m.content)?m.content:[])
        .filter(part=>part.type==='image_url').map(part=>part.image_url?.url).filter(url=>/^data:image\/(png|jpeg);base64,/.test(url||''));
      assert.ok(modelImages.length>=2,'Real desktop and mobile images must reach the provider');
      const widths=modelImages.map(url=>imageSize(Buffer.from(url.split(',')[1],'base64')).width);
      assert.ok(widths.includes(1440),'Desktop image bytes must retain the actual viewport');
      assert.ok(widths.some(width=>width>0&&width<600),'Mobile image bytes must reach the provider');
      assert.ok(!JSON.stringify(done.events).includes('data:image/'));
      const file=reviews[1].data.files[0],download=await api('GET',`/files/${file.id}/download`);assert.equal(imageSize(download.rawPayload).width,1440);
    });
    await t.test('LibreOffice and Poppler render real document pages and reject out-of-range pages',async()=>{
      const bytes=await new OfficeService().generate('docx',{path:'report.docx',title:'Rendering evidence',sections:[{paragraphs:['Actual document render.']}]}),sandbox=app.get(SandboxService);
      const config={kind:'review',path:'input/report.docx',outputDir:'review',pages:[1],files:[{name:'input/report.docx',data:bytes.toString('base64')}]};
      const output=await sandbox.run(config);assert.equal(output.result.totalPages,1);assert.equal(output.files.length,1);assert.equal(imageSize(Buffer.from(output.files[0].data,'base64')).type,'png');
      await assert.rejects(sandbox.run({...config,pages:[2]}),/page does not exist/);
    });
  }finally{await app.close();remote.closeAllConnections();await new Promise(r=>remote.close(r));await rm(dir,{recursive:true,force:true});}
});
