<script setup lang="ts">
withDefaults(defineProps<{ size?: number; tile?: boolean }>(), {
  size: 22,
  tile: false,
});
</script>
<template>
  <svg
    :width="size"
    :height="size"
    viewBox="0 0 32 32"
    fill="none"
    aria-hidden="true"
    :class="['brand-mark', { 'brand-mark-tile': tile }]"
  >
    <rect v-if="tile" width="32" height="32" rx="9" fill="currentColor" />
    <g :fill="tile ? 'var(--wb-on-primary)' : 'currentColor'">
      <rect x="6" y="5" width="20" height="4" rx="2" />
      <rect x="17" y="11" width="9" height="4" rx="2" />
      <rect x="10" y="17" width="9" height="4" rx="2" />
      <rect x="6" y="23" width="20" height="4" rx="2" />
    </g>
  </svg>
</template>
<style scoped>
.brand-mark {
  display: block;
  flex-shrink: 0;
  color: var(--wb-primary);
}
.brand-mark-tile {
  padding: 0;
}
</style>
