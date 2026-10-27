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
.pdf-thumbnail{display:flex;flex-direction:column;align-items:center;gap:5px;width:116px;margin:0 0 12px;padding:5px;border:1px solid transparent;border-radius:6px;color:var(--wb-secondary);font-size:11px}.pdf-thumbnail canvas{display:block;width:104px;max-height:150px;object-fit:contain;background:#fff}.pdf-thumbnail.active{border-color:var(--wb-brand);background:var(--z-accent-soft)}.pdf-thumbnail:hover{background:var(--wb-hover)}.pdf-thumbnail:focus-visible{outline:2px solid var(--wb-brand);outline-offset:1px}
</style>
