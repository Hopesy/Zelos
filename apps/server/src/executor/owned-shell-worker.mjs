import {createInterface} from 'node:readline';
import {writeSync} from 'node:fs';
import {createLocalPowerShellOperations} from '@earendil-works/pi-coding-agent';
import {localBashOperations} from './bash.js';

// The host owns the process tree; Pi owns command transport, timeout, status and
// output bytes. Requests over the inherited host pipe have independent IDs and
// environments; all command descendants remain inside this task's OS Job.
const input=createInterface({input:process.stdin,crlfDelay:Infinity});
const active=new Set();
// This dedicated worker may block on its output pipe. That provides OS
// backpressure even though Pi's onData callback is synchronous; cancellation
// remains responsive in the separate host and job-owner processes.
const send=value=>{const bytes=Buffer.from(JSON.stringify(value)+'\n');let offset=0;while(offset<bytes.length){const count=writeSync(1,bytes,offset,bytes.length-offset);if(!count)throw Error('Shell output pipe closed');offset+=count;}};
send({type:'ready'});
input.on('line',async line=>{
 let id;
 try{
  const request=JSON.parse(line);
  id=request.id;
  if(typeof id!=='string'||active.has(id)||!['bash','powershell'].includes(request.shell)||typeof request.command!=='string'||typeof request.cwd!=='string')throw Error('Invalid shell request');
  active.add(id);
  const operations=request.shell==='powershell'?createLocalPowerShellOperations():localBashOperations({shellPath:request.shellPath});
  const result=await operations.exec(request.command,request.cwd,{env:request.env,timeout:request.timeout,onData:bytes=>{
   send({id,type:'data',data:bytes.toString('base64')});
  }});
  send({id,type:'result',result});
 }catch(error){try{send({id,type:'failure',message:error.message,code:error.code});}catch{}}
 finally{active.delete(id);}
});
