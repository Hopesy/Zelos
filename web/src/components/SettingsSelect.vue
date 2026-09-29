<script setup lang="ts">
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
defineProps<{ modelValue: string; options: { value: string; label: string }[]; label: string; disabled?: boolean }>();
const emit = defineEmits<{ 'update:modelValue': [value: string] }>();
</script>

<template>
  <Select :model-value="modelValue" :disabled="disabled" @update:model-value="value => emit('update:modelValue', String(value))">
    <SelectTrigger :aria-label="label" class="settings-select"><SelectValue /></SelectTrigger>
    <SelectContent position="popper" align="start" :side-offset="4">
      <SelectItem v-for="option in options" :key="option.value" :value="option.value">{{ option.label }}</SelectItem>
    </SelectContent>
  </Select>
</template>

<style scoped>
.settings-select { width: 100%; min-width: 0; height: 36px; padding: 0 11px; font-size: 12px; border-color: var(--wb-line); background: var(--wb-canvas); box-shadow: none; }
</style>
