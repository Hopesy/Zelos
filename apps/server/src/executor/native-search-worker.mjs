import {createInterface} from 'node:readline';
import {lstat} from 'node:fs/promises';
import {createGrepToolDefinition,createFindToolDefinition} from '@earendil-works/pi-coding-agent';
import {windowsGlob} from './find.js';

// The public Pi tool still owns validation, search semantics and truncation.
// The entire process (including rg/fd and context reads) inherits PSEC.
const input=createInterface({input:process.stdin,crlfDelay:Infinity});
input.once('line',async line=>{
  try{
    const {id,tool,args,root}=JSON.parse(line),controller=new AbortController();
    if(!['grep','find'].includes(tool))throw Error('Invalid native search tool');
    const definition=tool==='grep'?createGrepToolDefinition(root):createFindToolDefinition(root,{operations:{
      exists:async path=>{try{await lstat(path);return true;}catch{return false;}},
      glob:(pattern,path,options)=>windowsGlob(pattern,path,options.limit,controller.signal),
    }});
    const result=await definition.execute(id,args,controller.signal,()=>{},{cwd:root});
    process.stdout.write(JSON.stringify({result})+'\n');
  }catch(error){process.stdout.write(JSON.stringify({error:{message:error.message,code:error.code}})+'\n');process.exitCode=1;}
  finally{input.close();}
});
