import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {loadPiInternal} from './pi/compatibility.mjs';
import {randomUUID} from 'node:crypto';
import {ModelRuntime} from '@earendil-works/pi-coding-agent';
import {sendWire,WireReceiver,receiveWireStream} from './plugin-wire.mjs';
import {wireAdmission} from './plugin-wire-storage.mjs';
const receiver=new WireReceiver(process.env.ZELOS_PLUGIN_WIRE_DIR,{},process.env.ZELOS_PLUGIN_WIRE_BUDGET?wireAdmission(JSON.parse(process.env.ZELOS_PLUGIN_WIRE_BUDGET)):undefined),pending=new Map(),controllers=new Map();delete process.env.ZELOS_PLUGIN_WIRE_DIR;delete process.env.ZELOS_PLUGIN_WIRE_BUDGET;
const send=value=>sendWire(value,line=>process.stdout.write('\x1eZELOS'+line+'\n'));
const lines=receiveWireStream(process.stdin,receiver,message=>{
 if(message.type==='reply'){const reply=pending.get(message.id);if(reply){pending.delete(message.id);message.error?reply.reject(Error(message.error)):reply.resolve(message.value);}return;}
 if(message.type==='cancel'){controllers.get(message.target)?.abort();return;}
 if(message.type!=='model')return;
 const controller=new AbortController();controllers.set(message.callId,controller);
 const host=(method,args)=>new Promise((resolve,reject)=>{const id=randomUUID();pending.set(id,{resolve,reject});send({type:'host',id,callId:message.callId,method,args});});
 void(async()=>{
  try{
   const runtime=await ModelRuntime.create({modelsPath:null,authPath:join(process.cwd(),'auth.json'),modelsStorePath:join(process.cwd(),'models.json'),allowModelNetwork:false,refreshOnCreate:false});
   const options={...message.options,signal:controller.signal};
   if(options.zelosHttpProxy||options.zelosHttpIdleTimeoutMs!==undefined){const {configureHttpDispatcher}=await loadPiInternal('httpDispatcher');configureHttpDispatcher(options.zelosHttpIdleTimeoutMs??300000);}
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
},error=>{process.stderr.write(String(error.message));process.exit(1);});
process.stdin.on('end',()=>{void lines.drained().then(()=>receiver.closeAsync()).then(()=>process.exit(),()=>process.exit(1));});
