import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,copyFile,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {checkCad,readCad} from '../src/cad-mcp.mjs';

const fixtures=new URL('../../../tests/tooling/fixtures/',import.meta.url);
const hash=data=>createHash('sha256').update(data).digest('hex');
test('native DWG MCP conversion and fresh-session verification',async t=>{
  const root=await mkdtemp(join(tmpdir(),'zelos-cad-mcp-中文 '));
  t.after(()=>rm(root,{recursive:true,force:true}));
  assert.equal((await checkCad()).ready,true);
  const source=join(root,'原始 图纸.dwg');
  await copyFile(new URL('release-probe.dwg',fixtures),source);
  const before=hash(await readFile(source));
  const converted=await readCad({source,output:join(root,'pages'),maxSide:1200});
  const verified=await readCad({source,maxSide:1200});
  assert.deepEqual(converted,verified,'independent sessions must produce the same evidence');
  assert.equal(converted.sourceSha256,before);
  assert.equal(hash(await readFile(source)),before);
  assert.equal(converted.layouts.find(l=>l.name==='Model').entityCount,2);
  assert.ok(converted.layouts.some(l=>l.paperSpace&&l.emptyVerified&&!l.pages.length));
  const pages=converted.layouts.flatMap(l=>l.pages);assert.equal(pages.length,1);
  for(const page of pages){
    assert.deepEqual(page.quality.issues,[]);
    assert.equal(hash(await readFile(join(root,'pages',page.svg))),page.svgSha256);
    assert.equal(hash(await readFile(join(root,'pages',page.image))),page.imageSha256);
  }
});

test('DXF paginates 1007 entities, expands nested block coverage and includes paper viewport',async()=>{
  const result=await readCad({source:new URL('cad-mcp-layouts.dxf',fixtures),maxSide:1200});
  const model=result.layouts.find(l=>l.name==='Model'),paper=result.layouts.find(l=>l.name==='Terminal Layout');
  assert.equal(model.entityCount,1007);assert.equal(model.sourceHandles.length,1007);
  assert.equal(model.pages[0].renderedEntities,1008);assert.deepEqual(model.pages[0].quality.issues,[]);
  assert.equal(paper.viewportCount,1);assert.equal(paper.entityCount,2);
  assert.equal(paper.pages.length,1);assert.deepEqual(paper.pages[0].quality.issues,[]);
});

test('bad drawing, cancellation and upstream Unicode corruption fail explicitly',async t=>{
  const root=await mkdtemp(join(tmpdir(),'zelos-cad-invalid-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const source=join(root,'bad.dwg');await writeFile(source,'invalid drawing');
  await assert.rejects(readCad({source}));
  await assert.rejects(readCad({source},AbortSignal.abort()),{name:'AbortError'});
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),50);
  try{await assert.rejects(readCad({source:new URL('cad-mcp-layouts.dxf',fixtures)},controller.signal));}
  finally{clearTimeout(timer);}
  assert.equal((await checkCad()).ready,true,'cancellation must permit a new native session');
  await assert.rejects(readCad({source:new URL('cad-mcp-unicode.dxf',fixtures)}),/编码异常/);
});
