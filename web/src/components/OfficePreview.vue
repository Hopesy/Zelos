<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from 'vue';
import { useZelos } from '@/stores/zelos';
import { createPreviewRequest } from '@/lib/preview-request';
import type { DocumentContent } from '@/lib/files';
import DocumentPreview from './DocumentPreview.vue';
type Page = { page:number; totalPages:number; width:number; height:number; image:string; contentHash:string; renderer:string; notice:string };
const props = defineProps<{ base:string; name:string }>();
const zelos = useZelos(), mode = ref<'layout'|'text'>('layout'), page = ref(1), total = ref(0), pageInput = ref('1'), zoom = ref('fit');
const layout = createPreviewRequest<Page>(), text = createPreviewRequest<DocumentContent>();
const { value: rendered, busy: rendering, error: renderError } = layout;
const { value: document, busy: extracting, error: textError } = text;
const busy = computed(() => mode.value === 'layout' ? rendering.value : extracting.value);
const error = computed(() => mode.value === 'layout' ? renderError.value : textError.value);
const max = computed(() => Math.min(total.value || 1, 200));
const imageStyle = computed(() => zoom.value === 'fit' ? {} : zoom.value === 'page' ? { maxHeight:'100%', objectFit:'contain' as const, width:'auto' } : { width: `${(rendered.value?.width || 800) * Number(zoom.value) / 100}px`, maxWidth:'none' });
let epoch = 0;
async function load() {
  const current = ++epoch;
  if (mode.value === 'text') { layout.reset(); await text.load(props.base + '/content'); }
  else {
    text.reset(); await layout.load(props.base + '/layout?page=' + page.value);
    if (current === epoch && rendered.value) total.value = rendered.value.totalPages;
  }
}
watch([() => props.base, () => zelos.user?.id], () => { page.value = 1; pageInput.value = '1'; total.value = 0; mode.value = 'layout'; zoom.value = /\.(pptx|odp)$/i.test(props.name) ? 'page' : 'fit'; void load(); }, {immediate:true});
function switchMode(value:'layout'|'text') { if (mode.value === value) return; mode.value = value; void load(); }
function go(value:number) { if (busy.value || value === page.value || !Number.isInteger(value) || value < 1 || value > max.value) { pageInput.value = String(page.value); return; } page.value = value; pageInput.value = String(value); void load(); }
onBeforeUnmount(() => { epoch++; layout.reset(); text.reset(); });
</script>
<template>
  <section class="office-preview" :aria-busy="busy" aria-label="Office 文件预览">
    <div class="office-toolbar">
      <div class="office-modes" role="group" aria-label="Office 预览方式"><button :aria-pressed="mode === 'layout'" @click="switchMode('layout')"><Icon name="PanelsTopLeft" :size="14" />版式</button><button :aria-pressed="mode === 'text'" @click="switchMode('text')"><Icon name="FileText" :size="14" />文本</button></div>
      <template v-if="mode === 'layout'"><div class="office-pager"><button aria-label="上一页" :disabled="busy || page <= 1" @click="go(page - 1)"><Icon name="ChevronLeft" :size="16" /></button><form @submit.prevent="go(Number(pageInput))"><input v-model="pageInput" aria-label="预览页码" inputmode="numeric" maxlength="3" :disabled="busy || !total" @blur="go(Number(pageInput))" /><span>/ {{ total || '—' }}</span></form><button aria-label="下一页" :disabled="busy || page >= max" @click="go(page + 1)"><Icon name="ChevronRight" :size="16" /></button></div><AppSelect
        v-model="zoom"
        aria-label="预览缩放"
        :options="[
          { value: 'fit', label: '适合宽度' },
          { value: 'page', label: '适合页面' },
          { value: '100', label: '100%' },
          { value: '125', label: '125%' },
          { value: '150', label: '150%' },
        ]"
      /></template>
      <span v-else class="office-text-label">提取正文 · 可查找</span>
    </div>
    <div v-if="busy" class="office-loading" role="status"><div class="office-paper-skeleton"><span/><span/><span/><span/><span/></div><p>{{ mode === 'layout' ? '正在准备文档页面…' : '正在提取文档内容…' }}</p><small v-if="mode === 'layout'">首次打开需要转换，原文件保持不变</small></div>
    <div v-else-if="error" class="office-error" role="alert"><Icon name="FileText" :size="30" /><h3>{{ mode === 'layout' ? '版式预览暂不可用' : '暂时无法提取文本' }}</h3><p>{{ error }}</p><div><Button variant="outline" @click="load"><Icon name="RefreshCw" :size="14" />重试</Button><Button v-if="mode === 'layout'" variant="ghost" @click="switchMode('text')">查看文本</Button><a :href="'/api' + base + '/download'">下载原文件</a></div></div>
    <div v-else-if="mode === 'layout' && rendered" class="office-canvas" tabindex="0" aria-label="文档版式页面"><img :src="'data:image/png;base64,' + rendered.image" :width="rendered.width" :height="rendered.height" :style="imageStyle" :alt="`${name}，第 ${rendered.page} 页，共 ${rendered.totalPages} 页`" @error="renderError = '页面图片加载失败，请重试'" /></div>
    <div v-else-if="document" class="office-extracted"><DocumentPreview :document="document" /></div>
    <footer v-if="mode === 'layout'" class="office-footer"><span v-if="rendered" class="office-location"><Icon :name="rendered.renderer === 'device' ? 'Monitor' : 'FileText'" :size="12" />{{ rendered.renderer === 'device' ? '本机渲染' : '服务端渲染' }}</span><span>LibreOffice 版式 · 只读</span><span v-if="total > 200">当前支持前 200 页，全文请下载查看</span><span class="office-layout-note">字体与分页可能与 Microsoft Office 不同</span></footer>
  </section>
