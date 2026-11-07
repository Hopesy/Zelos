// Build and exercise the actual detached closures, then release all scratch data.
import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile,copyFile,stat} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import {prepareDocumentCapabilities} from './prepare-document-capabilities.mjs';
import {withBuildScratch,requireBuildSpace} from './build-scratch.mjs';
import {importCapability,prepareCapability} from '../apps/server/src/capability-artifacts.mjs';
import {resolveDocumentMcp} from '../apps/server/src/document-mcp-command.mjs';
import {McpRuntime} from '../apps/server/dist/mcp-runtime.js';

const root=resolve(fileURLToPath(new URL('../',import.meta.url))),scratch=join(root,'apps/desktop/.stage/document-verification');
const reportPath=resolve(process.argv[2]||join(root,'logs/document-capabilities-verification.json'));
const require=createRequire(join(root,'apps/server/package.json')),PDFDocument=require('pdfkit');
const report={createdAt:new Date().toISOString(),node:process.version,platform:process.platform,arch:process.arch,entries:[],scratchCleaned:false};
await requireBuildSpace(scratch);
await withBuildScratch(scratch,'verify-',async directory=>{
  // Build serially and use each package's normal runtime and MCP implementation.
  for(const [name,kind] of [['pdf-connector','pdf'],['cad','cad']]){
    const entry=await withBuildScratch(directory,kind+'-',async temporary=>{
      const [built]=await prepareDocumentCapabilities(join(root,'apps/server'),temporary,undefined,{names:[name],scratchRoot:join(temporary,'build')});
      const manifestPath=join(temporary,'capabilities',built.manifest),manifest=JSON.parse(await readFile(manifestPath,'utf8'));
      assert.ok(manifest.files.every(file=>!/@dmytro-prototypes|@sylphx|anymd/.test(file.path)));
      const cache=join(temporary,'cache'),{name:_importedName,...ref}=await importCapability(manifestPath,cache);
      const prepared=await prepareCapability(ref,cache),workspace=join(temporary,'中文 图纸');await mkdir(workspace);
      const originalFetch=globalThis.fetch;
      globalThis.fetch=()=>{throw Error('Offline acceptance: unexpected download');};
      try{
        const concurrent=await Promise.all(Array.from({length:4},()=>prepareCapability(ref,cache)));
        assert.ok(concurrent.every(value=>value.runtime===prepared.runtime));
        if(kind==='cad'&&process.platform==='win32'){
          const python=join(prepared.runtime,'python/python.exe'),bytes=await readFile(python);
          await writeFile(python,Buffer.alloc(bytes.length));
          await prepareCapability(ref,cache);assert.deepEqual(await readFile(python),bytes);
        }
      }finally{globalThis.fetch=originalFetch;}
      const source=join(workspace,kind==='pdf'?'端子排.pdf':'端子排.dxf');
      if(kind==='cad')await copyFile(join(root,'tests/tooling/fixtures/cad-mcp-unicode.dxf'),source);
      else {
        const pdf=new PDFDocument({size:[200,300]}),chunks=[];
        const done=new Promise((res,rej)=>{pdf.on('data',chunk=>chunks.push(chunk));pdf.on('end',()=>res(Buffer.concat(chunks)));pdf.on('error',rej);});
        pdf.text('Capability PDF');pdf.end();await writeFile(source,await done);
      }
      const profile=join(temporary,'empty-profile');await mkdir(profile);
      const env={PATH:join(temporary,'empty-path'),Path:join(temporary,'empty-path'),LOCALAPPDATA:profile,APPDATA:profile,USERPROFILE:profile,HOME:profile,RECAD_PYTHON:'',PYTHONHOME:'',PYTHONPATH:''};
      const connection=resolveDocumentMcp({transport:'stdio',command:'zelos-document-mcp',args:[kind],env},workspace,prepared.runtime,join(temporary,'document-state'));
      assert.ok(connection.args[0].startsWith(prepared.runtime));
      if(kind==='cad'&&process.platform==='win32')assert.equal(connection.args.at(-1),join(prepared.runtime,'python','python.exe'));
      let runtime=new McpRuntime();
      try{
        const input={connection,cwd:workspace,stateDir:join(temporary,'state'),cloud:false,timeoutMs:90000,sessionKey:'packaged-'+kind};
        const scan=await runtime.request({...input,operation:{action:'scan'}});
        const data=value=>{assert.equal(!!value.isError,false,JSON.stringify(value));assert.equal(value.structuredContent.ok,true);return value.structuredContent.data;};
        const call=(name,args)=>runtime.request({...input,operation:{action:'call',tool:kind+'_'+name,args}});
        const opened=data(await call('open_document',{source:{kind:'local-file',path:source}})),jobId=randomUUID();
        data(await call('render',{documentId:opened.documentId,jobId,...(kind==='pdf'?{pages:[1],dpi:100}:{print:{paperWidthMm:60,paperHeightMm:40,window:{min:{x:0,y:0},max:{x:100,y:80}},dpi:300}})}));
        const job=data(await call('job_wait',{jobId,timeoutMs:30000}));assert.equal(job.status,'succeeded',JSON.stringify(job));
        const png=job.result.artifacts.find(file=>file.name.endsWith('.png'));assert.ok(png);
        const image=await call('read_artifact',{jobId,name:png.name,mode:'image'});data(image);assert.ok(image.content.some(part=>part.type==='image'&&part.data.length>100));
        const exported=data(await call('read_artifact',{jobId,name:png.name,mode:'export'}));assert.equal((await stat(exported.path)).size,png.bytes);
        await runtime.close();runtime=new McpRuntime();
        const recovered=data(await call('job_status',{jobId}));assert.deepEqual(recovered.result,job.result);
        return {name,kind,package:kind==='pdf'?'zelos-repdf@0.1.0':'zelos-recad@0.1.0',archiveBytes:built.bytes,unpackedBytes:manifest.files.reduce((n,f)=>n+f.bytes,0),files:manifest.files.length,
          manifestSha256:ref.manifest.sha256,tools:scan.tools.map(tool=>tool.name),rendered:true,imageRead:true,exported:true,recovered:true,
          systemPythonHidden:true,emptyUserData:true,offlineConcurrentReuse:true,pythonCorruptionRepaired:kind==='cad'&&process.platform==='win32'};
      } finally {await runtime.close();}
    });
    report.entries.push(entry);
  }
});
report.scratchCleaned=true;await mkdir(resolve(reportPath,'..'),{recursive:true});await writeFile(reportPath,JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({report:reportPath,entries:report.entries.map(({name,archiveBytes,unpackedBytes,files})=>({name,archiveBytes,unpackedBytes,files})),scratchCleaned:report.scratchCleaned}));
