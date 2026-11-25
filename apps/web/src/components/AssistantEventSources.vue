<script setup lang="ts">
import {ref,onMounted} from 'vue';
import {api,post,formatDate} from '@/lib/api';
import {copyText} from '@/lib/clipboard';
import SettingsSelect from './SettingsSelect.vue';
const props=defineProps<{responsibilities:any[];paused:boolean}>();
const origin=window.location.origin;
const items=ref<any[]>([]),editing=ref(false),busy=ref(false),name=ref(''),responsibilityId=ref(''),created=ref<any>(null),error=ref(''),copied=ref('');
const provider=ref('github'),eventType=ref('release');
let creationKey=crypto.randomUUID(),creationContent='';
async function refresh(){items.value=await api('/assistant/subscriptions');}
async function save(){if(busy.value)return;busy.value=true;error.value='';try{const r=props.responsibilities.find(r=>r.id===responsibilityId.value),value={name:name.value,responsibilityId:r?.id,responsibilityVersion:r?.version,provider:provider.value,eventTypes:[eventType.value]},content=JSON.stringify(value);if(creationContent!==content){creationContent=content;creationKey=crypto.randomUUID();}created.value=await post('/assistant/subscriptions',{...value,idempotencyKey:creationKey});editing.value=false;creationContent='';await refresh();}catch(e){error.value=(e as Error).message;}finally{busy.value=false;}}
async function disable(id:string){busy.value=true;try{await post('/assistant/subscriptions/'+id+'/disable');await refresh();}catch(e){error.value=(e as Error).message;}finally{busy.value=false;}}
async function copy(value:string,label:string){try{await copyText(value);copied.value=label;}catch(e){error.value=(e as Error).message;}}
onMounted(()=>refresh().catch(e=>error.value=e.message));
</script>
<template>
  <section class="event-sources">
    <p class="intro">事件源收到新消息后，助手会跟进对应事项。安装连接器不会自动建立监听。</p>
    <form v-if="editing" @submit.prevent="save"><Input v-model="name" placeholder="事件源名称" aria-label="事件源名称" required maxlength="120"/><SettingsSelect v-model="provider" label="事件服务" :options="[{value:'github',label:'GitHub'},{value:'webhook',label:'自定义事件服务'}]"/><SettingsSelect v-if="provider==='github'" v-model="eventType" label="接收事件" :options="[{value:'release',label:'版本发布'},{value:'issues',label:'议题变化'},{value:'pull_request',label:'合并请求'},{value:'push',label:'代码推送'},{value:'workflow_run',label:'工作流结果'}]"/><SettingsSelect v-model="responsibilityId" label="关联事项" :options="responsibilities.filter(r=>['active','waiting','needs_input'].includes(r.state)).map(r=>({value:r.id,label:r.title}))"/><div><Button size="sm" variant="ghost" type="button" @click="editing=false">取消</Button><Button size="sm" :disabled="busy||!responsibilityId" type="submit">生成接入信息</Button></div></form>
    <div v-if="created" class="created"><strong>接入信息已生成</strong><p>将回调地址和签名密钥配置到事件发送服务。密钥只在这里展示一次。</p><button @click="copy(origin+created.path,'回调地址')"><Icon name="Copy" :size="13"/>复制回调地址</button><button @click="copy(created.secret,'签名密钥')"><Icon name="KeyRound" :size="13"/>复制签名密钥</button><small v-if="copied">已复制{{copied}}</small><details v-if="created.protocol!=='github-sha256'"><summary>签名格式</summary><p>POST JSON：eventId、timestamp（毫秒）、cursor（可选）和 payload（字符串）。X-Zelos-Signature 为 HMAC-SHA256 十六进制值，签名内容按顺序用换行连接 timestamp、eventId、cursor 或空字符串、payload。请求时间允许偏差 5 分钟。</p></details><p v-if="created.protocol==='github-sha256'">打开 GitHub 仓库的 Settings → Webhooks → Add webhook，将 Content type 设为 application/json，并选择对应事件。</p><button @click="created=null;copied=''">完成</button></div>
    <article v-for="item in items" :key="item.id"><div><strong>{{item.name}}</strong><span>{{item.enabled?'接收中':'已停用'}}</span></div><small>{{item.last_event_at?'最近收到 '+formatDate(item.last_event_at):'尚未收到事件'}}</small><button v-if="item.enabled" :disabled="busy" @click="disable(item.id)">停用</button></article>
    <button v-if="!editing&&!created" class="add-source" :disabled="paused||busy" @click="editing=true"><Icon name="Plus" :size="14"/>接入事件源</button>
    <p v-if="error" role="alert">{{error}}</p>
  </section>
</template>
<style scoped>
.event-sources{padding:12px 0;font-size:12px}.intro,.created p{line-height:1.7;color:var(--wb-secondary);margin-bottom:12px}form{display:grid;gap:10px}form>div{display:flex;justify-content:flex-end;gap:6px}article{position:relative;border-bottom:1px solid var(--wb-line);padding:12px 48px 12px 0}article>div{display:flex;align-items:center;gap:8px}article strong,.created strong{font-weight:550}article span{padding:1px 6px;border-radius:4px;border:1px solid var(--wb-line);background:var(--wb-panel);font-size:10px;color:var(--wb-secondary)}article small{font-size:10.5px;color:var(--wb-tertiary);display:block;margin-top:5px}article>button{position:absolute;right:0;top:16px;padding:3px 7px;border-radius:5px;border:1px solid var(--wb-line);font-size:11px;color:var(--wb-secondary)}.add-source,.created>button{display:inline-flex;align-items:center;gap:5px;padding:6px 10px;margin-top:8px;margin-right:8px;border-radius:7px;border:1px solid var(--wb-line);background:var(--wb-surface);font-size:11.5px;font-weight:500;color:var(--wb-secondary)}.add-source:hover:not(:disabled),.created>button:hover:not(:disabled){background:var(--wb-hover);color:var(--wb-text)}.created{padding:13px 14px;border:1px solid var(--z-border-strong);background:var(--wb-panel);border-radius:10px;margin-bottom:10px}.created small{display:block;margin-top:6px;font-size:10.5px;color:var(--z-success)}.created details{margin:10px 0;font-size:11px}.created details p{margin-top:8px;overflow-wrap:anywhere}button:disabled{opacity:.5}
</style>
