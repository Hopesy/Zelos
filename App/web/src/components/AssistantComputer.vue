<script setup lang="ts">
import {ref,watch,onBeforeUnmount} from 'vue';
import {api,post} from '@/lib/api';
import {useZelos} from '@/stores/zelos';
import {Dialog,DialogContent,DialogTitle,DialogDescription} from '@/components/ui/dialog';
const zelos=useZelos(),open=ref(false),busy=ref(false),lease=ref(''),error=ref(''),url=ref(''),text=ref('');
const state=ref({mode:'agent',version:1,running:false}),screen=ref<any>(null);
const uploadInput=ref<HTMLInputElement>();
let generation=0,leaseVersion=0,timer:ReturnType<typeof setTimeout>|undefined;
const addressEditing=ref(false);
async function refresh(){const gen=generation;try{const current=await api('/assistant/browser');if(gen!==generation)return;state.value=current;if(lease.value&&(current.mode!=='human'||current.version!==leaseVersion)){lease.value='';text.value='';}if(current.running&&!busy.value)await observe();}catch(e){if(gen===generation)error.value=(e as Error).message;}finally{if(gen===generation&&open.value)timer=setTimeout(()=>void refresh(),2500);}}
async function observe(){const gen=generation;const result=await post('/assistant/browser/action',{action:{action:'observe'}});if(gen!==generation)return;screen.value=result;if(!addressEditing.value&&result.url!=='about:blank')url.value=result.url||'';}
async function action(value:any){if(busy.value)return;busy.value=true;error.value='';const gen=generation;try{const result=await post('/assistant/browser/action',{lease:lease.value,action:value});if(gen!==generation)return;if(result.fileId){window.open('/api/files/'+result.fileId+'/download','_blank','noopener');return;}screen.value=result;if(result.url!=='about:blank')url.value=result.url||'';}catch(e){if(gen===generation)error.value=(e as Error).message;}finally{if(gen===generation)busy.value=false;}}
async function take(){if(busy.value)return;busy.value=true;error.value='';const gen=generation;try{state.value=await api('/assistant/browser');const result=await post('/assistant/browser/takeover',{version:state.value.version});if(gen!==generation)return;lease.value=result.lease;leaseVersion=result.version;state.value={...state.value,mode:'human',version:result.version};await observe();}catch(e){if(gen===generation)error.value=(e as Error).message;}finally{if(gen===generation)busy.value=false;}}
async function release(){if(busy.value)return;busy.value=true;const gen=generation;try{await post('/assistant/browser/release',{lease:lease.value});if(gen!==generation)return;lease.value='';state.value=await api('/assistant/browser');}catch(e){if(gen===generation)error.value=(e as Error).message;}finally{if(gen===generation)busy.value=false;}}
function click(event:MouseEvent){if(!lease.value||busy.value)return;const rect=(event.currentTarget as HTMLElement).getBoundingClientRect();void action({action:'click',x:(event.clientX-rect.left)*1280/rect.width,y:(event.clientY-rect.top)*800/rect.height});}
function input(){const value=text.value;text.value='';void action({action:'type',text:value});}
async function upload(event:Event){const gen=generation,field=event.target as HTMLInputElement,file=field.files?.[0];field.value='';if(!file)return;try{const saved=await zelos.upload(file);if(gen===generation)await action({action:'upload',fileId:saved.id});}catch(e){if(gen===generation)error.value=(e as Error).message;}}
watch(open,value=>{generation++;clearTimeout(timer);error.value='';busy.value=false;if(value)void refresh();else{screen.value=null;text.value='';}});
watch(()=>zelos.accountEpoch,()=>{generation++;clearTimeout(timer);lease.value='';screen.value=null;text.value='';url.value='';open.value=false;});
onBeforeUnmount(()=>{generation++;clearTimeout(timer);});
</script>
<template>
  <button class="computer-trigger" aria-label="打开云端电脑" @click="open=true"><Icon name="Monitor" :size="16"/><span>云端电脑</span></button>
  <Dialog v-model:open="open">
    <DialogContent class="assistant-computer-dialog">
      <header><div><DialogTitle>云端电脑</DialogTitle><DialogDescription>{{state.mode==='human'?'浏览器由你控制，关闭窗口也不会自动交还。':'查看助手正在使用的浏览器，接管后可完成登录或验证。'}}</DialogDescription></div><Button v-if="lease" size="sm" variant="outline" :disabled="busy" @click="release">交还助手</Button><Button v-else size="sm" variant="outline" :disabled="busy" @click="take">{{state.mode==='human'?'继续接管':'接管浏览器'}}</Button></header>
      <form class="computer-address" @submit.prevent="action({action:'navigate',url})"><Icon name="Globe" :size="15"/><Input v-model="url" :disabled="!lease||busy" aria-label="网页地址" placeholder="https://example.com" @focus="addressEditing=true" @blur="addressEditing=false"/><button type="submit" :disabled="!lease||busy" aria-label="打开网页"><Icon name="ArrowRight" :size="16"/></button></form>
      <div class="computer-screen" :class="{controlling:lease}"><img v-if="screen?.image" :src="'data:image/jpeg;base64,'+screen.image" alt="云端浏览器当前画面" :draggable="false" @click="click"/><div v-else class="computer-empty"><Icon name="Monitor" :size="36"/><p>{{busy?'正在连接云端浏览器…':'浏览器尚未启动，接管后即可打开网页。'}}</p></div></div>
      <form v-if="lease" class="computer-input" @submit.prevent="input"><Input v-model="text" type="password" autocomplete="off" aria-label="向云端页面输入" placeholder="先点击网页中的输入位置，再在这里输入" :disabled="busy"/><Button size="sm" type="submit" :disabled="busy||!text">输入</Button><button type="button" :disabled="busy" @click="action({action:'key',key:'Enter'})">回车</button><button type="button" :disabled="busy" @click="action({action:'key',key:'Tab'})">Tab</button><button type="button" :disabled="busy" aria-label="向上滚动" @click="action({action:'scroll',delta:-500})"><Icon name="ArrowUp" :size="15"/></button><button type="button" :disabled="busy" aria-label="向下滚动" @click="action({action:'scroll',delta:500})"><Icon name="ArrowDown" :size="15"/></button></form>
      <div v-if="lease" class="computer-downloads"><input ref="uploadInput" type="file" hidden @change="upload"/><button :disabled="busy" title="先点击网页中的文件选择按钮" @click="uploadInput?.click()"><Icon name="Upload" :size="13"/>上传到网页</button></div>
      <div v-if="screen?.downloads?.length" class="computer-downloads"><button v-for="file in screen.downloads" :key="file.id" :disabled="busy||!lease" @click="action({action:'download',downloadId:file.id})"><Icon name="Download" :size="13"/>{{file.name}}</button></div>
      <p v-if="error" class="computer-error" role="alert">{{error}}</p>
    </DialogContent>
  </Dialog>
