import {ModelRuntime} from '@earendil-works/pi-coding-agent';
export function modelAccountsFixture(origin,modelIds=['account-fixture']){
 const create=ModelRuntime.create;let refreshes=0;
 ModelRuntime.create=async function(options){const runtime=await create.call(this,options),base=runtime.getProvider('anthropic');
  const model={...runtime.getModels('anthropic')[0],id:'account-fixture',name:'Account Fixture',provider:'anthropic',api:'openai-completions',baseUrl:origin+'/v1',thinkingLevelMap:undefined,reasoning:false};
  const models=modelIds.map(id=>({...model,id}));
  const streams=runtime.getProvider('groq');
  runtime.registerNativeProvider({...base,stream:streams.stream,streamSimple:streams.streamSimple,baseUrl:origin+'/v1',getModels:()=>models,getAllModels:()=>models,refreshModels:undefined,auth:{apiKey:base.auth.apiKey,oauth:{name:'Fixture account',isSubscription:true,
   async login(interaction){interaction.notify({type:'auth_url',url:origin+'/authorize',instructions:'在浏览器中授权后填写返回的验证码。'});const code=await interaction.prompt({type:'manual_code',message:'粘贴授权码',placeholder:'fixture-code'});if(code!=='fixture-code')throw Error('Invalid code '+code);return {type:'oauth',access:'fixture-access',refresh:'fixture-refresh',expires:Date.now()+3600_000};},
   async refresh(credential,signal){refreshes++;await new Promise((ok,fail)=>{const timer=setTimeout(ok,40);signal.addEventListener('abort',()=>{clearTimeout(timer);fail(Error('Cancelled'));},{once:true});});return {...credential,access:'fixture-new-access',refresh:'fixture-new-refresh',expires:Date.now()+3600_000};},
   async toAuth(credential){return {apiKey:credential.access,baseUrl:origin+'/v1'};},
  }}});return runtime;
 };
 return {restore:()=>{ModelRuntime.create=create;},get refreshes(){return refreshes;}};
}
