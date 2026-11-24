<script setup lang="ts">
import { computed } from 'vue';
const props = withDefaults(defineProps<{ percent: number | null; size?: number; busy?: boolean }>(), { size: 18 });
const progress = computed(() => Math.min(100, Math.max(0, props.percent ?? 0)));
</script>
<template>
  <svg :width="size" :height="size" viewBox="0 0 40 40" aria-hidden="true" class="usage-ring" :class="{ busy, warning: progress >= 80, full: progress >= 95 }">
    <circle class="ring-track" cx="20" cy="20" r="16" />
    <circle v-if="percent !== null || busy" class="ring-value" cx="20" cy="20" r="16" pathLength="100" :stroke-dasharray="`${busy ? 24 : progress} 100`" transform="rotate(-90 20 20)" />
  </svg>
</template>
<style scoped>
.usage-ring { display: block; flex: none; color: var(--wb-secondary); }
circle { fill: none; stroke-width: 3.5; }
.ring-track { stroke: var(--z-border-strong); }
.ring-value { stroke: currentColor; stroke-linecap: round; transition: stroke-dasharray 260ms ease, stroke 260ms ease; }
.warning { color: var(--z-caution); }.full { color: var(--z-danger); }
.busy { animation: ring-spin 1.6s linear infinite; }
@keyframes ring-spin { to { transform: rotate(360deg); } }
@media(prefers-reduced-motion:reduce) { .busy { animation: none; }.ring-value { transition: none; } }
</style>
