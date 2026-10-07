<script setup lang="ts">
import {computed} from 'vue';
import {extensionWidgets} from '@/lib/extension-events';
import MarkdownText from './MarkdownText.vue';
const props=defineProps<{events:{type:string;data:any}[];runId?:string;placement:'aboveEditor'|'belowEditor'}>();
const widgets=computed(()=>extensionWidgets(props.events,props.runId).filter(widget=>widget.placement===props.placement));
</script>
<template><div v-if="widgets.length" class="extension-widgets" aria-label="插件组件"><section v-for="widget in widgets" :key="widget.key"><MarkdownText :text="widget.content.join('\n')" /></section></div></template>
<style scoped>.extension-widgets{display:grid;gap:6px;margin:8px 0;font-size:12px;max-height:220px;overflow:auto}.extension-widgets section{padding:8px 10px;background:var(--wb-panel);border:1px solid var(--wb-line);border-radius:8px}</style>
