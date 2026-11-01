<script setup lang="ts">
import {ref,watch,onMounted,onBeforeUnmount,nextTick} from 'vue';
import type {BrowserPage} from '@/desktop';
import {useZelos} from '@/stores/zelos';
const props=defineProps<{taskId:string;pageId:string;active:boolean}>();
const browser=window.zelosDesktop?.browser,zelos=useZelos();
const page=ref<BrowserPage>(),url=ref(''),error=ref(''),pending=ref(false),viewport=ref<HTMLElement>(),lease=ref('');
const token=crypto.randomUUID();let alive=true,observer:ResizeObserver|undefined,unsubscribe:(()=>void)|undefined,timer:ReturnType<typeof setTimeout>|undefined;
function update(value:BrowserPage){page.value=value;if(document.activeElement?.getAttribute('aria-label')!=='浏览器地址')url.value=value.url;if(value.lease)lease.value=value.lease;if(value.mode==='agent')lease.value='';}
async function run(action:()=>Promise<unknown>){pending.value=true;error.value='';try{await action();}catch(e){error.value=(e as Error).message;}finally{pending.value=false;}}
async function refresh(){if(!browser)return;const values=await browser.list({taskId:props.taskId});if(!alive)return;const value=values.find(item=>item.pageId===props.pageId);if(value)update(value);else{page.value=undefined;error.value='页面已关闭，可从任务浏览器入口重新打开';}}
function layout(){clearTimeout(timer);timer=setTimeout(()=>{void place();},50);}
async function place(){
  if(!browser||!alive)return;
  const input={taskId:props.taskId,pageId:props.pageId,token};
  if(!props.active||document.hidden){await browser.hide(input).catch(()=>{});return;}
  const rect=viewport.value?.getBoundingClientRect();if(!rect||rect.width<50||rect.height<50)return;
  try{await browser.display({...input,bounds:{x:rect.x,y:rect.y,width:rect.width,height:rect.height}});}catch(e){if(alive)error.value=(e as Error).message;}
}
async function takeover(){await run(async()=>{if(browser&&page.value)update(await browser.takeover({taskId:props.taskId,pageId:props.pageId,version:page.value.version}));});layout();}
async function release(){await run(async()=>{if(browser)update(await browser.release({taskId:props.taskId,pageId:props.pageId,lease:lease.value}));});layout();}
async function navigate(action:'navigate'|'back'|'forward'|'reload'){
  await run(async()=>{if(!browser)return;if(!lease.value)await takeover();if(!lease.value)return;update(await browser.navigate({taskId:props.taskId,pageId:props.pageId,lease:lease.value,action,...(action==='navigate'?{url:url.value}: {})}));});layout();
}
watch(()=>props.active,async()=>{await nextTick();layout();});
onMounted(async()=>{
  unsubscribe=browser?.onChanged(value=>{if(value.ownerId===zelos.user?.id&&value.page.taskId===props.taskId&&value.page.pageId===props.pageId){if(value.closed){page.value=undefined;error.value='页面已关闭';}else update(value.page);}});
  observer=new ResizeObserver(layout);if(viewport.value)observer.observe(viewport.value);
  window.addEventListener('resize',layout);window.addEventListener('scroll',layout,true);document.addEventListener('visibilitychange',layout);
  await run(refresh);layout();
});
onBeforeUnmount(()=>{alive=false;clearTimeout(timer);observer?.disconnect();unsubscribe?.();window.removeEventListener('resize',layout);window.removeEventListener('scroll',layout,true);document.removeEventListener('visibilitychange',layout);void browser?.hide({taskId:props.taskId,pageId:props.pageId,token}).catch(()=>{});});
</script>
<template>
  <section class="native-browser">
    <form class="browser-address" @submit.prevent="navigate('navigate')">
      <button type="button" title="后退" :disabled="pending||page?.busy" @click="navigate('back')">←</button>
      <button type="button" title="前进" :disabled="pending||page?.busy" @click="navigate('forward')">→</button>
      <button type="button" title="刷新网页" :disabled="pending||page?.busy" @click="navigate('reload')">↻</button>
      <input v-model="url" aria-label="浏览器地址" placeholder="https://" :disabled="!page" />
      <button :disabled="pending||page?.busy||!page">前往</button>
    </form>
    <div class="browser-control"><span>{{page?.busy?'正在操作…':page?.mode==='human'?'用户接管中':'Agent 可操作'}} · {{page?.profile||'default'}}</span>
      <button v-if="lease&&page?.mode==='human'" :disabled="pending||page?.busy" @click="release">交还 Agent</button>
      <button v-else :disabled="pending||page?.busy||!page" @click="takeover">接管浏览器</button>
    </div>
    <p v-if="error" role="status" class="browser-error">{{error}} <button @click="run(refresh)">刷新状态</button></p>
    <details v-if="page?.downloads?.length"><summary>下载 {{page.downloads.length}} 项</summary><div v-for="item in page.downloads" :key="item.id">{{item.name}} · {{item.status==='completed'?'已下载，待登记成果':item.status}}</div></details>
    <div ref="viewport" class="browser-viewport"><p v-if="!browser">请在 Zelos 桌面端打开任务浏览器。</p><p v-else-if="page?.busy">浏览器正在后台完成操作…</p><p v-else-if="!page">打开任务浏览器后在此显示网页。</p></div>
  </section>
</template>
<style scoped>
.native-browser{height:100%;display:flex;flex-direction:column;min-height:0;background:var(--background,#fff)}
.browser-address,.browser-control{display:flex;align-items:center;gap:6px;padding:8px;border-bottom:1px solid var(--border,#ddd)}
.browser-address input{min-width:0;flex:1;border:1px solid var(--border,#ddd);border-radius:5px;padding:5px;background:transparent}
button{padding:4px 7px;border-radius:4px}button:hover{background:#8882}button:disabled{opacity:.4}
.browser-control{font-size:12px;justify-content:space-between}.browser-viewport{flex:1;min-height:100px;overflow:hidden}.browser-viewport p{padding:18px;color:#777}
.browser-error{padding:8px;font-size:12px;color:#b45309}details{padding:6px 10px;font-size:12px;max-height:120px;overflow:auto}
</style>
