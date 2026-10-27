<script setup lang="ts">
import AppSelect from "./AppSelect.vue";
defineProps<{
  modelValue: string;
  options: { value: string; label: string }[];
  label: string;
  disabled?: boolean;
}>();
const emit = defineEmits<{ "update:modelValue": [value: string] }>();
</script>

<template>
  <AppSelect
    :model-value="modelValue"
    :options="options"
    :disabled="disabled"
    :aria-label="label"
    class="settings-select"
    @update:model-value="(value) => emit('update:modelValue', value)"
  />
</template>
