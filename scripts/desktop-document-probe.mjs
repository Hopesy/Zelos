// Sent to the packaged Node runtime over stdin; imports resolve from its service directory.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {readCad} from './dist/cad-mcp.mjs';
import PDFDocument from 'pdfkit';
import { McpRuntime } from './dist/mcp-runtime.js';
import {OcrService} from './dist/ocr.js';
import {createCanvas,GlobalFonts} from '@napi-rs/canvas';
import {prepareBuiltinCapability} from './dist/builtin-capabilities.mjs';

const root = process.env.ZELOS_DOCUMENT_PROBE_ROOT;
await mkdir(root, { recursive: true });
for(const name of ['cad','ocr']){
  const prepared=await Promise.all(Array.from({length:4},()=>prepareBuiltinCapability(name)));
  assert.ok(prepared.every(value=>value===prepared[0]));
  await assert.rejects(prepareBuiltinCapability(name,{signal:AbortSignal.abort()}),{name:'AbortError'});
}
const ocr=new OcrService();
try{
  GlobalFonts.registerFromPath(join(process.env.SystemRoot||'C:/Windows','Fonts','msyh.ttc'),'ProbeChinese');
  for(const [language,text]of [['eng','LOCAL BUDGET 12800'],['chi_sim','端子编号 X1 12800']]){
    const canvas=createCanvas(1100,200),context=canvas.getContext('2d');
    context.fillStyle='#fff';context.fillRect(0,0,1100,200);context.fillStyle='#000';context.font='64px ProbeChinese';context.fillText(text,20,120);
    const image=join(root,language+'.png');await writeFile(image,canvas.toBuffer('image/png'));
    const result=await ocr.read(image,language+'.png',language);assert.match(result.content,/12800/);
    if(language==='chi_sim')assert.match(result.content,/端\s*子/);
  }
}finally{await ocr.onApplicationShutdown();}
const drawing = join(root, '打包检查.dwg');
await writeFile(drawing, cadFixture);
const inventory=await readCad({source:drawing,output:join(root,'cad-pages'),maxSide:1200});
assert.ok(inventory.layouts.some(layout=>layout.pages.length));
assert.ok(inventory.layouts.flatMap(layout=>layout.pages).every(page=>page.imageSha256&&page.svgSha256));

const pdf = new PDFDocument({ size: [200, 200] }), chunks = [];
const bytes = new Promise((resolve, reject) => { pdf.on('data', part => chunks.push(part)); pdf.on('end', () => resolve(Buffer.concat(chunks))); pdf.on('error', reject); });
pdf.text('Packaged PDF proof'); pdf.end();
const path = join(root, '打包检查.pdf'); await writeFile(path, await bytes);
const runtime = new McpRuntime();
const preparationEvents=[];
try {
  const input = { connection: { transport: 'stdio', command: 'zelos-document-mcp', args: ['pdf'], env: {} },
    cwd: root, stateDir: join(root, 'state'), cloud: false, timeoutMs: 20000, sessionKey: 'package-pdf' };
  const rendered = await runtime.request({ ...input, operation: { action: 'call', tool: 'inspect',
    args: { operation: 'render_page', sources: [{ path, pages: [1] }], include_image: true } } });
  assert.ok(!rendered.isError, JSON.stringify(rendered)); assert.ok(rendered.content.some(part => part.type === 'image'));
  const cadInput = { ...input, connection: { ...input.connection, args: ['cad'] }, sessionKey: 'package-cad' };
  const cad = await runtime.request({ ...cadInput, operation: { action: 'call', tool: 'dwg.open_file',
    args: { rootUri: pathToFileURL(root).href, relativePath: '打包检查.dwg' } } },undefined,value=>preparationEvents.push(value));
  assert.ok(!cad.isError, JSON.stringify(cad));
  assert.ok(preparationEvents.some(value=>value.details?.runtimePreparation?.phase==='ready'&&value.content?.[0]?.type==='text'));
  const view = await runtime.request({ ...cadInput, operation: { action: 'call', tool: 'dwg.render_view',
    args: { documentId: cad.structuredContent.documentId, target: { kind: 'model' }, format: 'png', width: 600, height: 400, background: 'white' } } });
  assert.ok(!view.isError, JSON.stringify(view)); assert.ok(view.content.some(part => part.type === 'image'));
  console.log('packaged-documents-passed');
} finally { await runtime.close(); }
