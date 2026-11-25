<script setup lang="ts">
import {computed,ref,watch,onBeforeUnmount,defineAsyncComponent} from 'vue';
import {useZelos} from '@/stores/zelos';
import {createPreviewRequest} from '@/lib/preview-request';
import type {DocumentContent} from '@/lib/files';
import type {OfficeWorkbook} from '@/lib/office-workbook';
import DocumentPreview from './DocumentPreview.vue';
const PdfReader=defineAsyncComponent(()=>import('./PdfReader.vue'));
const SpreadsheetPreview=defineAsyncComponent(()=>import('./SpreadsheetPreview.vue'));
const props=defineProps<{base:string;name:string}>();
const zelos=useZelos(),mode=ref<'layout'|'table'|'text'>('layout'),readerError=ref('');
const spreadsheet=computed(()=>/\.xlsx$/i.test(props.name)),slides=computed(()=>/\.(pptx|odp)$/i.test(props.name));
const pdf=createPreviewRequest<Uint8Array>('pdf'),table=createPreviewRequest<OfficeWorkbook>(),text=createPreviewRequest<DocumentContent>();
const {value:pdfData}=pdf,{value:workbook}=table,{value:document}=text;
const active=computed(()=>mode.value==='layout'?pdf:mode.value==='table'?table:text);
const busy=computed(()=>active.value.busy.value),error=computed(()=>readerError.value||active.value.error.value);
function reset(){pdf.reset();table.reset();text.reset();readerError.value='';}
async function load(){reset();await active.value.load(props.base+(mode.value==='layout'?'/preview-pdf':mode.value==='table'?'/workbook':'/content'));}
function switchMode(value:typeof mode.value){if(value===mode.value)return;mode.value=value;void load();}
watch([()=>props.base,()=>props.name,()=>zelos.accountEpoch],()=>{mode.value=spreadsheet.value?'table':'layout';void load();},{immediate:true});
onBeforeUnmount(reset);
</script>
<template>
  <section class="office-preview" :aria-busy="busy" aria-label="Office 文件预览">
    <div class="office-toolbar"><div class="office-modes" role="group" aria-label="Office 预览方式">
      <button v-if="spreadsheet" :aria-pressed="mode==='table'" @click="switchMode('table')"><Icon name="Table" :size="14"/>表格</button>
      <button :aria-pressed="mode==='layout'" @click="switchMode('layout')"><Icon name="PanelsTopLeft" :size="14"/>{{spreadsheet?'打印预览':slides?'幻灯片':'文档'}}</button>
      <button :aria-pressed="mode==='text'" @click="switchMode('text')"><Icon name="FileText" :size="14"/>文本</button>
    </div><span class="office-readonly">只读</span></div>
    <div v-if="busy" class="office-loading" role="status"><Icon name="LoaderCircle" :size="22" class="office-spinner"/><p>{{mode==='layout'?'正在准备文档预览…':mode==='table'?'正在读取工作表…':'正在提取文本…'}}</p></div>
    <div v-else-if="error" class="office-error" role="alert"><Icon name="FileText" :size="28"/><b>暂时无法预览</b><p>{{error}}</p><div><Button size="sm" variant="outline" @click="load">重试</Button><Button v-if="mode!=='text'" size="sm" variant="ghost" @click="switchMode('text')">查看文本</Button><Button v-if="mode==='table'" size="sm" variant="ghost" @click="switchMode('layout')">打印预览</Button><a :href="'/api'+base+'/download'">下载原文件</a></div></div>
    <PdfReader v-else-if="mode==='layout'&&pdfData" :data="pdfData" :slides="slides" :name="name" @error="readerError=$event"/>
    <SpreadsheetPreview v-else-if="mode==='table'&&workbook" :workbook="workbook"/>
    <div v-else-if="mode==='text'&&document" class="office-extracted"><DocumentPreview :document="document"/></div>
    <footer v-if="mode==='layout'&&!error" class="office-footer">{{slides?'使用左右方向键翻页':'可选择文字复制，或搜索文档内容'}}<span>字体与分页可能与原应用略有差异</span></footer>
  </section>
</template>
<style scoped>
.office-preview{display:flex;flex:1;flex-direction:column;height:100%;min-height:320px;overflow:hidden;background:var(--wb-canvas);color:var(--wb-text)}.office-toolbar{display:flex;align-items:center;min-height:44px;gap:12px;padding:6px 12px;background:var(--wb-sidebar);border-bottom:1px solid var(--wb-line);flex:none}.office-modes{display:flex;gap:3px;padding:3px;border:1px solid var(--wb-line);background:var(--wb-panel);border-radius:8px}.office-modes button{display:flex;align-items:center;gap:5px;padding:5px 10px;border-radius:6px;font-size:12px;font-weight:500;color:var(--wb-secondary);transition:all 120ms ease}.office-modes button[aria-pressed=true]{background:var(--wb-canvas);color:var(--wb-text);box-shadow:0 1px 2px rgba(0,0,0,.06),0 0 0 1px var(--wb-line)}.office-modes button:focus-visible{outline:2px solid var(--z-focus-line);outline-offset:1px}.office-readonly{margin-left:auto;color:var(--wb-tertiary);font-size:11px}.office-loading{display:flex;flex:1;align-items:center;justify-content:center;flex-direction:column;gap:12px;font-size:12px;color:var(--wb-secondary)}.office-spinner{animation:office-spin 1s linear infinite}.office-error{display:flex;flex:1;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:24px;text-align:center;color:var(--wb-secondary)}.office-error b{font-size:14px}.office-error p{font-size:12px;line-height:1.7;max-width:420px;overflow-wrap:anywhere}.office-error>div{display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:8px}.office-error a{font-size:12px;text-decoration:underline}.office-extracted{flex:1;min-height:0;overflow:auto;padding:16px}.office-footer{display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px 12px;padding:7px 12px;border-top:1px solid var(--wb-line);font-size:10px;line-height:1.5;color:var(--wb-tertiary)}@keyframes office-spin{to{transform:rotate(360deg)}}@media(prefers-reduced-motion:reduce){.office-spinner{animation:none}}
</style>
