<script setup lang="ts">
defineProps<{ title: string; description?: string; vertical?: boolean }>();
</script>
<template>
  <div :class="['setting-row', { vertical }]">
    <div class="setting-row-copy">
      <b>{{ title }}</b>
      <p v-if="description">{{ description }}</p>
      <slot name="extra" />
    </div>
    <div class="setting-row-control"><slot /></div>
  </div>
</template>
