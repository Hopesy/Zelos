<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from 'vue';
import { api, post, remove } from '@/lib/api';
import { copyText } from '@/lib/clipboard';
import { downloadConversationShare, type ConversationSnapshot } from '@/lib/conversation-share';
import { useZelos, type Task } from '@/stores/zelos';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
const props=defineProps<{task:Task}>(),emit=defineEmits<{close:[]}>(),zelos=useZelos();
type Share={id:string;url:string|null;created:string;expires:string;revoked:string|null};
const data=ref<{available:boolean;reason:string;shares:Share[]}|null>(null),preview=ref<ConversationSnapshot|null>(null);
const error=ref(''),busy=ref(''),copied=ref(''),days=ref(7),previewOpen=ref(false);
const blocked=computed(()=>['queued','running','waiting'].includes(props.task.status)?'请等待本轮结束或先停止，再分享会话':
  ['running','prepared','cancelling'].includes(props.task.agent_state?.contextOperation?.status||'')?'请等待会话维护完成再分享':'');
let generation=0,request:AbortController|undefined;
watch(()=>[props.task.id,zelos.accountEpoch],async()=>{
  const current=++generation;request?.abort();request=new AbortController();
  data.value=null;preview.value=null;error.value='';busy.value='';previewOpen.value=false;
  try {const value=await api(`/conversations/${props.task.id}/shares`,{signal:request.signal});if(current===generation)data.value=value;}
  catch(e){if(current===generation)error.value=(e as Error).message;}
},{immediate:true});
onScopeDispose(()=>{generation++;request?.abort();});
async function work(kind:string,run:(id:string)=>Promise<()=>void>){
  if(busy.value)return;
  const current=generation;busy.value=kind;error.value='';copied.value='';
  try{const apply=await run(props.task.id);if(current===generation)apply();}
  catch(e){if(current===generation)error.value=(e as Error).message;}
  finally{if(current===generation)busy.value='';}
}
const active=(share:Share)=>!share.revoked&&Date.parse(share.expires)>Date.now();
function publish(){if(blocked.value)return;return work('publish',async id=>{
  const share=await post<Share>(`/conversations/${id}/shares`,{days:days.value,publish:true});
  return()=>data.value?.shares.unshift(share);
});}
function revoke(share:Share){return work(share.id,async()=>{await remove(`/conversation-shares/${share.id}`);return()=>{share.revoked=new Date().toISOString();};});}
function snapshot(download=false){if(blocked.value)return;return work(download?'download':'preview',async id=>{
  const value=await api<ConversationSnapshot>(`/conversations/${id}/share-preview`);
  return()=>{preview.value=value;if(download)downloadConversationShare(value);else previewOpen.value=true;};
});}
async function copy(share:Share){const current=generation;try{await copyText(share.url!);if(current===generation)copied.value=share.id;}catch{if(current===generation)error.value='复制失败，请手动选择链接复制';}}
</script>
<template>
  <Dialog :open="true" @update:open="!$event && emit('close')">
    <DialogContent class="conversation-share-dialog" @close-auto-focus="$event.preventDefault()">
      <DialogTitle>分享会话</DialogTitle>
      <DialogDescription>分享当前分支的问答文字，不包含思考、工具记录和附件。后续消息不会同步。</DialogDescription>
      <div class="share-conversation-title"><Icon name="MessagesSquare" :size="18"/><strong>{{ task.title }}</strong></div>
      <p v-if="blocked" class="share-note" role="status">{{ blocked }}</p>
      <div class="share-secondary-actions">
        <button :disabled="!!busy || !!blocked" @click="snapshot()"><Icon name="Eye" :size="14"/>预览内容</button>
        <button :disabled="!!busy || !!blocked" @click="snapshot(true)"><Icon name="Download" :size="14"/>{{ busy==='download'?'正在下载…':'下载副本' }}</button>
      </div>
      <div v-if="previewOpen && preview" class="share-preview" tabindex="0" aria-label="分享内容预览">
        <article v-for="(message,index) in preview.messages" :key="index"><small>{{ message.role==='user'?'你':'Zelos' }}</small><p>{{ message.content }}</p></article>
      </div>
      <template v-if="data">
        <template v-if="data.available">
          <p class="share-note">获得链接的人可以查看此副本。</p>
          <div class="share-publish"><label>有效期<AppSelect v-model="days" :disabled="!!busy" :options="[{value:1,label:'1 天'},{value:7,label:'7 天'},{value:30,label:'30 天'}]" /></label><Button :disabled="!!busy || !!blocked" @click="publish">{{ busy==='publish'?'正在创建…':'创建分享链接' }}</Button></div>
        </template>
        <p v-else class="share-note">{{ data.reason }}</p>
        <div v-if="data.shares.length" class="conversation-share-records">
          <div v-for="share in data.shares" :key="share.id" class="conversation-share-record">
            <div><small>{{ share.revoked?'已撤销':!active(share)?'已到期':new Date(share.expires).toLocaleDateString()+' 到期' }}</small><button v-if="active(share)" :disabled="!!busy" @click="revoke(share)">{{ busy===share.id?'撤销中…':'撤销' }}</button></div>
            <div v-if="active(share) && share.url" class="share-link"><input :value="share.url" readonly aria-label="分享链接" @focus="($event.target as HTMLInputElement).select()"/><button @click="copy(share)" :aria-label="copied===share.id?'链接已复制':'复制链接'"><Icon :name="copied===share.id?'Check':'Copy'" :size="15"/></button></div>
          </div>
        </div>
      </template>
      <p v-else-if="!error" class="share-note" role="status">正在加载分享设置…</p>
      <p v-if="error" class="form-error" role="alert">{{ error }}</p>
    </DialogContent>
  </Dialog>
