import {spawn,execFile} from 'node:child_process';
import {readFile,writeFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {documentEnvironment} from './document-engine.mjs';
const runtime=dirname(fileURLToPath(import.meta.url));
const requestFile=process.argv[2], request=JSON.parse(await readFile(requestFile,'utf8'));
const python=join(runtime,'.venv',process.platform==='win32'?'python.exe':'bin/python');
const stop=()=>{
  if(process.platform==='win32')execFile('taskkill.exe',['/PID',String(process.pid),'/T','/F'],{windowsHide:true},()=>process.exit(1));
  else process.exit(1); // PID 1 exit removes the whole isolated container.
};
let lastLease=Date.now();
const watchdog=setInterval(async()=>{
  const timestamp=Number(await readFile(join(request.private,'lease'),'utf8').catch(()=> '0'));
  if(Number.isFinite(timestamp)&&timestamp>0)lastLease=Math.max(lastLease,timestamp);
  if(Date.now()-lastLease>30000)stop();
},2000);watchdog.unref();
process.once('SIGTERM',stop);process.once('SIGINT',stop);
const child=spawn(python,['-I','-B','-X','utf8',join(runtime,'scripts/dispatch.py'),requestFile],{
  cwd:request.root,env:{...process.env,ZELOS_DIGITIZE_RUNTIME:runtime,ZELOS_SKILL_NODE:process.execPath,
    XDTRACE_DRAWING_FONTS_DIR:(await documentEnvironment()).fonts,PYTHONUTF8:'1',MPLCONFIGDIR:join(request.private,'matplotlib')},
  windowsHide:true,stdio:['ignore','pipe','pipe']});
child.stdout.pipe(process.stdout);child.stderr.pipe(process.stderr);
child.on('error',error=>{console.error(error.message);process.exitCode=1;});
child.on('close',code=>{process.exitCode=code||0;});
