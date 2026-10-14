<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { api } from '@/lib/api';
import { useReplyPreference } from '@/lib/reply-disclosure';
type Page = { status: string; error?: string; streams: Record<string, { characters: number }>; text: string; offset: number; nextOffset: number | null };
const props = defineProps<{ url: string; source?: string }>();
const channels = computed(() => props.source === 'desktop' ? [['combined','命令输出']] : [['stdout','标准输出'],['stderr','错误输出']]);
const channel = useReplyPreference(() => 'log-channel:' + props.url, props.source === 'desktop' ? 'combined' : 'stdout');
const page = ref<Page>(), busy = ref(false), error = ref(''), history = ref<number[]>([]);
const characters = computed(() => page.value?.streams[channel.value]?.characters || 0);
let request: AbortController | undefined, generation = 0;
async function load(offset = 0, direction: 'next' | 'previous' | 'refresh' = 'refresh') {
  request?.abort(); request = new AbortController(); const current = ++generation;
  busy.value = true; error.value = '';
  try {
    const value = await api<Page>(props.url + `?channel=${channel.value}&offset=${offset}`, { signal: request.signal });
    if (current !== generation) return;
    if (direction === 'next' && page.value) history.value.push(page.value.offset);
    if (direction === 'previous') history.value.pop();
    page.value = value;
  } catch (e) { if (current === generation) error.value = (e as Error).message; }
  finally { if (current === generation) busy.value = false; }
}
watch(() => [props.url, channel.value], () => { page.value = undefined; history.value = []; void load(); }, { immediate: true });
onBeforeUnmount(() => { ++generation; request?.abort(); });
</script>
<template>
  <div class="command-log" :aria-busy="busy">
    <div class="log-toolbar">
      <button v-for="item in channels" :key="item[0]" type="button" :aria-pressed="channel===item[0]" @click="channel=item[0]!">{{ item[1] }}</button>
      <a v-if="page && !['unavailable','running'].includes(page.status)" :href="'/api'+url+'/download?channel='+channel" download :aria-label="'下载命令'+(channel==='combined'?'输出':channel==='stdout'?'标准输出':'错误输出')"><Icon name="Download" :size="13" />下载日志</a>
    </div>
    <p v-if="error" class="log-error" role="alert">{{ error }} <button type="button" @click="load(page?.offset || 0)">重试</button></p>
    <p v-if="page?.error" class="log-notice" role="status">{{ page.error }}</p>
    <p v-else-if="page?.status==='running'" class="log-notice">命令仍在执行，当前显示已保存的输出。<button type="button" @click="load(page?.offset || 0)">刷新</button></p>
    <p v-if="busy && !page" class="log-notice">正在读取命令日志…</p>
    <template v-if="page && page.status!=='unavailable'">
      <pre><code>{{ page.text || '该通道没有输出' }}</code></pre>
      <div class="log-pagination"><span>{{ page.offset.toLocaleString() }}–{{ (page.offset+page.text.length).toLocaleString() }} / {{ characters.toLocaleString() }} 字符</span><button type="button" :disabled="busy || !history.length" @click="load(history[history.length-1]!, 'previous')">上一段</button><button type="button" :disabled="busy || page.nextOffset===null" @click="load(page.nextOffset!, 'next')">下一段</button></div>
    </template>
  </div>
</template>
<style scoped>
.command-log { min-width:0; }.log-toolbar { display:flex; align-items:center; flex-wrap:wrap; gap:5px; margin-bottom:8px; font-size:11px; color:var(--wb-secondary); }.log-toolbar button,.log-toolbar a { display:flex; align-items:center; gap:5px; padding:4px 7px; border-radius:5px; }.log-toolbar button:hover,.log-toolbar a:hover,.log-toolbar [aria-pressed=true] { background:var(--wb-panel); color:var(--wb-text); }.log-toolbar a { margin-left:auto; }pre { max-height:360px; overflow:auto; white-space:pre-wrap; overflow-wrap:anywhere; font:11px/1.65 var(--font-mono,monospace); margin:0; tab-size:2; }.log-error,.log-notice { font-size:11px; line-height:1.6; margin:6px 0; color:var(--wb-tertiary); }.log-error { color:var(--wb-danger,#c2413c); }.log-notice button,.log-error button { text-decoration:underline; }.log-pagination { display:flex; align-items:center; gap:10px; margin-top:8px; font-size:10px; color:var(--wb-tertiary); }.log-pagination span { margin-right:auto; }.log-pagination button:disabled { opacity:.4; cursor:default; }
</style>
<style scoped>
pre { padding:10px 12px; border:0; border-radius:4px; background:var(--tool-code-bg); color:var(--tool-code-text); font:12px/1.8 var(--z-mono); overscroll-behavior:contain; }
pre code { font:inherit; }
</style>
