import {createServer} from 'vite';
import {createRequire} from 'node:module';
import {spawn} from 'node:child_process';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
const tests=dirname(fileURLToPath(import.meta.url)),root=join(tests,'..');
const html=`<!doctype html><html><head><meta charset="utf-8"></head><body><div id="app"></div><script type="module">
import {createApp,h} from 'vue';import {createPinia} from 'pinia';
import {useZelos} from '/src/stores/zelos.ts';import AccountDialogs from '/src/components/AccountDialogs.vue';import SecuritySettings from '/src/components/SecuritySettings.vue';import Icon from '/src/components/Icon.vue';import Modal from '/src/components/Modal.vue';import {Input} from '/src/components/ui/input';import {Button} from '/src/components/ui/button';
import '/src/style.css';import '/src/theme.css';import '/src/account.css';import '/src/features.css';import '/src/visual-system.css';
const app=createApp({setup(){return()=>h('main',{style:'padding:24px;max-width:620px;margin:auto'},[h(SecuritySettings),h(AccountDialogs)]);}});app.use(createPinia());
for(const [name,component]of Object.entries({Icon,Modal,Input,Button}))app.component(name,component);
const zelos=useZelos();Object.assign(zelos,{loginOpen:true,registrationAllowed:true,emailVerificationRequired:true,emailRecoveryAvailable:true});zelos.refresh=async()=>{};
const requests=[];let verified=false;
window.fetch=async(path,options={})=>{const url=String(path),body=options.body?JSON.parse(options.body):{};requests.push({url,body});let result={ok:true};
if(url==='/api/auth/email-code'||url==='/api/auth/email/verification-code')result={ok:true,retryAfter:60};
else if(url==='/api/auth/register') {if(body.code!=='123456')throw Error('Missing OTP');result={id:'email-ui',email:body.email,name:'Zelos 用户',settings:{}};}
else if(url==='/api/auth/email')result={available:true,verified,email:zelos.user?.email};
else if(url==='/api/auth/recovery-code')result={configured:false};
else if(url==='/api/auth/email/verify'){if(body.code!=='123456')throw Error('Wrong OTP');verified=true;}
else if(url==='/api/auth/email-recover'){if(body.code!=='123456')throw Error('Wrong reset OTP');}
return new Response(JSON.stringify(result),{status:200,headers:{'Content-Type':'application/json'}});};
window.audit={zelos,requests};app.mount('#app');
</script></body></html>`;
const server=await createServer({root,configFile:join(root,'vite.config.ts'),server:{host:'127.0.0.1',port:0,open:false},plugins:[{name:'auth-email-ui',configureServer(s){s.middlewares.use('/__auth-email',async(req,res)=>{res.setHeader('Content-Type','text/html');res.end(await s.transformIndexHtml('/__auth-email',html));});}}]});
try{await server.listen();const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;const child=spawn(createRequire(import.meta.url)('electron'),[join(tests,'auth-email-ui.cjs'),`http://127.0.0.1:${server.httpServer.address().port}/__auth-email`],{env,windowsHide:true,stdio:'inherit'});process.exitCode=await new Promise((resolve,reject)=>{child.once('exit',resolve);child.once('error',reject)});}finally{await server.close();}
