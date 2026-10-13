<script setup lang="ts">
import { ref, watch, onBeforeUnmount } from 'vue';
import { api } from '@/lib/api';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import CommandLog from './CommandLog.vue';
import { useReplyPreference } from '@/lib/reply-disclosure';
type Part = { type: string; index: number; text?: string; truncated?: boolean; totalCharacters?: number; url?: string; uri?: string; name?: string; size?: number };
type Manifest = { parts: Part[]; nextOffset: number | null; totalParts: number; hasStructured: boolean; characters: number; sourceTruncated?: boolean; commandLog?: { url: string; status: string; source?: string } };
type Page = { text: string; offset: number; nextOffset: number | null; totalCharacters: number };
const props = defineProps<{ url: string }>();
const manifest = useReplyPreference<Manifest | undefined>(() => 'result-manifest:' + props.url, undefined);
const page = ref<Page>(), busy = ref(false), error = ref('');
const view = useReplyPreference(() => 'result-view:' + props.url, 'content');
const selectedImage = ref<Part | null>(null);
let generation = 0, request: AbortController | undefined;
async function load(offset = 0, append = false) {
  request?.abort(); request = new AbortController(); const current = ++generation;
  busy.value = true; error.value = '';
  try {
    const value = await api<Manifest & Page>(props.url + `?view=${view.value === 'log' ? 'content' : view.value}&offset=${offset}`, { signal: request.signal });
    if (current !== generation) return;
    if (view.value === 'content' || view.value === 'log') manifest.value = { ...value, parts: append ? [...(manifest.value?.parts || []), ...value.parts] : value.parts };
    else page.value = value;
  } catch (e) { if (current === generation) error.value = (e as Error).message; }
  finally { if (current === generation) busy.value = false; }
}
function select(next: string) { request?.abort(); ++generation; busy.value = false; error.value = ''; view.value = next; page.value = undefined; if (next !== 'log') void load(); }
function displayText(text?: string) {
  if (!text) return '';
  try { const value = JSON.parse(text); return value && typeof value === 'object' ? JSON.stringify(value, null, 2) : text; }
  catch { return text; }
}
watch(() => props.url, () => { page.value = undefined; void load(); }, { immediate: true });
onBeforeUnmount(() => { ++generation; request?.abort(); });
</script>
<template>
  <div class="tool-result" :aria-busy="busy">
    <div class="result-actions">
      <button type="button" :class="{ active: view==='content' }" @click="select('content')">内容</button>
      <button type="button" :class="{ active: view==='text' }" @click="select('text')">全部文本</button>
      <button v-if="manifest?.hasStructured" type="button" :class="{ active: view==='structured' }" @click="select('structured')">结构数据</button>
      <button type="button" :class="{ active: view==='json' }" @click="select('json')">JSON</button>
      <button v-if="manifest?.commandLog" type="button" :class="{ active: view==='log' }" @click="select('log')">命令日志</button>
      <a v-if="view!=='log'" class="result-download" :href="'/api'+url+'/download?format='+(['json','structured'].includes(view) ? view : 'text')" download :aria-label="view==='structured' ? '下载结构化数据' : view==='json' ? '下载结果 JSON' : '下载结果文本'"><Icon name="Download" :size="13" /><span>下载</span></a>
    </div>
    <p v-if="error" class="result-error" role="alert">{{ error }} <button type="button" @click="load()">重试</button></p>
    <p v-if="manifest?.sourceTruncated && !manifest.commandLog" class="result-notice">工具返回了截断内容，完整命令日志尚未附加。</p>
    <p v-if="busy && !manifest && !page" class="result-notice" role="status">正在读取工具结果…</p>
    <div v-if="view==='content' && manifest" class="result-parts">
      <template v-for="part in manifest.parts" :key="part.index">
        <div v-if="part.type==='text'">
          <pre class="result-text">{{ displayText(part.text) }}</pre>
          <p v-if="part.truncated" class="result-notice">已折叠中间内容，共 {{ part.totalCharacters?.toLocaleString() }} 字符。<button type="button" @click="select('text')">查看全部文本</button></p>
        </div>
        <button v-else-if="part.type==='image'" type="button" class="result-image" :aria-label="'打开工具图片 '+part.name" @click="selectedImage=part"><img :src="part.url" :alt="'工具返回图片 '+part.name" loading="lazy" /><span><Icon name="Maximize2" :size="12" />查看原图</span></button>
        <a v-else-if="part.type==='file'" :href="part.url" download class="result-file"><Icon name="File" :size="15" />{{ part.name }}<span>{{ ((part.size || 0)/1024).toFixed(1) }} KB</span><Icon name="Download" :size="13" /></a>
        <a v-else-if="part.type==='link'" :href="part.uri" target="_blank" rel="noopener noreferrer" class="result-link"><Icon name="ExternalLink" :size="13" />{{ part.name }}</a>
      </template>
      <button v-if="manifest.nextOffset!==null" type="button" class="result-more" :disabled="busy" @click="load(manifest.nextOffset!, true)">加载更多内容（{{ manifest.parts.length }} / {{ manifest.totalParts }}）</button>
    </div>
    <CommandLog v-else-if="view==='log' && manifest?.commandLog" :url="manifest.commandLog.url" :source="manifest.commandLog.source" />
    <div v-else-if="page" class="result-page">
      <pre class="result-text">{{ page.text || '无文本内容' }}</pre>
      <div class="result-pagination"><span>{{ page.offset.toLocaleString() }}–{{ (page.offset+page.text.length).toLocaleString() }} / {{ page.totalCharacters.toLocaleString() }} 字符</span><button type="button" :disabled="busy || page.offset===0" @click="load(Math.max(0,page.offset-32000))">上一段</button><button type="button" :disabled="busy || page.nextOffset===null" @click="load(page.nextOffset!)">下一段</button></div>
    </div>
  </div>
  <Dialog :open="!!selectedImage" @update:open="open=>{if(!open) selectedImage=null}">
    <DialogContent class="tool-result-image-dialog" :aria-describedby="undefined">
      <DialogTitle>工具图片</DialogTitle>
      <img v-if="selectedImage" :src="selectedImage.url" :alt="selectedImage.name || '工具返回的图片'" />
      <a v-if="selectedImage" :href="selectedImage.url" download><Icon name="Download" :size="14" />下载原图</a>
    </DialogContent>
  </Dialog>
