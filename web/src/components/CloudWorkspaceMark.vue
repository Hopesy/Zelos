<script setup lang="ts">
withDefaults(defineProps<{ size?: number; strokeWidth?: number }>(), {
  size: 16,
  strokeWidth: 1.65,
});
</script>
<template>
  <svg :width="size" :height="size" viewBox="0 0 24 24" fill="none" stroke="currentColor" :stroke-width="strokeWidth" stroke-linecap="round" stroke-linejoin="round">
    <rect x="8.5" y="8.5" width="7" height="7" rx="1.8" transform="rotate(45 12 12)" />
    <path d="M8 3.5a9.4 9.4 0 0 1 12.5 12.5M16 20.5A9.4 9.4 0 0 1 3.5 8" />
    <circle cx="5.25" cy="5.25" r="1.5" fill="currentColor" stroke="none" />
    <circle cx="18.75" cy="18.75" r="1.5" fill="currentColor" stroke="none" />
  </svg>
</template>
