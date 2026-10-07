// Container-only bootstrap. Configuration travels through the private input
// pipe, so credentials never appear in docker arguments or shared host env.
import {spawn} from 'node:child_process';
let buffer='',child;
process.stdin.setEncoding('utf8');
function bootstrap(chunk){
 buffer+=chunk;const end=buffer.indexOf('\n');if(end<0)return;
 process.stdin.pause();process.stdin.off('data',bootstrap);
 try{
  const {method,params}=JSON.parse(buffer.slice(0,end));if(method!=='zelos/bootstrap')throw Error('Missing MCP bootstrap');
  const env={...process.env,...params.env};
  child=spawn(params.command,params.args,{cwd:params.cwd,env,stdio:['pipe','inherit','inherit']});
  child.on('error',error=>{process.stderr.write(error.message+'\n');process.exit(1);});
  child.on('exit',(code,signal)=>process.exit(code??(signal?1:0)));
  child.stdin.on('error',()=>{});if(buffer.length>end+1)child.stdin.write(buffer.slice(end+1));buffer='';
  process.stdin.pipe(child.stdin);process.stdin.resume();
 }catch(error){process.stderr.write(error.message+'\n');process.exit(1);}
}
process.stdin.on('data',bootstrap);
for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>{child?.kill(signal);setTimeout(()=>process.exit(1),1500).unref();});