</template>
<style scoped>
.office-preview{display:flex;flex-direction:column;height:100%;min-height:360px;overflow:hidden;background:var(--wb-bg);color:var(--wb-text)}.office-toolbar{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:10px 14px;border-bottom:1px solid var(--wb-line);flex:none}.office-modes{display:flex;padding:3px;background:var(--z-hover-soft);border-radius:7px}.office-modes button{display:flex;align-items:center;gap:5px;padding:5px 10px;border-radius:5px;font-size:11px;color:var(--wb-tertiary)}.office-modes button[aria-pressed=true]{background:var(--wb-bg);color:var(--wb-text);box-shadow:0 1px 3px #0000000b}.office-pager{display:flex;align-items:center;gap:5px;margin-left:auto}.office-pager button{padding:5px;border-radius:5px}.office-pager button:hover{background:var(--z-hover-soft)}.office-pager form{display:flex;align-items:center;gap:3px;font-size:11px;color:var(--wb-tertiary)}.office-pager input{width:30px;border:1px solid var(--wb-line);border-radius:4px;text-align:center;background:var(--wb-bg);color:var(--wb-text);padding:3px 0}.office-toolbar select{font-size:11px;border:1px solid var(--wb-line);border-radius:5px;background:var(--wb-bg);padding:4px;color:var(--wb-secondary)}.office-text-label{font-size:11px;color:var(--wb-tertiary);margin-left:auto}.office-canvas{flex:1;min-height:0;overflow:auto;padding:24px;background:var(--z-hover-soft)}.office-canvas img{display:block;max-width:100%;width:auto;height:auto;margin:0 auto;background:white;box-shadow:0 2px 12px #00000012}.office-footer{display:flex;flex-wrap:wrap;align-items:center;gap:6px 12px;font-size:10px;color:var(--wb-tertiary);padding:9px 14px;border-top:1px solid var(--wb-line);flex:none}.office-location{display:flex;align-items:center;gap:4px}.office-layout-note{width:100%;opacity:.85}.office-loading{flex:1;min-height:0;overflow:hidden;display:flex;flex-direction:column;align-items:center;justify-content:center;background:var(--z-hover-soft);padding:24px;gap:12px}.office-paper-skeleton{width:150px;height:200px;background:var(--wb-bg);border:1px solid var(--wb-line);box-shadow:0 2px 8px #00000006;padding:30px 18px;display:flex;flex-direction:column;gap:12px}.office-paper-skeleton span{display:block;height:6px;border-radius:2px;background:var(--wb-line);animation:office-breathe 1.8s ease-in-out infinite}.office-paper-skeleton span:first-child{width:55%;height:10px;margin-bottom:10px}.office-paper-skeleton span:last-child{width:65%}.office-loading p{font-size:12px;color:var(--wb-secondary)}.office-loading small{font-size:10px;color:var(--wb-tertiary)}.office-error{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:32px 24px;gap:14px;text-align:center;color:var(--wb-tertiary)}.office-error h3{font-size:14px;color:var(--wb-text)}.office-error p{font-size:12px;line-height:1.8;max-width:420px;overflow-wrap:anywhere}.office-error>div{display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:10px}.office-error a{font-size:12px;text-decoration:underline;text-underline-offset:3px}.office-extracted{flex:1;min-height:0;overflow:auto;padding:20px}button:disabled{opacity:.35;cursor:not-allowed}button:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid var(--wb-primary);outline-offset:2px}@keyframes office-breathe{50%{opacity:.35}}@media(prefers-reduced-motion:reduce){.office-paper-skeleton span{animation:none}}@media(max-width:500px){.office-toolbar{gap:8px;padding:8px}.office-canvas{padding:12px}.office-modes button{padding:5px 7px}}
</style>
