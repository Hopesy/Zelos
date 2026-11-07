import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile, copyFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, relative } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import PDFDocument from 'pdfkit';
import { McpRuntime } from '../dist/mcp-runtime.js';
import { validateMcpCatalog } from '../dist/mcp-catalog.js';

for (const kind of ['pdf', 'cad']) test(`${kind}: published MCP schemas, Unicode input, durable jobs across restart, images and root isolation`, {timeout:90000}, async t => {
  const directory=await mkdtemp(join(tmpdir(),'zelos-document-mcp-')),root=join(directory,'中文 图纸');await mkdir(root);
  let runtime=new McpRuntime();
  t.after(async()=>{await runtime.close();assert.equal(relative(resolve(tmpdir()),resolve(directory)).startsWith('zelos-document-mcp-'),true);await rm(directory,{recursive:true,force:true});});
  const source=join(root,kind==='pdf'?'端子排.pdf':'端子排.dxf');
  if(kind==='pdf') {
    const pdf=new PDFDocument({size:[400,600],margin:20}),chunks=[];
    const data=new Promise((done,reject)=>{pdf.on('data',chunk=>chunks.push(chunk));pdf.on('end',()=>done(Buffer.concat(chunks)));pdf.on('error',reject);});
    pdf.fontSize(14).text('Terminal X1: 01 02 03',30,30);pdf.rect(25,25,230,100).stroke();
    pdf.addPage().text('Terminal X2: 11 12 13',30,30);pdf.end();await writeFile(source,await data);
  }else await copyFile(new URL('../../../tests/tooling/fixtures/cad-mcp-unicode.dxf',import.meta.url),source);
  const env=kind==='cad'&&process.env.RECAD_PYTHON?{RECAD_PYTHON:process.env.RECAD_PYTHON}:{};
  const input={connection:{transport:'stdio',command:'zelos-document-mcp',args:[kind],env},cwd:root,stateDir:join(directory,'state'),cloud:false,timeoutMs:45000,sessionKey:kind};
  const call=(name,args,options={})=>runtime.request({...input,...options,operation:{action:'call',tool:`${kind}_${name}`,args}});
  const data=result=>{assert.equal(!!result.isError,false,JSON.stringify(result));assert.equal(result.structuredContent.ok,true);return result.structuredContent.data;};
  const catalog=await runtime.request({...input,operation:{action:'scan'}});
  const tools=validateMcpCatalog(catalog.tools);
  for(const name of ['open_document','render','job_wait','read_artifact']) {
    const tool=tools.find(tool=>tool.name===`${kind}_${name}`);
    assert.ok(tool,`Published ${kind} MCP exposes ${name}`);
    assert.equal(tool.inputSchema.type,'object');
  }
  const opened=data(await call('open_document',{source:{kind:'local-file',path:source}}));assert.ok(opened.documentId);
  const foreignFile=join(directory,'outside.'+kind);await copyFile(source,foreignFile);
  const rejected=await call('open_document',{source:{kind:'local-file',path:foreignFile}});assert.equal(rejected.isError,true);assert.equal(rejected.structuredContent.error.code,'PATH_DENIED');
  const jobId=randomUUID(),args={documentId:opened.documentId,jobId,...(kind==='pdf'?{pages:[1],dpi:100}:{print:{paperWidthMm:60,paperHeightMm:40,window:{min:{x:0,y:0},max:{x:100,y:80}},dpi:300}})};
  data(await call('render',args));
  const completed=data(await call('job_wait',{jobId,timeoutMs:30000}));assert.equal(completed.status,'succeeded',JSON.stringify(completed));
  const artifact=completed.result.artifacts.find(a=>a.name.endsWith('.png'));assert.ok(artifact,JSON.stringify(completed));
  const image=await call('read_artifact',{jobId,name:artifact.name,mode:'image'});data(image);
  assert.ok(image.content.some(p=>p.type==='image'&&p.data.length>100));
  const exported=data(await call('read_artifact',{jobId,name:artifact.name,mode:'export'}));
  assert.deepEqual(await readFile(exported.path),Buffer.from(image.content.find(p=>p.type==='image').data,'base64'));
  const replay=data(await call('render',args));assert.equal(replay.jobId,jobId);
  const other=await call('open_document',{source:{kind:'document',documentId:opened.documentId}},{sessionKey:kind+'-other'});assert.equal(other.isError,true);
  await t.test('real MCP exports enter the same XDTerminal page/coordinate workflow',async()=>{
    const pdfCall=async(name,args)=>data(await runtime.request({...input,sessionKey:'page-preparation',
      connection:{transport:'stdio',command:'zelos-document-mcp',args:['pdf'],env:{}},operation:{action:'call',tool:'pdf_'+name,args}}));
    let origin=completed;
    if(kind==='pdf'){
      const jobId=randomUUID();data(await call('export_pages',{documentId:opened.documentId,jobId,pages:'all'}));
      origin=data(await call('job_wait',{jobId,timeoutMs:30000}));
    }
    assert.equal(origin.status,'succeeded');
    const originPath=join(root,'source-job.json');await writeFile(originPath,JSON.stringify(origin));
    const pages=[];
    for(const artifact of origin.result.artifacts.filter(a=>a.name.endsWith('.pdf'))){
      const exported=data(await call('read_artifact',{jobId:origin.id,name:artifact.name,mode:'export'}));
      const document=await pdfCall('open_document',{source:{kind:'local-file',path:exported.path}}),jobId=randomUUID();
      await pdfCall('prepare',{documentId:document.documentId,jobId,pages:[1],dpi:100});
      const prepared=await pdfCall('job_wait',{jobId,timeoutMs:30000});assert.equal(prepared.status,'succeeded');
      const job=join(root,'prepare-'+pages.length+'.json');await writeFile(job,JSON.stringify(prepared));
      const artifacts={};for(const item of prepared.result.artifacts)artifacts[item.name]=(await pdfCall('read_artifact',{jobId,name:item.name,mode:'export'})).path;
      const geometryId=randomUUID();await pdfCall('page_evidence',{documentId:document.documentId,jobId:geometryId,pages:[1]});
      const geometryJob=await pdfCall('job_wait',{jobId:geometryId,timeoutMs:30000});assert.equal(geometryJob.status,'succeeded');
      const geometryPath=join(root,'geometry-'+pages.length+'.json');await writeFile(geometryPath,JSON.stringify(geometryJob));
      const geometryFile=await pdfCall('read_artifact',{jobId:geometryId,name:'page-001-evidence.json',mode:'export'});
      pages.push({page:pages.length+1,sourceJob:originPath,sourceArtifact:artifact.name,pdf:exported.path,job,artifacts,
        geometry:{job:geometryPath,artifact:geometryFile.path}});
    }
    assert.equal(pages.length,kind==='pdf'?2:1);
    const plan={source,sourceSha256:createHash('sha256').update(await readFile(source)).digest('hex'),kind,pageCount:pages.length,pages};
    const planPath=join(root,'mcp-plan.json');await writeFile(planPath,JSON.stringify(plan));
    const run=fileURLToPath(new URL('../../../skills/extract-terminal-strip-drawings/scripts/run.mjs',import.meta.url));
    const python=process.env.ZELOS_SKILL_RUNTIME?['--runtime',process.env.ZELOS_SKILL_RUNTIME]:['--python',process.env.ZELOS_SKILL_PYTHON||'python'];
    const invoke=output=>promisify(execFile)(process.execPath,[run,...python,'import_mcp_pages.py','--plan',planPath,'--output-dir',output],{windowsHide:true,maxBuffer:2*1024*1024});
    const output=join(root,'prepared');await invoke(output);
    const index=JSON.parse(await readFile(join(output,'prepared-project.json'),'utf8'));
    assert.equal(index.sourceId,'sha256:'+plan.sourceSha256);assert.deepEqual(index.scope,{kind,pageCount:pages.length});
    for(const page of index.pages){
      const manifest=JSON.parse(await readFile(join(output,page.manifest),'utf8'));
      assert.equal(manifest.source.sha256,page.inputSha256);assert.equal(manifest.page_count,1);
      const views=JSON.parse(await readFile(join(output,page.views),'utf8'));assert.equal(views.coordinate_space,'page_normalized');assert.ok(views.views.length);
      assert.deepEqual(views.views[0].page_bbox_norm,[0,0,1,1]);
      const native=JSON.parse(await readFile(join(output,page.nativeText),'utf8'));assert.equal(native.source_sha256,page.inputSha256);
      if(kind==='pdf')assert.match(JSON.stringify(native),/Terminal/);
      const pageRoot=dirname(join(output,page.manifest)),layoutPath=join(pageRoot,'layout.json');
      await writeFile(layoutPath,JSON.stringify({pages:[{page:1,connection_corridors:[{
        corridor_id:'full-page',bbox_norm:[0,0,1,1],axis:'vertical'
      }]}]}));
      const connection=()=>promisify(execFile)(process.execPath,[run,...python,
        'prepare_connection_views.py','--manifest',join(output,page.manifest),'--layout',layoutPath],
        {windowsHide:true,maxBuffer:2*1024*1024,env:{...process.env,REPDF_URL:'http://127.0.0.1:1'}});
      await connection();
      const connectionViews=JSON.parse(await readFile(join(pageRoot,'connection-view-manifest.json'),'utf8'));
      const geometry=JSON.parse(await readFile(join(pageRoot,connectionViews.vector_geometry),'utf8'));
      assert.equal(geometry.source_pdf.sha256,page.inputSha256);assert.equal(geometry.pages.length,1);
      if(kind==='pdf'&&page.page===1)assert.equal(geometry.pages[0].segments.filter(s=>s.object_type==='rect_edge').length,4,'the independently drawn PDF rectangle retains all four edges');
      if(kind==='cad')assert.equal(geometry.pages[0].segments.length,0,'the Unicode DXF fixture contains one TEXT entity and no vector paths');
      const evidence=join(pageRoot,manifest.native_evidence.pages[0].path),bytes=await readFile(evidence);
      assert.equal(createHash('sha256').update(bytes).digest('hex'),manifest.native_evidence.pages[0].sha256);
      try{await writeFile(evidence,Buffer.concat([bytes,Buffer.from(' ')]));await assert.rejects(connection(),/SHA-256/);}
      finally{await writeFile(evidence,bytes);}
    }
    await assert.rejects(invoke(output),/原有准备结果/);
    await writeFile(planPath,JSON.stringify({...plan,pageCount:plan.pageCount+1}));
    await assert.rejects(invoke(join(root,'incomplete')),/完整页/);
    await writeFile(planPath,JSON.stringify({...plan,sourceSha256:'0'.repeat(64)}));
    await assert.rejects(invoke(join(root,'wrong-source')),/原件 SHA256/);
    await writeFile(planPath,JSON.stringify(plan));
    if(kind==='pdf'){
      const mismatched=structuredClone(plan);mismatched.pages[0].geometry=mismatched.pages[1].geometry;
      await writeFile(planPath,JSON.stringify(mismatched));await assert.rejects(invoke(join(root,'wrong-geometry')),/输入身份一致/);
      const textOnly=structuredClone(plan);for(const page of textOnly.pages)delete page.geometry;
      await writeFile(planPath,JSON.stringify(textOnly));const textOutput=join(root,'text-only');await invoke(textOutput);
      const textManifest=join(textOutput,'page-001/manifest.json'),textLayout=join(textOutput,'layout.json');
      await writeFile(textLayout,JSON.stringify({pages:[{page:1}]}));
      await assert.rejects(promisify(execFile)(process.execPath,[run,...python,'prepare_connection_views.py','--manifest',textManifest,'--layout',textLayout],{windowsHide:true,env:{...process.env,REPDF_URL:'http://127.0.0.1:1'}}),/page_evidence/);
      await writeFile(planPath,JSON.stringify(plan));
    }
    await writeFile(pages[0].artifacts['page-001.png'],'tampered');
    await assert.rejects(invoke(join(root,'rejected')),/SHA256/);
    assert.equal((await readdir(root)).some(name=>name.startsWith('.mcp-prepared-')||name==='rejected'),false);
  });
  await runtime.close();
  assert.deepEqual((await readdir(join(directory,'state','mcp'))).filter(name=>name.startsWith('session-')),[]);
  runtime=new McpRuntime();
  const recovered=data(await call('job_status',{jobId}));assert.equal(recovered.status,'succeeded');
  assert.deepEqual(recovered.result,completed.result);
  assert.equal(data(await call('render',args)).jobId,jobId);
  const recoveredImage=await call('read_artifact',{jobId,name:artifact.name,mode:'image'});data(recoveredImage);
  assert.deepEqual(recoveredImage.content.find(part=>part.type==='image'),image.content.find(part=>part.type==='image'));
  const changedRoot=join(directory,'other-root');await mkdir(changedRoot);
  const changed=await call('job_status',{jobId},{cwd:changedRoot,sessionKey:kind+'-other-root'});assert.equal(changed.isError,true);
});
