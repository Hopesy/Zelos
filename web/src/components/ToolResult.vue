<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from 'vue';
import { api } from '@/lib/api';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import CommandLog from './CommandLog.vue';
import { useReplyPreference } from '@/lib/reply-disclosure';
type Part = { type: string; index: number; text?: string; truncated?: boolean; totalCharacters?: number; url?: string; uri?: string; name?: string; size?: number };
type Manifest = { parts: Part[]; nextOffset: number | null; totalParts: number; hasStructured: boolean; characters: number; sourceTruncated?: boolean; commandLog?: { url: string; status: string; source?: string } };
type Page = { text: string; offset: number; nextOffset: number | null; totalCharacters: number };
const props = defineProps<{ url: string; technical?: boolean; preferLog?: boolean; initialView?: 'content' | 'text' | 'json' }>();
const manifest = useReplyPreference<Manifest | undefined>(() => 'result-manifest:' + props.url, undefined);
const page = ref<Page>(), busy = ref(false), error = ref('');
const viewPreference = useReplyPreference(() => `result-view:${props.technical ? 'technical' : 'main'}:${props.url}`, '');
const hasLog = computed(() => !!manifest.value?.commandLog && manifest.value.commandLog.status !== 'unavailable');
const view = computed(() => viewPreference.value || (hasLog.value && (!props.technical || props.preferLog) ? 'log' : props.initialView || (props.technical ? 'json' : 'content')));
const selectedImage = ref<Part | null>(null);
const imageZoom = ref('fit'), imageWidth = ref(0);
const imageStyle = computed(() => imageZoom.value === 'fit' || !imageWidth.value ? {} : {
  width: `${imageWidth.value * Number(imageZoom.value) / 100}px`, maxWidth: 'none', maxHeight: 'none',
});
watch(selectedImage, () => { imageZoom.value = 'fit'; imageWidth.value = 0; });
let generation = 0, request: AbortController | undefined;
async function load(offset = 0, append = false) {
  request?.abort(); request = new AbortController(); const current = ++generation;
  busy.value = true; error.value = '';
  try {
    // Load the manifest first so command output can be the default view and
    // technical formats remain available without a second row of tabs.
    if (!manifest.value && view.value !== 'content') {
      const metadata = await api<Manifest>(props.url + '?view=content&offset=0', { signal: request.signal });
      if (current !== generation) return;
      manifest.value = metadata;
    }
    if (view.value === 'log') return;
    const requestedView = view.value;
    const value = await api<Manifest & Page>(props.url + `?view=${requestedView}&offset=${offset}`, { signal: request.signal });
    if (current !== generation) return;
    if (requestedView === 'content') manifest.value = { ...value, parts: append ? [...(manifest.value?.parts || []), ...value.parts] : value.parts };
    else page.value = value;
  } catch (e) { if (current === generation) error.value = (e as Error).message; }
  finally { if (current === generation) busy.value = false; }
}
function select(next: string) { request?.abort(); ++generation; busy.value = false; error.value = ''; viewPreference.value = next; page.value = undefined; if (next !== 'log') void load(); }
function displayText(text?: string) {
  if (!text) return '';
  try { const value = JSON.parse(text); return value && typeof value === 'object' ? JSON.stringify(value, null, 2) : text; }
  catch { return text; }
}
watch(() => props.url, () => { selectedImage.value = null; page.value = undefined; void load(); }, { immediate: true });
onBeforeUnmount(() => { ++generation; request?.abort(); });
</script>
<template>
  <div class="tool-result" :aria-busy="busy">
    <div class="result-actions">
      <select v-if="technical" class="result-format" aria-label="返回数据格式" :value="view" @change="select(($event.target as HTMLSelectElement).value)">
        <option value="json">原始 JSON</option>
        <option value="text">全部文本</option>
        <option v-if="manifest?.hasStructured" value="structured">结构数据</option>
        <option value="content">内容与附件</option>
        <option v-if="hasLog" value="log">命令日志</option>
      </select>
      <template v-else-if="hasLog">
        <button type="button" :aria-pressed="view==='log'" @click="select('log')">命令输出</button>
        <button type="button" :aria-pressed="view==='content'" @click="select('content')">返回摘要</button>
      </template>
      <button v-else-if="view==='text'" type="button" @click="select('content')"><Icon name="ArrowLeft" :size="12" />返回摘要</button>
      <a v-if="view!=='log'" class="result-download" :href="'/api'+url+'/download?format='+(['json','structured'].includes(view) ? view : 'text')" download :aria-label="view==='structured' ? '下载结构化数据' : view==='json' ? '下载结果 JSON' : '下载结果文本'"><Icon name="Download" :size="13" /><span>下载</span></a>
    </div>
    <p v-if="error" class="result-error" role="alert">{{ error }} <button type="button" @click="load()">重试</button></p>
    <p v-if="manifest?.sourceTruncated && !manifest.commandLog" class="result-notice">工具返回了截断内容，完整命令日志尚未附加。</p>
    <p v-if="busy && (view==='content' ? !manifest : view!=='log' && !page)" class="result-notice" role="status">正在读取工具结果…</p>
    <div v-if="view==='content' && manifest" class="result-parts">
      <template v-for="part in manifest.parts" :key="part.index">
        <div v-if="part.type==='text'">
          <pre class="result-text"><code>{{ displayText(part.text) }}</code></pre>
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
      <pre class="result-text"><code>{{ page.text || '无文本内容' }}</code></pre>
      <div class="result-pagination"><span>{{ page.offset.toLocaleString() }}–{{ (page.offset+page.text.length).toLocaleString() }} / {{ page.totalCharacters.toLocaleString() }} 字符</span><button type="button" :disabled="busy || page.offset===0" @click="load(Math.max(0,page.offset-32000))">上一段</button><button type="button" :disabled="busy || page.nextOffset===null" @click="load(page.nextOffset!)">下一段</button></div>
    </div>
  </div>
  <Dialog :open="!!selectedImage" @update:open="open=>{if(!open) selectedImage=null}">
    <DialogContent class="tool-result-image-dialog" :aria-describedby="undefined">
      <DialogTitle>工具图片</DialogTitle>
      <div v-if="selectedImage" class="tool-image-toolbar">
        <select v-model="imageZoom" aria-label="图片缩放" :disabled="!imageWidth">
          <option value="fit">适合窗口</option><option value="50">50%</option><option value="100">100% · 原始尺寸</option><option value="200">200%</option>
        </select>
        <a :href="selectedImage.url" download><Icon name="Download" :size="14" />下载原图</a>
      </div>
      <div v-if="selectedImage" class="tool-image-canvas" tabindex="0" aria-label="图片预览，可滚动查看放大的内容">
        <img :src="selectedImage.url" :alt="selectedImage.name || '工具返回的图片'" :style="imageStyle" @load="imageWidth=($event.target as HTMLImageElement).naturalWidth" />
      </div>
    </DialogContent>
  </Dialog>
