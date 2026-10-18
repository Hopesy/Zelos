import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { visionImage } from '../dist/vision.js';
import { answerTitleRequest } from './helpers/model-title-fixture.mjs';

test('vision sends bounded images and image tool results through the native Pi provider', {timeout:60000}, async t => {
  const dir=await mkdtemp(join(tmpdir(),'zelos-vision-'));
  Object.assign(process.env,{DATA_DIR:dir,DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',AGENT_MODEL:'vision-fixture',AGENT_API_KEY:'fixture-vision-only',AGENT_PROVIDER:'openai-completions'});
  let vision=true, imagePath='', requests=[];
  const remote=createServer(async(req,res)=>{
    let raw=''; for await (const part of req) raw+=part;
    const input=JSON.parse(raw); if(answerTitleRequest(input,res))return; requests.push(input);
    const calls=input.messages.flatMap(m=>m.tool_calls||[]);
    const name=!calls.length?'view_image':'finish_task';
    const args=name==='view_image'?{path:imagePath}:{outcome:'completed',summary:'图片已实际传入模型',checks:[{label:'图片协议',passed:true,evidence:'输入附件与查看工具均返回了图片内容'}]};
    const delta=vision&&calls.length<2?{role:'assistant',tool_calls:[{index:0,id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}}]}:{role:'assistant',content:vision?'图片协议验收完成':'当前为文本模型'};
    res.writeHead(200,{'Content-Type':'text/event-stream'});res.end(`data: ${JSON.stringify({id:'vision',object:'chat.completion.chunk',created:1,model:'vision-fixture',choices:[{index:0,delta,finish_reason:delta.tool_calls?'tool_calls':'stop'}]})}\n\ndata: [DONE]\n\n`);
  });
  await new Promise(r=>remote.listen(0,'127.0.0.1',r));process.env.AGENT_BASE_URL=`http://127.0.0.1:${remote.address().port}/v1`;
  const {createApp}=await import('../dist/app.js'), {FilesService}=await import('../dist/files.js');
  const app=await createApp(true),server=app.getHttpAdapter().getInstance();let cookie='';
  const api=async(method,url,payload)=>{const r=await server.inject({method,url:'/api'+url,payload,headers:{cookie}}); assert.ok(r.statusCode<400,r.body);return r;};
  try {
    const user=await api('POST','/auth/register',{email:'vision@test.example',password:'Vision-test-only-2026',name:'Vision'});cookie=user.cookies.map(c=>c.name+'='+c.value).join('; ');
    const canvas=createCanvas(1800,1200),context=canvas.getContext('2d');context.fillStyle='#ef4444';context.fillRect(0,0,1800,1200);
    const file=await app.get(FilesService).put(user.json().id,'color.png',canvas.toBuffer('image/png'));imagePath=`input/${file.id.slice(0,8)}-color.png`;
    const configure=()=>api('POST','/models',{provider:'openai-completions',model:'vision-fixture',baseUrl:process.env.AGENT_BASE_URL,apiKey:'',options:vision ? {} : {vision:false}});
    const run=async()=>{requests=[];const task=(await api('POST','/tasks',{prompt:'查看附件颜色，再用 view_image 复核',fileIds:[file.id],idempotencyKey:randomUUID()})).json();for(let i=0;i<400;i++){const done=(await api('GET','/tasks/'+task.id)).json();if(!['queued','running'].includes(done.status))return done;await delay(30);}throw Error('timeout');};
    await t.test('attachment and view_image both reach the provider, diagnostics exclude base64',async()=>{
      const configured=await configure();assert.equal(configured.json().options.vision,true);const done=await run();assert.equal(done.status,'completed',done.error);
      const imageParts=requests[0].messages.flatMap(m=>Array.isArray(m.content)?m.content:[]).filter(c=>c.type==='image_url');assert.equal(imageParts.length,1);
      const encoded=imageParts[0].image_url.url.split(',')[1],decoded=await loadImage(Buffer.from(encoded,'base64'));assert.equal(decoded.width,1800,'unknown models retain original pixels until native model limits require resizing');assert.match(imageParts[0].image_url.url,/^data:image\/png/);
      assert.ok(requests.slice(1).some(r=>r.messages.flatMap(m=>Array.isArray(m.content)?m.content:[]).filter(c=>c.type==='image_url').length>=2));
      assert.ok(!JSON.stringify(done.events).includes(encoded.slice(100,250)));
      assert.ok(done.events.some(e=>e.type==='tool_end'&&e.data.name==='view_image'&&e.data.output.text.includes('图片数据不写入执行日志')));
    });
    await t.test('text-only configuration does not send image bytes or advertise image tool',async()=>{vision=false;await configure();const done=await run();assert.equal(done.status,'completed');assert.ok(!JSON.stringify(requests).includes('data:image/'));assert.ok(!requests[0].tools.some(t=>t.function.name==='view_image'));});
    await t.test('invalid and oversized images fail before decoding',async()=>{
      const invalid=join(dir,'bad.png');await writeFile(invalid,'not an image');await assert.rejects(visionImage(invalid),/格式/);
      const huge=Buffer.from(canvas.toBuffer('image/png'));huge.writeUInt32BE(100000,16);await writeFile(invalid,huge);await assert.rejects(visionImage(invalid),/尺寸/);
    });
  } finally {await app.close();remote.closeAllConnections();await new Promise(r=>remote.close(r));await rm(dir,{recursive:true,force:true});}
});
