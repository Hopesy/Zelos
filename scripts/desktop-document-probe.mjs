// Sent to the packaged Node runtime over stdin; imports resolve from its service directory.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile, stat } from 'node:fs/promises';
import { join, relative, isAbsolute } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { McpRuntime } from './dist/mcp-runtime.js';
import {OcrService} from './dist/ocr.js';
import {createCanvas,GlobalFonts,loadImage} from '@napi-rs/canvas';
import {prepareBuiltinCapability,builtinCapabilityRequire} from './dist/builtin-capabilities.mjs';

const root = process.env.ZELOS_DOCUMENT_PROBE_ROOT;
await mkdir(root, { recursive: true });
const report={capabilities:[],ocr:[],documents:[]};
for(const name of ['cad','pdf-connector','ocr','documents']){
  const prepared=await Promise.all(Array.from({length:4},()=>prepareBuiltinCapability(name)));
  assert.ok(prepared[0]&&prepared.every(value=>value===prepared[0]),name+' must use its detached capability');
  await assert.rejects(prepareBuiltinCapability(name,{signal:AbortSignal.abort()}),{name:'AbortError'});
  report.capabilities.push(name);
}
const PDFDocument=(await builtinCapabilityRequire('documents'))('pdfkit');
const ocr=new OcrService();
try{
  GlobalFonts.registerFromPath(join(process.env.SystemRoot||'C:/Windows','Fonts','msyh.ttc'),'ProbeChinese');
  for(const [language,text]of [['eng','LOCAL BUDGET 12800'],['chi_sim','端子编号 X1 12800']]){
    const canvas=createCanvas(1100,200),context=canvas.getContext('2d');
    context.fillStyle='#fff';context.fillRect(0,0,1100,200);context.fillStyle='#000';context.font='64px ProbeChinese';context.fillText(text,20,120);
    const image=join(root,language+'.png');await writeFile(image,canvas.toBuffer('image/png'));
    const result=await ocr.read(image,language+'.png',language);assert.match(result.content,/12800/);
    if(language==='chi_sim')assert.match(result.content,/端\s*子/);
    report.ocr.push(language);
  }
}finally{await ocr.onApplicationShutdown();}
const drawing = join(root, '打包检查.dwg');
await writeFile(drawing, cadFixture);

