import { createServer } from 'vite';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const tests = dirname(fileURLToPath(import.meta.url)), root = join(tests, '..');
const html = `<!doctype html><html><head><meta charset="utf-8"></head><body><div id="app"></div><script type="module">
import {createApp,h,reactive,computed,ref,nextTick} from 'vue';import {createPinia} from 'pinia';
import {useZelos} from '/src/stores/zelos.ts';
import ConversationMessage from '/src/components/ConversationMessage.vue';import Icon from '/src/components/Icon.vue';import BrandMark from '/src/components/BrandMark.vue';import {Button} from '/src/components/ui/button';
import {conversationTurns} from '/src/lib/message-frames.ts';import {agentTools} from '/src/lib/agent-tools.ts';import {responseTimings} from '/src/lib/response-timing.ts';import {useConversationScroll} from '/src/lib/conversation-scroll.ts';
import '/src/style.css';import '/src/theme.css';import '/src/features.css';import '/src/visual-system.css';import '/src/markdown.css';
const startedAt=Date.now(),state=reactive({events:[{type:'state',data:{status:'running'},created:new Date(startedAt).toISOString()},{type:'execution',data:{runId:'run',startedAt}}],running:true});
let version=0,thinking='',answer='',previous=[];
function snapshot(final=false){
  const blocks=[{index:0,type:'thinking',text:thinking},...(answer?[{index:1,type:'text',text:answer}]:[])],baseVersion=version;
  const data={id:'reply',runId:'run',startedAt,role:'assistant',version:++version,final,blocks};
  if(baseVersion&&version%12!==0&&!final){
    data.baseVersion=baseVersion;data.blocks=blocks.flatMap(block=>{const old=previous.find(item=>item.index===block.index);if(old?.text===block.text)return [];if(old&&block.text.startsWith(old.text)){const {text,...metadata}=block;return [{...metadata,append:text.slice(old.text.length)}];}return [block];});
    state.events.push({type:'message_patch',data});
  }else state.events.push({type:'message_frame',data});
  previous=blocks;
}
snapshot();
const app=createApp({setup(){useZelos().settings.processDisplay='detailed';const viewport=ref(null),content=ref(null),scroll=useConversationScroll(viewport,content);const tools=computed(()=>agentTools(state.events)),turns=computed(()=>conversationTurns([],state.events,tools.value)),timings=computed(()=>responseTimings(state.events));
window.audit={state,async thinking(text){thinking=text;snapshot();await nextTick();scroll.follow();},async answer(text){answer=text;snapshot();await nextTick();scroll.follow();},async finish(){state.running=false;snapshot(true);state.events.push({type:'state',data:{status:'completed'},created:new Date().toISOString()});await nextTick();scroll.follow();},scroll};
return()=>h('main',{class:'conversation-page',style:'height:700px;width:760px;max-width:100vw'},h('div',{class:'conversation-scroll',ref:viewport,style:'height:100%;overflow:auto',onScroll:scroll.onScroll,onWheel:scroll.onWheel,onClickCapture:scroll.onClick,onKeydown:scroll.onKeydown},h('div',{class:'conversation-content',ref:content},turns.value.map(turn=>h(ConversationMessage,{key:turn.id,message:turn.message,frame:turn.frame,parts:turn.parts,tools:tools.value,running:state.running,timing:timings.value.runs.get(turn.runId)})))));
}});app.use(createPinia());app.component('Icon',Icon);app.component('BrandMark',BrandMark);app.component('Button',Button);app.mount('#app');
</script></body></html>`;
const server=await createServer({root,configFile:join(root,'vite.config.ts'),server:{host:'127.0.0.1',port:0,open:false},plugins:[{name:'reasoning-audit-route',configureServer(s){s.middlewares.use('/__reasoning',async(req,res)=>{res.setHeader('Content-Type','text/html');res.end(await s.transformIndexHtml('/__reasoning',html));});}}]});
try {
  await server.listen();
  const require=createRequire(import.meta.url),env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
  const child=spawn(require('electron'),[join(tests,'reasoning-stream-ui.cjs'),`http://127.0.0.1:${server.httpServer.address().port}/__reasoning`],{env,windowsHide:true,stdio:'inherit'});
  process.exitCode=await new Promise((resolve,reject)=>{child.once('exit',resolve);child.once('error',reject)});
} finally {await server.close();}
