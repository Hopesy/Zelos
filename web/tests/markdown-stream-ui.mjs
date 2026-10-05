import { createServer } from 'vite';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const tests=dirname(fileURLToPath(import.meta.url)),root=join(tests,'..');
const html=`<!doctype html><html><head><meta charset="utf-8"></head><body><div id="app" style="max-width:600px"></div><script type="module">
import {createApp,h,reactive} from 'vue';import MarkdownText from '/src/components/MarkdownText.vue';import '/src/markdown.css';
const fence=String.fromCharCode(96).repeat(3);
const state=reactive({text:'Opening paragraph to select.\\n\\n'+fence+'javascript\\n'+Array.from({length:80},(_,i)=>'const line'+i+' = '+JSON.stringify('A'.repeat(220))+';').join('\\n')+'\\n'+fence});
createApp({render:()=>h(MarkdownText,{text:state.text,streaming:true})}).mount('#app');window.audit={state};
Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.audit.copied=text;}}});
</script></body></html>`;
const server=await createServer({root,configFile:join(root,'vite.config.ts'),server:{host:'127.0.0.1',port:0,open:false},plugins:[{name:'audit-route',configureServer(s){s.middlewares.use('/__audit',async(req,res)=>{res.setHeader('Content-Type','text/html');res.end(await s.transformIndexHtml('/__audit',html));});}}]});
try {
 await server.listen();const port=server.httpServer.address().port,require=createRequire(import.meta.url);
 const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
 const child=spawn(require('electron'),[join(tests,'markdown-stream-ui.cjs'),`http://127.0.0.1:${port}/__audit`],{env,windowsHide:true,stdio:'inherit'});
 process.exitCode=await new Promise((resolve,reject)=>{child.once('exit',resolve);child.once('error',reject)});
} finally {await server.close();}
