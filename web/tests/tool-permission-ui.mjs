import { createServer } from 'vite';
import vue from '@vitejs/plugin-vue';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
// Isolated fixture, no application API proxy or production build output.
const server=await createServer({root,configFile:false,plugins:[vue()],
  cacheDir:fileURLToPath(new URL('../.qa/tool-permission-vite',import.meta.url)),
  optimizeDeps:{entries:['tests/fixtures/tool-permission.html']},
  resolve:{alias:{'@':fileURLToPath(new URL('../src',import.meta.url))}},
  server:{host:'127.0.0.1',port:0,watch:{ignored:['**/.qa/**']}}});
try{
  await server.listen();
  const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
  const child=spawn(createRequire(import.meta.url)('electron'),[fileURLToPath(new URL('tool-permission-ui.cjs',import.meta.url)),server.resolvedUrls.local[0]+'tests/fixtures/tool-permission.html'],{env,windowsHide:true,stdio:'inherit'});
  process.exitCode=await new Promise((resolve,reject)=>{child.once('exit',resolve);child.once('error',reject);});
}finally{await server.close();}
