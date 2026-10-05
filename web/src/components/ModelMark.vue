<script setup lang="ts">
import { computed } from 'vue';
const props = withDefaults(defineProps<{ model?: string; size?: number }>(), { size: 16 });
// Decoration only: a name match never supplies model capabilities or limits.
const family = computed(() => {
  const id = (props.model || '').toLowerCase().split('/').at(-1) || '';
  if (id.startsWith('claude')) return 'anthropic';
  if (id.startsWith('gemini')) return 'googlegemini';
  if (id.startsWith('deepseek')) return 'deepseek';
  if (id.startsWith('qwen') || id.startsWith('qwq')) return 'qwen';
  return '';
});
</script>
<template>
  <span class="model-mark" :style="{width:`${size}px`,height:`${size}px`}" aria-hidden="true">
    <span v-if="family" class="model-mark-mask" :style="{maskImage:`url(/model-icons/${family}.svg)`,WebkitMaskImage:`url(/model-icons/${family}.svg)`}" />
    <Icon v-else :name="/^(?:.*\/)?(?:gpt-|o[134](?:-|$))/.test(model || '') ? 'Sparkles' : 'Bot'" :size="size" />
  </span>
</template>
<style scoped>
.model-mark { display:inline-flex; align-items:center; justify-content:center; flex-shrink:0; color:currentColor; }
.model-mark-mask { width:100%; height:100%; background:currentColor; mask-size:contain; mask-repeat:no-repeat; mask-position:center; }
</style>
