import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
export async function browserElectron(profile){
  const require=createRequire(new URL('../../../desktop/package.json',import.meta.url)),env={...process.env};delete env.ELECTRON_RUN_AS_NODE;delete env.NODE_OPTIONS;
  const child=spawn(require('electron'),[fileURLToPath(new URL('./browser-electron.cjs',import.meta.url)),profile],{env,windowsHide:true,stdio:['ignore','ignore','pipe','ipc']});
  const pending=new Map(),events=[];let stderr='';child.stderr.on('data',value=>stderr=(stderr+value).slice(-16000));
  const exited=new Promise(resolve=>child.once('exit',code=>{for(const item of pending.values())item({error:'Electron exited: '+stderr.slice(-2000)});resolve(code);}));
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>{child.kill();reject(Error('Electron startup timeout '+stderr));},25000);
    child.on('message',value=>{if(value.type==='ready'){clearTimeout(timer);resolve();}else if(value.type==='event')events.push(value.value);else pending.get(value.id)?.(value);});
    child.once('exit',()=>{clearTimeout(timer);reject(Error('Electron exited '+stderr));});
  });
  return {events,pid:child.pid,kill:async()=>{child.kill();await exited;},call:(type,scope,args={},signal)=>new Promise((resolve,reject)=>{
    const id=randomUUID();let settled=false;
    const abort=()=>{if(child.connected)child.send({type:'cancel',id});};
    const timer=setTimeout(()=>{abort();finish({error:'Fixture deadline exceeded: '+stderr.slice(-2000)});},65000);
    const finish=value=>{if(settled)return;settled=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);pending.delete(id);value.error?reject(Object.assign(Error(value.error+(value.captureDiagnostics?'\nCapture: '+JSON.stringify(value.captureDiagnostics)+'\nElectron: '+stderr.slice(-2000):'')),{code:value.code})):resolve(value.result);};
    pending.set(id,finish);signal?.addEventListener('abort',abort,{once:true});child.send({type,id,scope,args});if(signal?.aborted)abort();
  }),stop:async()=>{if(child.connected)child.send({type:'stop'});const timer=setTimeout(()=>child.kill(),10000);try{await exited;}finally{clearTimeout(timer);}}};
}
