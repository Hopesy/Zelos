<script setup lang="ts">
import {ref,shallowRef,onMounted,onBeforeUnmount,nextTick,watch} from 'vue';
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type {PDFViewer,EventBus} from 'pdfjs-dist/web/pdf_viewer.mjs';
import 'pdfjs-dist/web/pdf_viewer.css';
import PdfThumbnail from './PdfThumbnail.vue';
const props=defineProps<{data:Uint8Array;slides?:boolean;name:string}>();
const emit=defineEmits<{error:[message:string]}>();
const container=ref<HTMLDivElement>(),pages=ref<HTMLDivElement>(),root=ref<HTMLElement>();
const document=shallowRef<pdfjs.PDFDocumentProxy>(),page=ref(1),pageInput=ref('1'),zoom=ref(props.slides?'page-fit':'page-width'),thumbnails=ref(!!props.slides),query=ref(''),matches=ref({current:0,total:0}),ready=ref(false);
let viewer:PDFViewer|undefined,eventBus:EventBus|undefined,loading:pdfjs.PDFDocumentLoadingTask|undefined,resize:ResizeObserver|undefined,disposed=false,searchTimer:ReturnType<typeof setTimeout>|undefined;
function go(value:number){if(!viewer||!Number.isInteger(value)||value<1||value>(document.value?.numPages||0)){pageInput.value=String(page.value);return;}viewer.currentPageNumber=value;}
function find(previous=false,again=false){eventBus?.dispatch('find',{source:root.value,type:again?'again':'',query:query.value,caseSensitive:false,entireWord:false,highlightAll:true,findPrevious:previous,matchDiacritics:false});}
function keyboard(event:KeyboardEvent){
  if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='f'){event.preventDefault();root.value?.querySelector<HTMLInputElement>('.pdf-search input')?.focus();}
  if(props.slides&&!(event.target instanceof HTMLInputElement||event.target instanceof HTMLSelectElement)&&['ArrowLeft','ArrowRight'].includes(event.key)){event.preventDefault();go(page.value+(event.key==='ArrowLeft'?-1:1));}
}
watch(query,()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>find(),180);});
watch(zoom,value=>{if(viewer&&ready.value)viewer.currentScaleValue=value;});
watch(thumbnails,async()=>{await nextTick();if(viewer&&ready.value)viewer.currentScaleValue=zoom.value;});
onMounted(async()=>{
  try {
    pdfjs.GlobalWorkerOptions.workerSrc=workerUrl;
    // The viewer package consumes the core installed by pdf.mjs.
    const {EventBus,PDFLinkService,PDFFindController,PDFViewer,ScrollMode}=await import('pdfjs-dist/web/pdf_viewer.mjs');
    if(disposed)return;
    eventBus=new EventBus();const links=new PDFLinkService({eventBus});links.externalLinkEnabled=false;
    const finder=new PDFFindController({eventBus,linkService:links});
    viewer=new PDFViewer({container:container.value!,viewer:pages.value!,eventBus,linkService:links,findController:finder,annotationMode:pdfjs.AnnotationMode.DISABLE,annotationEditorMode:pdfjs.AnnotationEditorType.DISABLE,maxCanvasPixels:8*1024*1024});
    links.setViewer(viewer);
    eventBus.on('pagesinit',()=>{if(disposed||!viewer)return;viewer.scrollMode=props.slides?ScrollMode.PAGE:ScrollMode.VERTICAL;viewer.currentScaleValue=zoom.value;ready.value=true;});
    eventBus.on('pagechanging',(event:{pageNumber:number})=>{page.value=event.pageNumber;pageInput.value=String(event.pageNumber);});
    eventBus.on('updatefindmatchescount',(event:{matchesCount:{current:number;total:number}})=>matches.value=event.matchesCount);
    eventBus.on('updatefindcontrolstate',(event:{matchesCount:{current:number;total:number}})=>matches.value=event.matchesCount);
    eventBus.on('pagerendered',(event:{error?:Error})=>{if(event.error&&!disposed)emit('error','页面渲染失败，请重试或切换文本预览');});
    loading=pdfjs.getDocument({data:props.data.slice(),cMapUrl:'/pdfjs/cmaps/',cMapPacked:true,standardFontDataUrl:'/pdfjs/standard_fonts/',wasmUrl:'/pdfjs/wasm/',useSystemFonts:true});
    const pdf=await loading.promise;if(disposed)return;
    document.value=pdf;links.setDocument(pdf);viewer.setDocument(pdf);
    resize=new ResizeObserver(()=>{if(viewer&&ready.value&&['page-fit','page-width'].includes(zoom.value))viewer.currentScaleValue=zoom.value;});resize.observe(container.value!);
  } catch(error){if(!disposed)emit('error',error instanceof Error?error.message:'无法打开文档预览');}
});
onBeforeUnmount(()=>{disposed=true;clearTimeout(searchTimer);resize?.disconnect();viewer?.setDocument(null as unknown as pdfjs.PDFDocumentProxy);void loading?.destroy();document.value=undefined;});
</script>
<template>
  <section ref="root" class="pdf-reader" :aria-label="name" @keydown="keyboard">
    <div class="pdf-controls">
      <button type="button" title="页面缩略图" aria-label="页面缩略图" :aria-pressed="thumbnails" @click="thumbnails=!thumbnails"><Icon name="PanelLeft" :size="16"/></button>
      <div class="pdf-pagination"><button aria-label="上一页" :disabled="!ready||page<=1" @click="go(page-1)"><Icon name="ChevronLeft" :size="16"/></button><form @submit.prevent="go(Number(pageInput))"><input v-model="pageInput" aria-label="页码" inputmode="numeric" :disabled="!ready" @blur="go(Number(pageInput))"/><span>/ {{document?.numPages||'—'}}</span></form><button aria-label="下一页" :disabled="!ready||page>=(document?.numPages||1)" @click="go(page+1)"><Icon name="ChevronRight" :size="16"/></button></div>
      <select v-model="zoom" aria-label="缩放" :disabled="!ready"><option value="page-width">适合宽度</option><option value="page-fit">适合页面</option><option value="1">100%</option><option value="1.25">125%</option><option value="1.5">150%</option><option value="2">200%</option></select>
      <div class="pdf-search"><Icon name="Search" :size="14"/><input v-model="query" aria-label="搜索文档" placeholder="查找" :disabled="!ready" @keydown.enter.prevent="find($event.shiftKey,true)"/><span v-if="query">{{matches.current}}/{{matches.total}}</span><button v-if="query" aria-label="上一个匹配" @click="find(true,true)"><Icon name="ChevronLeft" :size="14"/></button><button v-if="query" aria-label="下一个匹配" @click="find(false,true)"><Icon name="ChevronRight" :size="14"/></button></div>
    </div>
    <div class="pdf-body">
      <aside v-if="thumbnails&&document" class="pdf-thumbnails" aria-label="页面导航"><PdfThumbnail v-for="number in document.numPages" :key="number" :document="document" :page="number" :active="number===page" @select="go(number)"/></aside>
      <div class="pdf-stage"><div ref="container" class="pdf-scroll" tabindex="0" aria-label="文档页面"><div ref="pages" class="pdfViewer"/></div><p v-if="!ready" class="pdf-preparing" role="status">正在打开文档…</p></div>
    </div>
  </section>
