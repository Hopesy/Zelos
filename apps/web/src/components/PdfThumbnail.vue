<script setup lang="ts">
import {ref,onMounted,onBeforeUnmount} from 'vue';
import type {PDFDocumentProxy,RenderTask} from 'pdfjs-dist';
const props=defineProps<{document:PDFDocumentProxy;page:number;active:boolean}>();
defineEmits<{select:[]}>();
const element=ref<HTMLButtonElement>(),canvas=ref<HTMLCanvasElement>();
let observer:IntersectionObserver|undefined,render:RenderTask|undefined,disposed=false;
onMounted(()=>{
  observer=new IntersectionObserver(async entries=>{
    if(!entries.some(e=>e.isIntersecting))return;observer?.disconnect();
    try {
      const page=await props.document.getPage(props.page);if(disposed||!canvas.value)return;
      const base=page.getViewport({scale:1}),viewport=page.getViewport({scale:104/base.width});
      canvas.value.width=Math.ceil(viewport.width);canvas.value.height=Math.ceil(viewport.height);
      render=page.render({canvas:canvas.value,viewport});await render.promise;
    } catch { /* The full page retains its own error feedback. */ }
  },{root:element.value?.parentElement,rootMargin:'150px'});
  if(element.value)observer.observe(element.value);
});
onBeforeUnmount(()=>{disposed=true;observer?.disconnect();render?.cancel();});
</script>
<template><button ref="element" class="pdf-thumbnail" :class="{active}" :aria-label="`第 ${page} 页`" :aria-current="active?'page':undefined" @click="$emit('select')"><canvas ref="canvas" aria-hidden="true"/><span>{{page}}</span></button></template>
<style scoped>
.pdf-thumbnail{display:flex;flex-direction:column;align-items:center;gap:5px;width:118px;margin:0 0 12px;padding:6px;border:1px solid transparent;border-radius:8px;color:var(--wb-secondary);font-size:11px;font-variant-numeric:tabular-nums;transition:background-color 120ms ease,border-color 120ms ease}.pdf-thumbnail canvas{display:block;width:104px;max-height:150px;object-fit:contain;background:#fff;border-radius:3px;box-shadow:0 1px 3px rgba(0,0,0,.08)}.pdf-thumbnail.active{border-color:var(--wb-primary);background:var(--wb-selected);color:var(--wb-text);font-weight:600}.pdf-thumbnail:hover{background:var(--wb-hover)}.pdf-thumbnail:focus-visible{outline:2px solid var(--z-focus-line);outline-offset:1px}
</style>
