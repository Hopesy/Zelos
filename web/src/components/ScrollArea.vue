<script setup lang="ts">
import { ref } from 'vue';
import { ScrollAreaRoot, ScrollAreaViewport, ScrollAreaScrollbar, ScrollAreaThumb } from 'reka-ui';
defineProps<{ label?: string }>();
const viewport = ref<InstanceType<typeof ScrollAreaViewport>>();
defineExpose({ scrollTo: (options: ScrollToOptions) => viewport.value?.viewportElement?.scrollTo(options) });
</script>

<template>
  <ScrollAreaRoot class="app-scroll-area" type="hover" :scroll-hide-delay="500">
    <ScrollAreaViewport ref="viewport" class="app-scroll-viewport" :aria-label="label" :role="label ? 'region' : undefined"><slot /></ScrollAreaViewport>
    <ScrollAreaScrollbar orientation="vertical" class="app-scrollbar"><ScrollAreaThumb class="app-scroll-thumb" /></ScrollAreaScrollbar>
  </ScrollAreaRoot>
</template>

<style scoped>
.app-scroll-area { position:relative; min-width:0; min-height:0; overflow:hidden; }
:deep(.app-scroll-viewport) { width:100%; height:100%; border-radius:inherit; overscroll-behavior-y:contain; }
:deep(.app-scroll-viewport:focus-visible) { outline:2px solid var(--wb-secondary); outline-offset:-2px; }
:deep(.app-scrollbar) { display:flex; width:10px; padding:3px; touch-action:none; user-select:none; z-index:2; }
:deep(.app-scroll-thumb) { flex:1; min-height:28px; border-radius:10px; background:color-mix(in srgb,var(--wb-text) 25%,transparent); }
:deep(.app-scrollbar:hover .app-scroll-thumb) { background:color-mix(in srgb,var(--wb-text) 42%,transparent); }
</style>