</template>
<style scoped>
.pdf-reader{display:flex;flex:1;flex-direction:column;min-height:0;height:100%;overflow:hidden}.pdf-controls{display:flex;align-items:center;flex-wrap:wrap;min-height:44px;gap:8px;padding:6px 12px;background:var(--wb-sidebar);border-bottom:1px solid var(--wb-line);font-size:12px}.pdf-controls button{display:grid;place-items:center;flex:none;width:28px;height:28px;border-radius:6px;color:var(--wb-secondary);transition:background-color 120ms ease,color 120ms ease}.pdf-controls button:hover{background:var(--wb-hover);color:var(--wb-text)}.pdf-controls button[aria-pressed=true]{background:var(--wb-selected);color:var(--wb-text)}.pdf-controls button:disabled{opacity:.35}.pdf-controls button:focus-visible,.pdf-controls select:focus-visible{outline:2px solid var(--z-focus-line);outline-offset:1px}.pdf-pagination,.pdf-pagination form{display:flex;align-items:center;gap:4px;font-variant-numeric:tabular-nums}.pdf-pagination form>span{color:var(--wb-tertiary)}.pdf-pagination input{width:36px;height:26px;text-align:center;border:1px solid var(--z-border-strong);border-radius:6px;background:var(--wb-input);outline:none;padding:0 4px;color:var(--wb-text);font-variant-numeric:tabular-nums}.pdf-pagination input:focus-visible{border-color:var(--z-focus-line);box-shadow:0 0 0 2px var(--z-focus-ring)}.pdf-controls select{height:26px;max-width:116px;padding:0 7px;border:1px solid var(--z-border-strong);border-radius:6px;background:var(--wb-input);color:var(--wb-text)}.pdf-search{display:flex;align-items:center;gap:5px;margin-left:auto;min-width:0;height:28px;padding:0 8px;border:1px solid var(--z-border-strong);border-radius:7px;background:var(--wb-input);color:var(--wb-tertiary);transition:border-color 120ms ease,box-shadow 120ms ease}.pdf-search:focus-within{border-color:var(--z-focus-line);box-shadow:0 0 0 2px var(--z-focus-ring)}.pdf-search input{width:96px;min-width:44px;outline:none;background:transparent;color:var(--wb-text);font-size:12px}.pdf-search>span{font-size:11px;color:var(--wb-tertiary);white-space:nowrap;font-variant-numeric:tabular-nums}.pdf-search button{width:22px;height:22px}.pdf-body{display:flex;flex:1;min-height:0;overflow:hidden;background:var(--wb-panel)}.pdf-thumbnails{width:142px;flex:none;overflow:auto;padding:10px;background:var(--wb-sidebar);border-right:1px solid var(--wb-line)}.pdf-stage{position:relative;flex:1;min-width:0}.pdf-scroll{position:absolute;inset:0;overflow:auto;outline:none}.pdf-preparing{position:absolute;inset:30px 0 auto;text-align:center;font-size:12px;color:var(--wb-secondary)}.pdf-scroll :deep(.pdfViewer .page){margin:14px auto;border:0;border-radius:2px;box-shadow:0 2px 10px rgba(0,0,0,.12),0 0 0 1px rgba(0,0,0,.06)}.pdf-scroll :deep(.pdfViewer){--page-margin:14px auto;--page-border:0;--page-bg-color:#fff}.pdf-scroll :deep(.textLayer){color:transparent}.pdf-scroll :deep(.textLayer span){color:transparent}.pdf-scroll :deep(.textLayer .highlight){background:color-mix(in srgb,var(--z-caution) 32%,transparent);border-radius:2px}
@media(max-width:600px){.pdf-thumbnails{width:92px;padding:6px}.pdf-thumbnails :deep(.pdf-thumbnail){width:78px}.pdf-thumbnails :deep(canvas){width:68px}.pdf-search{flex:1 1 130px}.pdf-search input{flex:1;width:50px}.pdf-controls{gap:3px;padding:6px}}
</style>
