<script setup lang="ts">
withDefaults(
  defineProps<{ icon?: string; title: string; description?: string }>(),
  { icon: "FileText" },
);
</script>
<template>
  <div class="empty-state">
    <div class="empty-art"><Icon :name="icon" :size="54" :stroke="1.2" /></div>
    <p>{{ title }}</p>
    <span v-if="description">{{ description }}</span
    ><slot />
  </div>
</template>
