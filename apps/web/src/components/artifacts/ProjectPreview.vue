<script setup lang="ts">
import { ref, watch, onBeforeUnmount } from 'vue';
import { post } from '@/lib/api';
import {WorkspacePageBridge} from '@/lib/workspace-page-bridge';
const props = defineProps<{ taskId: string; fileId?: string; revision?: string; followLatest?: boolean; active?: boolean; interactive?:boolean }>();
const emit=defineEmits<{draft:[text:string]}>();
let bridge=new WorkspacePageBridge();const pageDrafts=ref<{id:string;text:string}[]>([]);
function pageLoaded(){bridge.close();bridge=new WorkspacePageBridge();pageDrafts.value=[];if(props.interactive)iframe.value?.contentWindow?.postMessage({type:'zelos-workspace-ready',version:1,nonce:bridge.nonce,actions:['draft']},'*');}
function resolveDraft(id:string,accepted:boolean){const item=pageDrafts.value.find(item=>item.id===id);if(!item||!props.interactive||props.active===false)return;
  if(accepted)emit('draft',item.text);const reply=bridge.complete(id,accepted);if(reply)iframe.value?.contentWindow?.postMessage(reply,'*');pageDrafts.value=pageDrafts.value.filter(item=>item.id!==id);}
const iframe = ref<HTMLIFrameElement | null>(null), url = ref(''), busy = ref(false), error = ref(''), renewalError = ref(''), warning = ref(false);
let generation = 0, projectRevision = '', expires = 0, savedState: any, disposed = false;
let pendingCapture: { nonce: string; finish: (state?: any) => void } | undefined;
let refreshTimer: ReturnType<typeof setTimeout> | undefined, renewal: ReturnType<typeof setTimeout> | undefined, loading: ReturnType<typeof setTimeout> | undefined;
let controller: AbortController | undefined;
const prefix = (value: string) => value.slice(0, value.indexOf('/workspace/preview/') + '/workspace/preview/'.length) + value.split('/workspace/preview/')[1]?.split('/')[0] + '/';
function capture() {
  if (!url.value || !iframe.value?.contentWindow) return Promise.resolve(undefined);
  return new Promise<any>(resolve => {
    const nonce = crypto.randomUUID();
    const timer = setTimeout(() => { if (pendingCapture?.nonce === nonce) pendingCapture = undefined; resolve(undefined); }, 180);
    pendingCapture = { nonce, finish: value => { clearTimeout(timer); pendingCapture = undefined; resolve(value); } };
    iframe.value!.contentWindow!.postMessage({ type: 'zelos-preview-capture', nonce }, '*');
  });
}
function message(event: MessageEvent) {
  if (event.source !== iframe.value?.contentWindow || !event.data) return;
  if(props.interactive){const result=bridge.receive(event.data,true,props.active!==false);if(result){iframe.value?.contentWindow?.postMessage(result.reply,'*');if(result.draft)pageDrafts.value.push(result.draft);return;}}
  if (event.data.type === 'zelos-preview-state' && event.data.nonce === pendingCapture?.nonce) pendingCapture?.finish(event.data.state);
  if (event.data.type === 'zelos-preview-warning') warning.value = true;
  if (event.data.type === 'zelos-preview-ready') {
    clearTimeout(loading); busy.value = false;
    if (savedState) { iframe.value?.contentWindow?.postMessage({ type: 'zelos-preview-restore', nonce: crypto.randomUUID(), state: savedState }, '*'); savedState = undefined; }
  }
}
window.addEventListener('message', message);
async function renew() {
  if (!url.value || disposed) return;
  try {
    const result = await post<{ expires: number }>(`/tasks/${props.taskId}/workspace/ticket/renew`, { url: url.value });
    if (!disposed) { renewalError.value = ''; expires = result.expires; scheduleRenewal(); }
  } catch (e) { if (!disposed) { renewalError.value = (e as Error).message; renewal = setTimeout(() => void renew(), 15000); } }
}
function scheduleRenewal() { clearTimeout(renewal); renewal = setTimeout(() => void renew(), Math.max(1000, expires - Date.now() - 60000)); }
function visibility() { if (document.visibilityState === 'visible' && expires - Date.now() < 120000) void renew(); }
document.addEventListener('visibilitychange', visibility);
async function refresh(force = false) {
  if (props.active === false && !force) return;
  const current = ++generation;
  controller?.abort(); controller = new AbortController();
  busy.value = true; error.value = '';
  try {
    const ticket = await post<{ url: string; expires: number; revision?: string }>(`/tasks/${props.taskId}/workspace/ticket`, { fileId: props.fileId, historical: props.followLatest === false, previousUrl: url.value }, { signal: controller.signal });
    if (current !== generation) return;
    renewalError.value = ''; expires = ticket.expires; scheduleRenewal();
    if (!force && ticket.revision && ticket.revision === projectRevision && url.value) { busy.value = false; return; }
    const state = await capture();
    if (current !== generation) return;
    let nextUrl = ticket.url;
    if (state?.path && url.value && state.path.startsWith(prefix(url.value))) {
      const path = state.path.slice(prefix(url.value).length);
      if (path && !path.split('/').some((part: string) => part === '..') && !path.includes('\\')) nextUrl = prefix(ticket.url) + path + (state.search || '') + (state.hash || '');
    }
    if (force) { const next = new URL(nextUrl, location.origin); next.searchParams.set('preview', crypto.randomUUID()); nextUrl = next.pathname + next.search + next.hash; }
    savedState = state; warning.value = false; projectRevision = ticket.revision || ''; url.value = nextUrl;
    clearTimeout(loading);
    loading = setTimeout(() => { busy.value = false; error.value = '网页尚未完成加载，可以重试或查看源代码。'; }, 15000);
  } catch (e) { if (current === generation) { error.value = (e as Error).message; busy.value = false; } }
}
watch(() => [props.taskId, props.fileId, props.followLatest, props.followLatest === false ? '' : props.revision, props.active], () => {
  generation++; controller?.abort();
  clearTimeout(refreshTimer);
  if (props.active !== false) refreshTimer = setTimeout(() => void refresh(), url.value ? 600 : 0);
}, { immediate: true });
onBeforeUnmount(() => { bridge.close();disposed = true; generation++; controller?.abort(); clearTimeout(refreshTimer); clearTimeout(renewal); clearTimeout(loading); pendingCapture?.finish(); window.removeEventListener('message', message); document.removeEventListener('visibilitychange', visibility); });
</script>
<template>
  <div class="project-preview" :aria-busy="busy">
    <div class="project-preview-status" role="status"><span>{{ busy ? (url ? '正在更新网站…' : '正在加载网站…') : followLatest === false ? '历史版本' : '项目预览' }}</span><span v-if="warning">部分资源未能加载</span><button type="button" @click="refresh(true)" :disabled="busy">刷新</button></div>
    <div v-if="error || renewalError" class="project-preview-error" role="alert">{{ error || renewalError }} <button @click="refresh(true)">重试</button></div>
    <div v-for="draft in pageDrafts" :key="draft.id" class="project-preview-draft"><p>{{draft.text}}</p><button @click="resolveDraft(draft.id,true)">添加到输入框</button><button @click="resolveDraft(draft.id,false)">忽略</button></div>
    <iframe v-if="url" ref="iframe" :src="url" sandbox="allow-scripts allow-downloads" referrerpolicy="no-referrer" title="网站项目预览" @load="pageLoaded" />
    <div v-else-if="busy" class="project-preview-loading">正在准备网页和配套资源…</div>
  </div>