</template>
<style scoped>
:global(.tool-result-image-dialog) { width:min(900px,calc(100vw - 32px)); max-width:calc(100vw - 32px); max-height:90vh; overflow:auto; background:var(--wb-surface); color:var(--wb-text); }.tool-result-image-dialog img { max-width:100%; max-height:70vh; object-fit:contain; margin:auto; }.tool-result-image-dialog > a { display:flex; justify-content:center; align-items:center; gap:6px; padding:8px; font-size:12px; border:1px solid var(--wb-line); border-radius:7px; }
.tool-result { min-width:0; }.result-actions { display:flex; align-items:center; gap:4px; flex-wrap:wrap; margin:0 0 10px; font-size:11px; color:var(--wb-secondary); }.result-actions button,.result-actions a { display:flex; align-items:center; gap:5px; padding:4px 7px; border-radius:5px; }.result-actions button:hover,.result-actions a:hover,.result-actions .active { background:var(--wb-panel); color:var(--wb-text); }.result-download { margin-left:auto; }.result-parts { display:grid; gap:10px; }.result-text { max-height:360px; overflow:auto; white-space:pre-wrap; overflow-wrap:anywhere; font:11px/1.65 var(--font-mono,monospace); margin:0; tab-size:2; }.result-image { position:relative; display:block; width:fit-content; max-width:100%; border:1px solid var(--wb-line); border-radius:8px; overflow:hidden; }.result-image img { display:block; max-width:100%; max-height:320px; object-fit:contain; }.result-image span { position:absolute; right:6px; bottom:6px; display:flex; align-items:center; gap:4px; font-size:10px; padding:4px 6px; background:#000a; color:white; border-radius:4px; }.result-file,.result-link { display:flex; align-items:center; gap:7px; font-size:12px; overflow-wrap:anywhere; }.result-file { padding:9px; border:1px solid var(--wb-line); border-radius:7px; }.result-file span { margin-left:auto; font-size:10px; color:var(--wb-tertiary); }.result-notice,.result-error { font-size:11px; line-height:1.6; margin:6px 0; color:var(--wb-tertiary); }.result-error { color:var(--wb-danger,#c2413c); }.result-notice button,.result-error button { text-decoration:underline; }.result-more { font-size:11px; justify-self:start; padding:5px 8px; border:1px solid var(--wb-line); border-radius:5px; }.result-pagination { display:flex; align-items:center; gap:10px; margin-top:8px; font-size:10px; color:var(--wb-tertiary); }.result-pagination span { margin-right:auto; }.result-pagination button:disabled,.result-more:disabled { opacity:.4; cursor:default; }
</style>