</template>
<style scoped>
:global(.conversation-share-dialog) { max-width:min(452px,calc(100vw - 24px)) !important; max-height:calc(100dvh - 48px); overflow-y:auto; }
.share-conversation-title { display:flex; align-items:center; gap:9px; min-width:0; padding:9px 11px; border-radius:9px; border:1px solid var(--wb-line); background:var(--wb-panel); color:var(--wb-text); }.share-conversation-title strong { font-size:13px; font-weight:550; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }.share-conversation-title svg { flex-shrink:0; color:var(--wb-secondary); }
.share-note { color:var(--wb-tertiary); font-size:12px; line-height:1.65; }.share-secondary-actions { display:flex; gap:8px; }.share-secondary-actions button { display:flex; gap:6px; align-items:center; padding:5px 10px; border-radius:7px; border:1px solid var(--wb-line); background:var(--wb-surface); font-size:12px; color:var(--wb-secondary); transition:all 120ms ease; }.share-secondary-actions button:hover:not(:disabled) { background:var(--wb-hover); color:var(--wb-text); }
.share-publish,.share-publish label { display:flex; align-items:center; gap:10px; }.share-publish { justify-content:space-between; }.share-publish label { font-size:12px; color:var(--wb-secondary); }
.conversation-share-records { display:grid; gap:14px; border-top:1px solid var(--wb-line); padding-top:14px; }.conversation-share-record>div:first-child { display:flex; align-items:center; justify-content:space-between; margin-bottom:7px; }.conversation-share-record small,.conversation-share-record button { font-size:11px; color:var(--wb-secondary); }.conversation-share-record>div:first-child button:hover:not(:disabled) { color:var(--z-danger); }.share-link { display:flex; border:1px solid var(--z-border-strong); border-radius:8px; background:var(--wb-surface); overflow:hidden; }.share-link input { flex:1; min-width:0; padding:8px 10px; font-size:11.5px; font-family:var(--font-mono); background:transparent; color:var(--wb-text); outline:none; }.share-link button { display:grid; place-items:center; width:34px; flex-shrink:0; border-left:1px solid var(--wb-line); color:var(--wb-secondary); }.share-link button:hover { background:var(--wb-hover); color:var(--wb-text); }
.share-preview { max-height:240px; overflow:auto; padding:12px; background:var(--wb-panel); border:1px solid var(--wb-line); border-radius:9px; }.share-preview article+article { margin-top:14px; padding-top:12px; border-top:1px solid var(--wb-line); }.share-preview small { font-size:11px; font-weight:600; color:var(--wb-secondary); }.share-preview p { white-space:pre-wrap; overflow-wrap:anywhere; font-size:12px; line-height:1.7; margin-top:4px; }
button:disabled { opacity:.5; cursor:not-allowed; }button:focus-visible { outline:2px solid var(--z-focus-line); outline-offset:2px; border-radius:4px; }
</style>