</template>
<style scoped>
.computer-trigger{display:flex;align-items:center;gap:6px;padding:6px 8px;border-radius:7px;font-size:12px;color:var(--wb-secondary);white-space:nowrap}.computer-trigger:hover{background:var(--wb-hover)}header{display:flex;align-items:center;gap:16px;padding-right:26px}header>div{flex:1;min-width:0}header :deep([data-slot=dialog-title]){font-size:15px}header :deep([data-slot=dialog-description]){font-size:11px;margin-top:6px}.computer-address,.computer-input{display:flex;align-items:center;gap:8px}.computer-address input{font-size:12px}.computer-address>svg{flex-shrink:0;color:var(--wb-tertiary)}.computer-address button,.computer-input>button{flex-shrink:0;padding:5px;font-size:11px}.computer-screen{overflow:hidden;min-height:180px;aspect-ratio:1.6;background:#f7f7f8;border:1px solid var(--wb-line);border-radius:8px}.computer-screen img{display:block;width:100%;height:100%;object-fit:contain}.computer-screen.controlling img{cursor:crosshair}.computer-empty{height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;color:#777;font-size:12px}.computer-input input{font-size:12px;min-width:0}.computer-error{font-size:12px;color:var(--wb-danger,#d24545)}.computer-downloads{display:flex;gap:12px;flex-wrap:wrap}.computer-downloads button{display:flex;align-items:center;gap:5px;font-size:11px}button:disabled{opacity:.5}
</style>
<style scoped>@media(max-width:640px){.computer-trigger span{display:none}.computer-input{flex-wrap:wrap}.computer-input input{flex-basis:100%}}</style>
<style>.assistant-computer-dialog[data-slot=dialog-content]{width:min(1020px,calc(100vw - 32px));max-width:1020px;max-height:calc(100dvh - 32px);overflow:auto;gap:12px;padding:20px}</style>