const pdf = new PDFDocument({ size: [200, 200] }), chunks = [];
const bytes = new Promise((resolve, reject) => { pdf.on('data', part => chunks.push(part)); pdf.on('end', () => resolve(Buffer.concat(chunks))); pdf.on('error', reject); });
pdf.text('Packaged PDF proof'); pdf.end();
const path = join(root, '打包检查.pdf'); await writeFile(path, await bytes);
let runtime = new McpRuntime();
try {
  for(const [kind,source] of [['pdf',path],['cad',drawing]]){
    const preparationEvents=[];
    const input={connection:{transport:'stdio',command:'zelos-document-mcp',args:[kind],env:kind==='cad'&&process.env.RECAD_PYTHON?{RECAD_PYTHON:process.env.RECAD_PYTHON}:{}},
      cwd:root,stateDir:join(root,'state'),cloud:false,timeoutMs:90000,sessionKey:'package-'+kind};
    const data=result=>{assert.equal(!!result.isError,false,JSON.stringify(result));assert.equal(result.structuredContent.ok,true);return result.structuredContent.data;};
    const call=(name,args)=>runtime.request({...input,operation:{action:'call',tool:kind+'_'+name,args}});
    const wait=async jobId=>{
      for(let attempt=0;attempt<4;attempt++){
        const job=data(await call('job_wait',{jobId,timeoutMs:30000}));
        if(['succeeded','failed','cancelled'].includes(job.status))return job;
      }
      throw Error(kind+' job still pending after 120 seconds: '+jobId);
    };
    const catalog=await runtime.request({...input,operation:{action:'scan'}},undefined,value=>preparationEvents.push(value));
    for(const name of ['open_document','render','job_wait','job_status','read_artifact',...(kind==='cad'?['inspect']:[])]){
      const tool=catalog.tools.find(tool=>tool.name===kind+'_'+name);assert.ok(tool,name);assert.equal(tool.inputSchema.type,'object');
    }
    assert.ok(preparationEvents.some(value=>value.details?.runtimePreparation?.phase==='ready'&&value.content?.[0]?.type==='text'));
    const opened=data(await call('open_document',{source:{kind:'local-file',path:source}})),jobId=randomUUID();
    let window;
    if(kind==='cad'){
      const inspectId=randomUUID();data(await call('inspect',{documentId:opened.documentId,jobId:inspectId,measureBounds:true}));
      const inspected=await wait(inspectId);assert.equal(inspected.status,'succeeded',JSON.stringify(inspected));
      // Independent original geometry: three lines forming (3,4)-(13,4)-(13,9).
      assert.deepEqual(inspected.result.entityTypes,{LINE:3});
      window=inspected.result.layoutBounds;assert.deepEqual(window,{min:{x:3,y:4},max:{x:13,y:9}});
      const rejectedPath=join(root,'旧生成器检查.dwg');await writeFile(rejectedPath,cadRejectedFixture);
      const rejectedDocument=data(await call('open_document',{source:{kind:'local-file',path:rejectedPath}})),rejectedId=randomUUID();
      data(await call('inspect',{documentId:rejectedDocument.documentId,jobId:rejectedId,measureBounds:true}));
      const rejected=await wait(rejectedId);assert.equal(rejected.status,'failed');assert.equal(rejected.error.code,'DWG_DECODE');
      assert.ok(rejected.diagnostics.some(file=>file.name==='dwg-fallback.json'));
      report.cadIntegrityError=rejected.error.code;
    }
    const args={documentId:opened.documentId,jobId,...(kind==='pdf'?{pages:[1],dpi:100}:{print:{paperWidthMm:100,paperHeightMm:100,window,dpi:300}})};
    data(await call('render',args));
    const completed=await wait(jobId);assert.equal(completed.status,'succeeded',JSON.stringify(completed));
    const artifact=completed.result.artifacts.find(file=>file.name.endsWith('.png'));assert.ok(artifact);
    const result=await call('read_artifact',{jobId,name:artifact.name,mode:'image'});data(result);
    const image=result.content.find(part=>part.type==='image');assert.ok(image);
    const bytes=Buffer.from(image.data,'base64');assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
    const decoded=await loadImage(bytes),canvas=createCanvas(decoded.width,decoded.height),context=canvas.getContext('2d');context.drawImage(decoded,0,0);
    const pixels=context.getImageData(0,0,decoded.width,decoded.height).data;let ink=0;
    for(let offset=0;offset<pixels.length;offset+=4)if(pixels[offset+3]>100&&Math.min(pixels[offset],pixels[offset+1],pixels[offset+2])<230)ink++;
    assert.ok(ink>20&&ink<decoded.width*decoded.height/2,kind+' renders visible content');
    const exported=data(await call('read_artifact',{jobId,name:artifact.name,mode:'export'}));
    const local=relative(root,exported.path);assert.ok(local&&!local.startsWith('..')&&!isAbsolute(local));
    assert.equal((await stat(exported.path)).size,artifact.bytes);assert.deepEqual(await readFile(exported.path),bytes);
    assert.equal(data(await call('render',args)).jobId,jobId);
    await runtime.close();runtime=new McpRuntime();
    const recovered=data(await call('job_status',{jobId}));assert.deepEqual(recovered.result,completed.result);
    report.documents.push({kind,tools:catalog.tools.map(tool=>tool.name),bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),inkPixels:ink,recovered:true,exported:true});
  }
  console.log(JSON.stringify(report));
  console.log('packaged-documents-passed');
} finally { await runtime.close(); }
