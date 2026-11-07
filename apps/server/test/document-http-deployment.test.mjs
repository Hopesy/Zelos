import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,relative,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {randomUUID,createHash} from 'node:crypto';
import {createServer} from 'node:net';
import {request as httpRequest} from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import PDFDocument from 'pdfkit';
import {McpRuntime} from '../dist/mcp-runtime.js';

for(const [kind,engine] of [['pdf','repdf'],['cad','recad']])test(`${engine} HTTP CLI uses deployment host/origin policy and authenticated document tools`,{timeout:60000},async t=>{
  const root=await mkdtemp(join(tmpdir(),'zelos-document-http-')),token=randomUUID(),host=`${engine}-mcp:1877${kind==='cad'?'3':'4'}`,origin='https://drawings.example.test';
  const runtime=new McpRuntime(),prefix=engine.toUpperCase(),env={...process.env};
  for(const key of Object.keys(env))if(/^(RECAD_|REPDF_)/.test(key))delete env[key];
  Object.assign(env,{[prefix+'_TOKEN']:token,TEMP:root,TMP:root,TMPDIR:root});
  if(process.env.RECAD_PYTHON)env.RECAD_PYTHON=process.env.RECAD_PYTHON;
  const probe=createServer();await new Promise(done=>probe.listen(0,'127.0.0.1',done));
  const port=probe.address().port;await new Promise(done=>probe.close(done));
  const entry=fileURLToPath(new URL('../src/command.js',import.meta.resolve(`zelos-${engine}/mcp`)));
  const child=spawn(process.execPath,[entry,'mcp','--transport','http','--backend','local','--host','127.0.0.1','--port',String(port),
    '--data-dir',join(root,'engine'),'--allowed-host',host,'--allowed-host',`127.0.0.1:${port}`,'--allowed-origin',origin],{env,windowsHide:true,stdio:['ignore','pipe','pipe']});
  let output='',exited=false,spawnError;
  child.stdout.on('data',data=>{output=(output+data).slice(-8000);});child.stderr.on('data',data=>{output=(output+data).slice(-8000);});
  child.on('error',error=>{spawnError=error;});
  const ended=new Promise(done=>child.once('exit',()=>{exited=true;done();}));
  t.after(async()=>{
    await runtime.close();
    if(!exited&&!spawnError)child.kill('SIGTERM');
    if(!spawnError)await Promise.race([ended,delay(5000)]);
    assert.ok(exited||spawnError,'HTTP process exited before cleanup');
    assert.equal(relative(resolve(tmpdir()),resolve(root)).startsWith('zelos-document-http-'),true);
    await rm(root,{recursive:true,force:true,maxRetries:3});
  });
  let match;const deadline=Date.now()+20000;
  while(!(match=output.match(/http:\/\/127\.0\.0\.1:\d+/))&&!exited&&!spawnError&&Date.now()<deadline)await delay(50);
  assert.ok(match,spawnError?.message||output);const url=match[0];
  const headers={authorization:'Bearer '+token,host,origin};
  // Node fetch derives Host from its URL. Use raw HTTP to exercise proxy Host
  // headers, and the normal URL authority for the unmodified Pi transport.
  const request=(path,extra={})=>new Promise((resolve,reject)=>{
    const req=httpRequest(url+path,{method:extra.method||'GET',headers:{...headers,...extra.headers},signal:AbortSignal.timeout(10000)},res=>{
      const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('error',reject);
      res.on('end',()=>resolve(new Response(Buffer.concat(chunks),{status:res.statusCode,headers:res.headers})));
    });req.on('error',reject);req.end(extra.body);
  });
  assert.equal((await request('/health')).status,200);
  for(const [override,status,code] of [[{authorization:'Bearer invalid'},401,'UNAUTHORIZED'],[{host:'untrusted.example'},403,'HOST_DENIED'],[{origin:'https://untrusted.example'},403,'ORIGIN_DENIED']]){
    for(const path of ['/health','/mcp','/v1/documents?fileName=source.'+kind]){
      const response=await request(path,{headers:override});assert.equal(response.status,status);assert.equal((await response.json()).error.code,code);
    }
  }
  // Service-to-service clients may omit Origin; the Host and token still bind access.
  const noOrigin=await fetch(url+'/health',{headers:{authorization:headers.authorization,host},signal:AbortSignal.timeout(10000)});assert.equal(noOrigin.status,200);
  const input={connection:{transport:'http',url:url+'/mcp',headers:{authorization:headers.authorization,origin}},stateDir:join(root,'client'),cloud:false,timeoutMs:15000,sessionKey:engine};
  const catalog=await runtime.request({...input,operation:{action:'scan'}});assert.ok(catalog.tools.some(tool=>tool.name===kind+'_open_document'));
  const call=async(name,args)=>{const result=await runtime.request({...input,operation:{action:'call',tool:kind+'_'+name,args}});assert.equal(!!result.isError,false,JSON.stringify(result));return result.structuredContent.data;};
  let bytes;
  if(kind==='pdf'){
    const pdf=new PDFDocument({size:[72,72],margin:0}),chunks=[];
    const done=new Promise(resolve=>{pdf.on('data',chunk=>chunks.push(chunk));pdf.on('end',()=>resolve(Buffer.concat(chunks)));});
    pdf.fontSize(10).text('HTTP MCP',2,20);pdf.end();bytes=await done;
  }else bytes=await readFile(new URL('../../../tests/tooling/fixtures/cad-mcp-unicode.dxf',import.meta.url));
  const uploaded=await request('/v1/documents?fileName=source.'+(kind==='pdf'?'pdf':'dxf'),{method:'POST',headers:{'content-type':'application/octet-stream'},body:bytes});
  assert.equal(uploaded.status,201);const document=await uploaded.json();
  const opened=await call('open_document',{source:{kind:'document',documentId:document.documentId}});assert.equal(opened.sha256,createHash('sha256').update(bytes).digest('hex'));
  if(kind==='pdf'){
    const jobId=randomUUID();await call('render',{documentId:opened.documentId,jobId,pages:[1],dpi:72});
    const job=await call('job_wait',{jobId,timeoutMs:30000});assert.equal(job.status,'succeeded');
    const artifact=job.result.artifacts.find(item=>item.name.endsWith('.png'));assert.ok(artifact);
    const path=`/v1/jobs/${jobId}/artifacts/${encodeURIComponent(artifact.name)}`;
    assert.equal((await request(path,{headers:{authorization:'Bearer invalid'}})).status,401);
    const result=await request(path);assert.equal(result.status,200);
    const downloaded=Buffer.from(await result.arrayBuffer());assert.equal(downloaded.length,artifact.bytes);
    assert.equal(createHash('sha256').update(downloaded).digest('hex'),artifact.sha256);
  }
});
