<script setup lang="ts">
defineProps<{ files: number; changes: number; preview?: boolean }>();
defineEmits<{ files: []; changes: []; preview: [] }>();
</script>
<template>
  <div v-if="files || changes || preview" class="working-files" aria-label="本轮工作文件">
    <button v-if="changes" @click="$emit('changes')"><Icon name="GitBranch" :size="13" />{{ changes }} 个文件有变更</button>
    <button v-if="files" @click="$emit('files')"><Icon name="Files" :size="13" />{{ files }} 个工作文件</button>
    <button v-if="preview" @click="$emit('preview')"><Icon name="PanelsTopLeft" :size="13" />查看预览</button>
  </div>
</template>
<style scoped>
.working-files { display:flex; align-items:center; flex-wrap:wrap; gap:6px 8px; margin:8px 0 12px; color:var(--wb-secondary); font-size:11px; font-variant-numeric:tabular-nums; }
.working-files button { display:inline-flex; align-items:center; gap:5px; min-height:25px; padding:2px 9px; border-radius:6px; border:1px solid var(--wb-line); background:var(--wb-panel); color:var(--wb-secondary); transition:background-color 120ms ease,border-color 120ms ease,color 120ms ease; }
.working-files button:hover { background:var(--wb-hover); border-color:var(--z-border-strong); color:var(--wb-text); }
.working-files button:focus-visible { outline:2px solid var(--z-focus-line); outline-offset:1px; }
</style>
