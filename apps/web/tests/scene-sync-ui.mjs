import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {mkdir,writeFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
const tests=dirname(fileURLToPath(import.meta.url)),root=join(tests,'../../..');
const server=spawn(process.execPath,['test/task-scenes-ui-server.mjs'],{cwd:join(root,'apps/server'),windowsHide:true,stdio:['ignore','pipe','pipe']});
const exited=new Promise(resolve=>server.once('exit',resolve));
let runtime;
try {
 runtime=await new Promise((resolve,reject)=>{
  let output='';const timer=setTimeout(()=>reject(Error('Scene fixture startup timed out: '+output)),45000);
  server.stdout.on('data',chunk=>{output+=chunk;for(const line of output.split('\n')){try{const data=JSON.parse(line);if(data.fixtureUrl){clearTimeout(timer);resolve(data);}}catch{}}});
  server.stderr.on('data',chunk=>{output+=chunk;});
  server.once('error',error=>{clearTimeout(timer);reject(error);});
  server.once('exit',code=>{clearTimeout(timer);reject(Error('Scene fixture exited '+code+': '+output));});
 });
 const output=join(root,'logs/scene-sync-20261011');await mkdir(output,{recursive:true});
 const file=join(output,'runtime.json');await writeFile(file,JSON.stringify(runtime));
 const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
 const child=spawn(createRequire(import.meta.url)('electron'),[join(tests,'scene-sync-ui.cjs'),file],{env,windowsHide:true,stdio:'inherit'});
 process.exitCode=await new Promise((resolve,reject)=>{child.once('exit',resolve);child.once('error',reject);});
}finally{
 if(runtime)await fetch(runtime.controlUrl+'/__stop',{method:'POST'});else server.kill();
 const code=await exited;if(code)process.exitCode||=code;
}
