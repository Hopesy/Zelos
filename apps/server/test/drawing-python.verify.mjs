import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,rm,readdir,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,relative} from 'node:path';
import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {LocalExecutor} from '../dist/executor/local.js';
import {builtinSkill} from '../dist/builtin-skills.js';
import {skillChecksum} from '../dist/skill-bundle.js';
import {importCapability} from '../dist/capability-artifacts.mjs';
import {exportEmbeddedSkillCapabilities} from '../../../scripts/prepare-skill-capabilities.mjs';

test('desktop pinned Skill prepares private Python, repairs/reuses offline, crops, merges and reads back Excel', {skip:process.platform!=='win32'||process.arch!=='x64',timeout:300000},async t=>{
  const directory=await mkdtemp(join(tmpdir(),'zelos-drawing-python-')),root=join(directory,'中文 图纸'),state=join(directory,'state');
  await mkdir(root);const grant={id:randomUUID(),root,name:'Python acceptance'},taskId=randomUUID(),runId=randomUUID();
  const previousCache=process.env.ZELOS_CAPABILITY_CACHE;process.env.ZELOS_CAPABILITY_CACHE=join(state,'cache','capabilities');
  const executor=new LocalExecutor(state,[grant],async()=>true),originalFetch=globalThis.fetch;
  t.after(async()=>{globalThis.fetch=originalFetch;previousCache===undefined?delete process.env.ZELOS_CAPABILITY_CACHE:process.env.ZELOS_CAPABILITY_CACHE=previousCache;await executor.close();assert.equal(relative(resolve(tmpdir()),resolve(directory)).startsWith('zelos-drawing-python-'),true);await rm(directory,{recursive:true,force:true,maxRetries:3});});
  const call=async(tool,args)=>{
    const result=await executor.execute({version:1,id:randomUUID(),taskId,runId,workspaceId:grant.id,tool,args,authorized:true,deadline:Date.now()+240000});
    assert.equal(result.status,'completed',JSON.stringify(result.error));return result.result;
  };
  const bundle=await builtinSkill('extract-terminal-strip-drawings');
  const installed=await call('install_skill',{...bundle,checksum:skillChecksum(bundle.files)});
  let downloads=0;globalThis.fetch=(...args)=>{downloads++;return originalFetch(...args);};
  const prepare=()=>call('run_skill',{skill:bundle.name,command:'prepare',args:{}});
  const start=Date.now(),first=(await prepare()).value;
  assert.equal(first.ready,true);assert.equal(first.version,'3.12.10');assert.equal(downloads,10);
  const runtime=JSON.parse(await readFile(first.runtime,'utf8'));
  assert.ok(runtime.python.startsWith(state));assert.equal(runtime.versions.pillow,'11.3.0');
  t.diagnostic(JSON.stringify({firstPreparationMs:Date.now()-start,downloads,versions:first.versions}));
  globalThis.fetch=()=>{throw Error('Offline acceptance: unexpected download');};
  const before=await stat(runtime.python),reused=await Promise.all([prepare(),prepare()]);
  assert.equal(reused[0].value.runtime,first.runtime);assert.equal(reused[1].value.runtime,first.runtime);
  assert.equal((await stat(runtime.python)).mtimeMs,before.mtimeMs);
  // Locate by manifest-owned module, independent of cache names.
  let pillowFile;
  for(const path of runtime.paths)if(await stat(join(path,'PIL','__init__.py')).catch(()=>null))pillowFile=join(path,'PIL','__init__.py');
  assert.ok(pillowFile);const original=await readFile(pillowFile);await writeFile(pillowFile,'damaged');
  assert.equal((await prepare()).value.ready,true);assert.deepEqual(await readFile(pillowFile),original);
  const execute=promisify(execFile),options={cwd:root,windowsHide:true,timeout:30000,maxBuffer:2*1024*1024};
  const python=code=>execute(runtime.python,['-I','-B','-c','import sys,json; sys.path[:0]=json.loads(sys.argv[1]); '+code,JSON.stringify(runtime.paths)],options);
  const launch=join(installed.baseDir,'scripts/run.mjs');
  const run=(script,...args)=>execute(process.execPath,[launch,'--runtime',first.runtime,script,...args],options);
  await python('from PIL import Image,ImageDraw; im=Image.new("RGB",(1000,1200),"white"); d=ImageDraw.Draw(im); d.rectangle((100,120,900,1080),outline="black",width=4); d.text((200,250),"001 4n101?",fill="black"); im.save("source.png")');
  await run('prepare_pages.py','source.png','--output-dir','prepared');
  const layout={schema_version:'1.0.0',pages:[{page:1,page_kind:'terminal_drawing',page_kind_confidence:0.99,layout_orientation:'vertical',dominant_text_direction:'horizontal',detected_text_box_count:2,
    terminal_regions:[{region_id:'p001-ts001',bbox_norm:[0.1,0.1,0.9,0.9],orientation:'vertical',order_direction:'top_to_bottom',confidence:0.95,needs_review:false,review_reasons:[]}]}]};
  await writeFile(join(root,'prepared/layout.json'),JSON.stringify(layout));
  await run('crop_terminal_regions.py','--manifest','prepared/manifest.json','--layout','prepared/layout.json','--strip-tile-size','512','--tile-overlap','128');
  const split=JSON.parse(await readFile(join(root,'prepared/crop-manifest.json'),'utf8')).regions[0].tiles;
  assert.equal(split.length,3);assert.equal(split[0].width_px,800);assert.deepEqual(split[0].page_bbox_norm,[0.1,0.1,0.9,632/1200]);
  await run('crop_terminal_regions.py','--manifest','prepared/manifest.json','--layout','prepared/layout.json');
  const crops=JSON.parse(await readFile(join(root,'prepared/crop-manifest.json'),'utf8')),tile=crops.regions[0].tiles[0];
  const empty={value:null,confidence:null,evidence_ids:[],candidates:[],needs_review:false,review_reasons:[]};
  const field=(value,id)=>({...empty,value,confidence:0.95,evidence_ids:[id]});
  const response={schema_version:'1.0.0',page:1,region_id:'p001-ts001',tile_id:tile.tile_id,strip_name:empty,
    evidence:[['number','001',[0.2,0.2,0.36,0.3]],['line','4n101?',[0.4,0.2,0.66,0.3]]].map(([id,text,box])=>({evidence_id:id,page:1,region_id:'p001-ts001',tile_id:tile.tile_id,kind:'text_box',coordinate_space:'tile_normalized',bbox_norm:box,raw_text:text,confidence:0.95,source:'multimodal'})),
    rows:[{row_id:'row-001',sequence_index:1,row_bbox_norm:[0.18,0.18,0.70,0.32],is_partial:false,terminal_no:field('001','number'),left_line:empty,right_line:field('4n101?','line'),jumper:empty,needs_review:false,review_reasons:[]}]};
  await writeFile(join(root,'response.json'),JSON.stringify(response));
  await run('merge_and_validate.py','--manifest','prepared/manifest.json','--layout','prepared/layout.json','--crop-manifest','prepared/crop-manifest.json','--model-response','response.json','--output','prepared/result.json');
  await run('export_results.py','--result','prepared/result.json','--output-dir','delivery');
  const result=JSON.parse(await readFile(join(root,'prepared/result.json'),'utf8'));
  assert.equal(result.terminal_strips[0].rows[0].terminal_no.value,'001');
  const workbook=await python('from pathlib import Path; from openpyxl import load_workbook; p=next(Path("delivery").glob("*.xlsx")); w=load_workbook(p,data_only=True,read_only=True); values=[c for s in w for r in s.iter_rows(values_only=True) for c in r]; assert "001" in values; assert "4n101?" in values; w.close(); print("excel-readback-ok")');
  assert.match(workbook.stdout,/excel-readback-ok/);
  await assert.rejects(run('../outside.py'),/用法/);
  // Explicit caller Python remains usable through the unchanged public option.
  if(process.env.ZELOS_SKILL_PYTHON)assert.match((await execute(process.execPath,[launch,'--python',process.env.ZELOS_SKILL_PYTHON,'project_delivery.py','--help'],options)).stdout,/usage:/i);
  globalThis.fetch=originalFetch;
  const artifacts=join(directory,'offline-package'),entries=await exportEmbeddedSkillCapabilities(bundle,artifacts);
  assert.equal(entries.length,10);
  process.env.ZELOS_CAPABILITY_CACHE=join(state,'offline-cache');
  globalThis.fetch=()=>{throw Error('Offline import acceptance: unexpected download');};
  for(const entry of entries)await importCapability(join(artifacts,entry.manifest),process.env.ZELOS_CAPABILITY_CACHE);
  const offline=(await prepare()).value;assert.equal(offline.ready,true);
  await run('project_delivery.py','--help');
  const mcpEnv={...process.env,ZELOS_SKILL_RUNTIME:offline.runtime};delete mcpEnv.NODE_TEST_CONTEXT;
  const mcp=await execute(process.execPath,['--test','--test-reporter=spec',fileURLToPath(new URL('./document-mcp.test.mjs',import.meta.url))],{...options,timeout:180000,env:mcpEnv});
  assert.match(mcp.stdout,/pass 4/);t.diagnostic(mcp.stdout);
  const packedBytes=entries.reduce((sum,entry)=>sum+entry.bytes,0),metadataBytes=bundle.files.reduce((sum,file)=>sum+Buffer.from(file.data,'base64').length,0);
  let unpackedBytes=0,fileCount=0;
  for(const entry of entries){const manifest=JSON.parse(await readFile(join(artifacts,entry.manifest),'utf8'));unpackedBytes+=manifest.files.reduce((sum,file)=>sum+file.bytes,0);fileCount+=manifest.files.length;}
  for(const file of bundle.files)assert.deepEqual(await readFile(join(installed.baseDir,file.path)),Buffer.from(file.data,'base64'));
  assert.equal((await readdir(join(state,'skill-runs'))).some(name=>name.startsWith('run-')),false);
  t.diagnostic(JSON.stringify({offlineConcurrentReuse:true,corruptionRepaired:true,cropTiles:split.length,mergedTerminal:'001',excelReadback:true,skillFilesUnchanged:bundle.files.length,offlineExportImport:true,packedBytes,unpackedBytes,fileCount,metadataBytes}));
});
