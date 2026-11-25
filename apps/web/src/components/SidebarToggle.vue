<script setup lang="ts">
defineProps<{ expanded: boolean }>();
defineEmits<{ toggle: [] }>();
</script>

<template>
  <button
    type="button"
    class="icon-button sidebar-toggle"
    :aria-label="expanded ? '收起侧边栏' : '展开侧边栏'"
    :title="expanded ? '收起侧边栏' : undefined"
    :data-tooltip="expanded ? undefined : '展开侧边栏'"
    :aria-expanded="expanded"
    aria-controls="workspace-sidebar"
    @click="$emit('toggle')"
  >
    <Icon :name="expanded ? 'PanelLeftClose' : 'PanelLeft'" :size="18" />
  </button>
</template>
