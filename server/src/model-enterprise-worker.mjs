import {createInterface} from 'node:readline';
import {writeFile} from 'node:fs/promises';
import {join,dirname,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {ModelRuntime} from '@earendil-works/pi-coding-agent';
import {sendWire,WireReceiver} from './plugin-wire.mjs';
const receiver=new WireReceiver(process.env.ZELOS_PLUGIN_WIRE_DIR),pending=new Map(),controllers=new Map();delete process.env.ZELOS_PLUGIN_WIRE_DIR;
const send=value=>sendWire(value,line=>process.stdout.write('\x1eZELOS'+line+'\n'));
const lines=createInterface({input:process.stdin});
lines.on('line',line=>{let message;try{message=receiver.receive(JSON.parse(line));if(!message)return;}catch{lines.close();return;}
 if(message.type==='reply'){const reply=pending.get(message.id);if(reply){pending.delete(message.id);message.error?reply.reject(Error(message.error)):reply.resolve(message.value);}return;}
 if(message.type==='cancel'){controllers.get(message.target)?.abort();return;}
 if(message.type!=='model')return;
 const controller=new AbortController();controllers.set(message.callId,controller);
 const host=(method,args)=>new Promise((resolve,reject)=>{const id=randomUUID();pending.set(id,{resolve,reject});send({type:'host',id,callId:message.callId,method,args});});
 void(async()=>{
  try{
   const runtime=await ModelRuntime.create({modelsPath:null,authPath:join(process.cwd(),'auth.json'),modelsStorePath:join(process.cwd(),'models.json'),allowModelNetwork:false,refreshOnCreate:false});
   const options={...message.options,signal:controller.signal};
   if(options.zelosHttpProxy||options.zelosHttpIdleTimeoutMs!==undefined){const sdk=dirname(fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent'))),{configureHttpDispatcher}=await import(pathToFileURL(resolve(sdk,'core/http-dispatcher.js')).href);configureHttpDispatcher(options.zelosHttpIdleTimeoutMs??300000);}
   let provider=runtime.getProvider(message.model.api==='bedrock-converse-stream'?'amazon-bedrock':message.model.api==='google-vertex'?'google-vertex':'');
   if(!provider){runtime.registerProvider('zelos-proxy',{api:message.model.api,baseUrl:message.model.baseUrl,models:[message.model]});provider=runtime.getProvider('zelos-proxy');}
   if(options.env?.ZELOS_VERTEX_CREDENTIAL_JSON){const path=join(process.cwd(),'credential.json');await writeFile(path,options.env.ZELOS_VERTEX_CREDENTIAL_JSON,{mode:0o600,flag:'wx'});options.env={...options.env,GOOGLE_APPLICATION_CREDENTIALS:path};delete options.env.ZELOS_VERTEX_CREDENTIAL_JSON;}
   for(const key of ['onPayload','onResponse','onProviderStreamEvent','transformHeaders'])if(options[key])options[key]=async(...args)=>{const reply=await host(key,args);return key==='onPayload'?(reply?.value===undefined?reply?.mutation:reply.value):reply;};else delete options[key];
   const stream=provider[message.method](message.model,message.context,options);
   for await(const event of stream)await host('update',[event]);
   send({type:'result',callId:message.callId,value:await stream.result()});
  }catch(error){send({type:'result',callId:message.callId,error:String(error.message)});}
  finally{controllers.delete(message.callId);}
 })();
});
lines.on('close',()=>{receiver.close();process.exit();});
