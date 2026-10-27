import {build,createServer,preview} from 'vite';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {readerFixture} from '../../server/test/office-reader-fixture.mjs';
const fixture=await readerFixture();let vite;
try {
  const files=Object.fromEntries(Object.entries(fixture.saved).map(([key,value])=>[key,{id:value.file.id,name:value.file.name}]));
  const bad=await fixture.files.put(fixture.owner.id,'损坏文件.docx',Buffer.from('invalid'));files.broken={id:bad.id,name:bad.name};
  const root=resolve('apps/web'),testScript=resolve('apps/web/tests/office-reader-ui.cjs');
  const middleware=server=>{server.middlewares.use('/__reader-fixtures',(_request,response)=>{response.setHeader('content-type','application/json');response.end(JSON.stringify(files));});};
  const options={root,plugins:[{name:'reader-fixture',configureServer:middleware,configurePreviewServer:middleware}],server:{host:'127.0.0.1',port:0,watch:{ignored:['**/.qa/**']},proxy:{'/api':{target:fixture.origin,headers:{cookie:fixture.owner.cookie}}}}};
  process.chdir(root);
  if(process.argv.includes('--production')){
    const buildOptions={outDir:resolve('.qa/office-reader-build'),rollupOptions:{input:resolve('tests/fixtures/office-reader.html')}};
    await build({...options,build:buildOptions});
    vite=await preview({...options,build:buildOptions,preview:{host:'127.0.0.1',port:0,proxy:options.server.proxy}});
  }else{vite=await createServer(options);await vite.listen();}
  const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
  const child=spawn(createRequire(import.meta.url)('electron'),[testScript,vite.resolvedUrls.local[0]+'tests/fixtures/office-reader.html'],{env,windowsHide:true,stdio:'inherit'});
  process.exitCode=await new Promise((done,reject)=>{child.once('exit',done);child.once('error',reject);});
} finally {if(vite?.close)await vite.close();else if(vite?.httpServer)await new Promise(resolve=>vite.httpServer.close(resolve));await fixture.close();}
