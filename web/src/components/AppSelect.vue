<script setup lang="ts" generic="T extends string | number">
import { computed, ref } from "vue";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
defineOptions({ inheritAttrs: false });
const props = withDefaults(
  defineProps<{
    modelValue?: T;
    options: readonly { value: T; label: string; disabled?: boolean }[];
    disabled?: boolean;
    required?: boolean;
    name?: string;
    placeholder?: string;
  }>(),
  { placeholder: "请选择" },
);
const emit = defineEmits<{ "update:modelValue": [value: T] }>();
const trigger = ref<InstanceType<typeof SelectTrigger> | null>(null);
const invalid = ref(false);
const key = (value: string | number) => `${typeof value}:${value}`;
const value = computed(() =>
  props.modelValue == null ? "" : key(props.modelValue),
);
const selectedOption = computed(
  () =>
    props.options.find((option) => option.value === props.modelValue),
);
function update(value: unknown) {
  const option = props.options.find((option) => key(option.value) === value);
  if (!option || option.disabled) return;
  invalid.value = false;
  emit("update:modelValue", option.value);
}
function focusInvalid() {
  invalid.value = true;
  (trigger.value?.$el as HTMLElement | undefined)?.focus();
}
</script>
<template>
  <Select
    :model-value="value"
    :disabled="disabled"
    @update:model-value="update"
  >
    <SelectTrigger
      ref="trigger"
      v-bind="$attrs"
      :aria-required="required || undefined"
      :aria-invalid="invalid || undefined"
    >
      <SelectValue :placeholder="placeholder"><slot name="value" :option="selectedOption">{{ selectedOption?.label || placeholder }}</slot></SelectValue>
    </SelectTrigger>
    <SelectContent>
      <SelectItem
        v-for="option in options"
        :key="key(option.value)"
        :value="key(option.value)"
        :disabled="option.disabled"
        :text-value="option.label"
        ><slot name="option" :option="option">{{ option.label }}</slot></SelectItem
      >
      <p v-if="!options.length" class="select-empty">暂无可选项</p>
    </SelectContent>
  </Select>
  <!-- Keep native form validation/serialization, including the empty option. -->
  <select
    v-if="required || name"
    class="select-form-proxy"
    tabindex="-1"
    aria-hidden="true"
    :name="name"
    :required="required"
    :disabled="disabled"
    :value="modelValue ?? ''"
    @invalid.prevent="focusInvalid"
  >
    <option value="" />
    <option
      v-for="option in options.filter((option) => option.value !== '')"
      :key="key(option.value)"
      :value="option.value"
      :disabled="option.disabled"
    >
      {{ option.label }}
    </option>
  </select>
</template>