</template>
<style scoped>
.result-actions [aria-pressed=true] { background:var(--wb-panel); color:var(--wb-text); }
.result-format { max-width:100%; padding:4px 7px; border:1px solid var(--wb-line); border-radius:5px; background:var(--wb-panel); color:var(--wb-text); font:inherit; }
.result-actions button:focus-visible,.result-format:focus-visible { outline:2px solid var(--wb-tertiary); outline-offset:2px; }
:global(.tool-result-image-dialog) { width:min(1200px,calc(100vw - 32px)); max-width:calc(100vw - 32px); max-height:90vh; overflow:hidden; background:var(--wb-surface); color:var(--wb-text); }
.tool-image-toolbar { display:flex; align-items:center; justify-content:space-between; gap:12px; font-size:12px; color:var(--wb-secondary); }.tool-image-toolbar select { padding:5px 8px; border:1px solid var(--wb-line); border-radius:5px; background:var(--wb-surface); color:inherit; }.tool-image-toolbar a { display:flex; align-items:center; gap:6px; }
.tool-image-canvas { min-width:0; min-height:0; max-height:65vh; overflow:auto; overscroll-behavior:contain; }.tool-image-canvas img { display:block; max-width:100%; max-height:65vh; width:auto; height:auto; object-fit:contain; margin:auto; }.tool-image-canvas:focus-visible,.tool-image-toolbar select:focus-visible { outline:2px solid var(--wb-tertiary); outline-offset:2px; }
.tool-result { min-width:0; }.result-actions { display:flex; align-items:center; gap:4px; flex-wrap:wrap; margin:0 0 10px; font-size:11px; color:var(--wb-secondary); }.result-actions button,.result-actions a { display:flex; align-items:center; gap:5px; padding:4px 7px; border-radius:5px; }.result-actions button:hover,.result-actions a:hover,.result-actions .active { background:var(--wb-panel); color:var(--wb-text); }.result-download { margin-left:auto; }.result-parts { display:grid; gap:10px; }.result-text { max-height:360px; overflow:auto; white-space:pre-wrap; overflow-wrap:anywhere; font:12px/1.8 var(--z-mono); margin:0; tab-size:2; padding:10px 12px; background:var(--tool-code-bg); color:var(--tool-code-text); border:0; border-radius:4px; overscroll-behavior:contain; }.result-image { position:relative; display:block; width:fit-content; max-width:100%; border:1px solid var(--wb-line); border-radius:8px; overflow:hidden; }.result-image img { display:block; max-width:100%; max-height:320px; object-fit:contain; }.result-image span { position:absolute; right:6px; bottom:6px; display:flex; align-items:center; gap:4px; font-size:10px; padding:4px 6px; background:#000a; color:white; border-radius:4px; }.result-file,.result-link { display:flex; align-items:center; gap:7px; font-size:12px; overflow-wrap:anywhere; }.result-file { padding:9px; border:1px solid var(--wb-line); border-radius:7px; }.result-file span { margin-left:auto; font-size:10px; color:var(--wb-tertiary); }.result-notice,.result-error { font-size:11px; line-height:1.6; margin:6px 0; color:var(--wb-tertiary); }.result-error { color:var(--wb-danger,#c2413c); }.result-notice button,.result-error button { text-decoration:underline; }.result-more { font-size:11px; justify-self:start; padding:5px 8px; border:1px solid var(--wb-line); border-radius:5px; }.result-pagination { display:flex; align-items:center; gap:10px; margin-top:8px; font-size:10px; color:var(--wb-tertiary); }.result-pagination span { margin-right:auto; }.result-pagination button:disabled,.result-more:disabled { opacity:.4; cursor:default; }
.result-text code { font:inherit; }
</style>
