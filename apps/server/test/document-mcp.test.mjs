import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import PDFDocument from 'pdfkit';
import { McpRuntime } from '../dist/mcp-runtime.js';
import { LocalExecutor } from '../dist/executor/local.js';
import { documentMcpCatalog } from '../dist/document-mcp-catalog.mjs';
import { mcpToolDigest } from '../dist/mcp-catalog.js';

test('CAD MCP opens and renders Unicode workspace/file paths without widening roots', {timeout:60000, skip:!process.env.ZELOS_TEST_DOCUMENT_DWG}, async t => {
  const directory=await mkdtemp(join(tmpdir(),'zelos-cad-unicode-')),root=join(directory,'中文 工作空间'),nested=join(root,'电气图纸');
  await mkdir(nested,{recursive:true});
  await copyFile(process.env.ZELOS_TEST_DOCUMENT_DWG,join(nested,'端子排图.dwg'));
  await copyFile(process.env.ZELOS_TEST_DOCUMENT_DWG,join(directory,'outside.dwg'));
  const runtime=new McpRuntime();
  t.after(async()=>{await runtime.close();assert.ok(relative(resolve(tmpdir()),resolve(directory)).startsWith('zelos-cad-unicode-'));await rm(directory,{recursive:true,force:true});});
  const input={connection:{transport:'stdio',command:'zelos-document-mcp',args:['cad'],env:{}},cwd:root,stateDir:join(directory,'state'),cloud:false,timeoutMs:20000,sessionKey:'unicode-cad'};
  const call=(tool,args)=>runtime.request({...input,operation:{action:'call',tool,args}});
  const opened=await call('dwg.open_file',{rootUri:pathToFileURL(root).href,relativePath:'电气图纸/端子排图.dwg'});
  assert.equal(opened.isError,false,JSON.stringify(opened));
  assert.equal(opened.structuredContent.relativePath,'电气图纸/端子排图.dwg');
  const documentId=opened.structuredContent.documentId;assert.ok(documentId);
  const image=await call('dwg.render_view',{documentId,target:{kind:'model'},format:'png',width:1200,height:900,background:'white'});
  assert.equal(image.isError,false);assert.ok(image.content.some(part=>part.type==='image'&&part.data.length>100));
  const geometry=JSON.parse(image.content.find(part=>part.type==='text').text);
  assert.deepEqual(geometry.renderedRegion,image.structuredContent.renderedRegion);
  assert.ok(geometry.renderedRegion.min.length===2&&geometry.width===1200);
  const outside=await call('dwg.open_file',{rootUri:pathToFileURL(root).href,relativePath:'../outside.dwg'});
  assert.equal(outside.isError,true,'source root isolation remains enforced');
  await call('dwg.close_file',{documentId});
});

test('document MCP: native schemas, real images, saved evidence and document-session isolation', { timeout: 90000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-document-mcp-')), root = join(directory, 'work'); await mkdir(root);
  let rt, executor;
  t.after(async () => { await executor?.close(); await rt?.close(); assert.ok(relative(tmpdir(), directory).startsWith('zelos-document-mcp-')); await rm(directory, { recursive: true, force: true }); });
  const pdf = new PDFDocument({size:[800,1000],margin:20}), chunks=[];
  const bytes=new Promise((done,reject)=>{pdf.on('data',chunk=>chunks.push(chunk));pdf.on('end',()=>done(Buffer.concat(chunks)));pdf.on('error',reject);});
  pdf.fontSize(11); for (let i=0;i<65;i++) pdf.text(`Terminal circuit ${i} - T${i} A${i} / Evidence for rendering test`,30,30+i*14);
  pdf.end();await writeFile(join(root,'drawing.pdf'),await bytes);
  rt = new McpRuntime();
  const input = { connection:{transport:'stdio',command:'zelos-document-mcp',args:['pdf'],env:{},exposure:'deferred'},cwd:root,stateDir:join(directory,'state'),cloud:false,timeoutMs:15000,sessionKey:'pdf' };
  const catalog = await rt.request({...input,operation:{action:'scan'}});
  assert.deepEqual(catalog.tools.map(mcpToolDigest),documentMcpCatalog.pdf.map(mcpToolDigest));
  const render = {action:'call',tool:'inspect',args:{operation:'render_page',sources:[{path:join(root,'drawing.pdf'),pages:[1]}],include_image:true,scale:1.5}};
  const result = await rt.request({...input,operation:render});assert.equal(result.isError,false);assert.ok(result.content.some(part=>part.type==='image'&&part.data.length>64000));
  const rejected=await rt.request({...input,operation:{action:'call',tool:'read',args:{source:join(directory,'outside.pdf'),images:'none',revisions:'accept',transcript:false,download_asr_model:false}}});
  assert.equal(rejected.isError,true);assert.equal(rejected.structuredContent.error,'request_rejected');
  assert.match(rejected.content.map(part=>part.text||'').join('\n'),/Access denied|outside/);
  const grant={id:randomUUID(),name:'MCP evidence',root};executor=new LocalExecutor(join(directory,'executor'),[grant],async()=>true);
  const local = await executor.execute({version:2,id:randomUUID(),taskId:randomUUID(),runId:randomUUID(),workspaceId:grant.id,tool:'mcp_request',authorized:true,deadline:Date.now()+30000,args:{serverId:randomUUID(),version:1,connection:input.connection,operation:render,timeoutMs:15000}});
  assert.equal(local.status,'completed',JSON.stringify(local.error));assert.equal(local.result.isError,false);assert.equal(local.result.details.images.length,1);
  assert.deepEqual(await readFile(resolve(root,local.result.details.images[0].path)),Buffer.from(local.result.content.find(part=>part.type==='image').data,'base64'));
  if(process.env.ZELOS_TEST_DOCUMENT_CLOUD==='1'){
    const cloud={...input,cloud:true,sessionKey:'cloud-pdf',container:{image:process.env.SANDBOX_IMAGE||'zelos-app:0.1.0',mounts:[`type=bind,src=${root},dst=/work`],cwd:'/work',namespace:'document-verify'}};
    const value=await rt.request({...cloud,operation:{...render,args:{...render.args,sources:[{path:'/work/drawing.pdf',pages:[1]}]}}});assert.equal(value.isError,false);assert.ok(value.content.some(part=>part.type==='image'&&part.data.length>64000));
    if(process.env.ZELOS_TEST_DOCUMENT_DWG){
      await copyFile(process.env.ZELOS_TEST_DOCUMENT_DWG,join(root,'drawing.dwg'));
      const cad={...cloud,connection:{...cloud.connection,args:['cad']},sessionKey:'cloud-cad'};
      const opened=await rt.request({...cad,operation:{action:'call',tool:'dwg.open_file',args:{rootUri:'file:///work',relativePath:'drawing.dwg'}}});assert.equal(opened.isError,false);const documentId=opened.structuredContent.documentId;
      const image=await rt.request({...cad,operation:{action:'call',tool:'dwg.render_view',args:{documentId,target:{kind:'model'},width:1600,height:1200,format:'png'}}});assert.equal(image.isError,false);assert.ok(image.content.some(part=>part.type==='image'));
      const foreign=await rt.request({...cad,sessionKey:'other-task',operation:{action:'call',tool:'dwg.list_render_views',args:{documentId}}});assert.equal(foreign.isError,true);
    }
  }
});
