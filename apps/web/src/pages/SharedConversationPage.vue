<script setup lang="ts">
import { onScopeDispose, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { api } from '@/lib/api';
import type { ConversationSnapshot } from '@/lib/conversation-share';
import MarkdownText from '@/components/MarkdownText.vue';
const route=useRoute(),snapshot=ref<(ConversationSnapshot & {expires:string})|null>(null),error=ref('');
let generation=0,request:AbortController|undefined;
watch(()=>route.params.token,async token=>{
  const current=++generation;request?.abort();request=new AbortController();snapshot.value=null;error.value='';
  try{const value=await api(`/shared-conversations/${encodeURIComponent(String(token))}`,{signal:request.signal});if(current===generation)snapshot.value=value;}
  catch(e){if(current===generation)error.value=(e as Error).message;}
},{immediate:true});
onScopeDispose(()=>{generation++;request?.abort();});
</script>
<template>
  <main class="shared-conversation">
    <header><RouterLink to="/"><BrandMark :size="24"/><b>Zelos</b></RouterLink><span>分享的会话 · 只读副本</span></header>
    <template v-if="snapshot"><h1>{{ snapshot.title }}</h1><p class="share-description">{{ new Date(snapshot.expires).toLocaleDateString() }} 到期 · 不包含思考、工具记录和附件</p>
      <article v-for="(message,index) in snapshot.messages" :key="index" :class="message.role"><h2>{{ message.role==='user'?'用户':'Zelos' }}</h2><MarkdownText :text="message.content"/></article>
    </template>
    <div v-else class="share-empty" :role="error?'alert':'status'"><Icon :name="error?'Link':'LoaderCircle'" :size="24"/><p>{{ error || '正在加载会话…' }}</p></div>
  </main>
</template>
<style scoped>
.shared-conversation { height:100dvh; overflow-y:auto; padding:0 max(24px,calc((100vw - 780px)/2)) 48px; color:var(--wb-text); background:var(--wb-canvas); }
header { position:sticky; top:0; z-index:5; display:flex; justify-content:space-between; align-items:center; height:56px; background:color-mix(in srgb,var(--wb-canvas) 88%,transparent); backdrop-filter:blur(8px); border-bottom:1px solid var(--wb-line); }header a { display:flex; align-items:center; gap:9px; font-size:15px; font-weight:600; letter-spacing:-.02em; }header span { padding:3px 8px; border-radius:6px; border:1px solid var(--wb-line); background:var(--wb-panel); font-size:11.5px; color:var(--wb-secondary); }.share-description { font-size:12px; color:var(--wb-tertiary); padding-bottom:20px; border-bottom:1px solid var(--wb-line); }h1 { font-size:25px; font-weight:600; letter-spacing:-.025em; line-height:1.38; margin:28px 0 8px; overflow-wrap:anywhere; }
article { margin:26px 0; }article h2 { font-size:12px; color:var(--wb-secondary); margin-bottom:8px; font-weight:600; }article.user { padding:13px 16px; border:1px solid var(--wb-line); border-radius:14px; background:var(--wb-panel); }.share-empty { display:grid; justify-items:center; gap:10px; margin-top:48px; padding:56px 20px; border:1px solid var(--wb-line); border-radius:14px; background:var(--wb-surface); color:var(--wb-secondary); font-size:13px; }
</style>
