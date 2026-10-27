<script setup lang="ts">
withDefaults(defineProps<{ modelValue?: string; placeholder?: string }>(), {
  placeholder: "搜索",
  modelValue: "",
});
defineEmits<{ "update:modelValue": [value: string] }>();
</script>
<template>
  <div class="search-box">
    <Icon name="Search" :size="15" /><Input
      :model-value="modelValue"
      :placeholder="placeholder"
      :aria-label="placeholder || '搜索任务、空间和产物'"
      @update:model-value="$emit('update:modelValue', String($event))"
    /><button
      v-if="modelValue"
      aria-label="清空搜索"
      @click="$emit('update:modelValue', '')"
    >
      <Icon name="X" :size="12" />
    </button>
  </div>
</template>