</template>
<style scoped>
.project-preview { display: flex; flex: 1; flex-direction: column; min-height: 0; height: 100%; }
.project-preview-draft{padding:10px 12px;background:var(--wb-panel);border-bottom:1px solid var(--wb-line);font-size:12px;max-height:160px;overflow:auto}.project-preview-draft p{white-space:pre-wrap;margin-bottom:6px}.project-preview-draft button{margin-right:10px;padding:2px 8px;border:1px solid var(--z-border-strong);border-radius:5px;background:var(--wb-surface);font-size:11.5px;color:var(--wb-secondary)}
.project-preview iframe { flex: 1; width: 100%; min-height: 280px; border: 0; background: white; }
.project-preview-status { display: flex; align-items: center; gap: 12px; padding: 6px 12px; font-size: 11px; color: var(--wb-secondary); background: var(--wb-sidebar); border-bottom: 1px solid var(--wb-line); }
.project-preview-status button { margin-left: auto; padding: 2px 8px; border: 1px solid var(--wb-line); border-radius: 5px; background: var(--wb-surface); color: var(--wb-secondary); transition: background-color 120ms ease, color 120ms ease; } .project-preview-status button:hover:not(:disabled) { background: var(--wb-hover); color: var(--wb-text); }
.project-preview-error { font-size: 12px; padding: 10px 12px; color: var(--destructive); background: var(--wb-panel); }
.project-preview-error button { text-decoration: underline; }
.project-preview-loading { padding: 40px 18px; text-align: center; color: var(--wb-tertiary); font-size: 12px; }
</style>
