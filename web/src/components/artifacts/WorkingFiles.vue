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
.working-files { display:flex; align-items:center; flex-wrap:wrap; gap:6px 14px; margin:8px 0 12px; color:var(--wb-secondary); font-size:11px; }
.working-files button { display:inline-flex; align-items:center; gap:5px; min-height:26px; }
.working-files button:hover { color:var(--wb-text); text-decoration:underline; }
</style>
