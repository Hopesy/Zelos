<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import { DEFAULT_THINKING_LEVEL, THINKING_OPTIONS } from '@/lib/model-options';
const props = defineProps<{ modelValue: string; disabled?: boolean; saving?: boolean }>();
const emit = defineEmits<{ 'update:modelValue': [value: string] }>();
const id = useId();
const selectedIndex = () => {
  const index = THINKING_OPTIONS.findIndex(option => option.value === props.modelValue);
  return index < 0 ? THINKING_OPTIONS.findIndex(option => option.value === DEFAULT_THINKING_LEVEL) : index;
};
const position = ref(selectedIndex());
watch(() => [props.modelValue, props.disabled], () => { if (!props.disabled) position.value=selectedIndex(); });
const selected = computed(() => THINKING_OPTIONS[position.value]!);
const progress = computed(() => `${position.value / (THINKING_OPTIONS.length - 1) * 100}%`);
function preview(event: Event) { position.value=Number((event.target as HTMLInputElement).value); }
function commit() { emit('update:modelValue', selected.value.value); }
</script>
<template>
  <div class="thinking-slider" :class="{disabled}">
    <div class="thinking-heading"><label :for="id">思考程度</label><span v-if="saving" role="status" class="thinking-saving">保存中…</span><output :for="id">{{ selected.label }}</output></div>
    <input :id="id" type="range" min="0" :max="THINKING_OPTIONS.length - 1" step="1" :value="position" :aria-valuetext="selected.label" :disabled="disabled" :style="{'--thinking-progress':progress}" @input="preview" @change="commit" />
    <div class="thinking-ticks" aria-hidden="true"><span v-for="(option,index) in THINKING_OPTIONS" :key="option.value" :class="{selected:index === position}">{{ option.label }}</span></div>
  </div>
</template>
<style scoped>
.thinking-slider { width:100%; min-width:0; }
.thinking-heading { display:flex; align-items:center; gap:8px; font-size:12px; line-height:20px; }
.thinking-heading label { font-weight:500; }.thinking-heading output { margin-left:auto; color:var(--wb-text); font-weight:600; font-variant-numeric:tabular-nums; }.thinking-saving { color:var(--wb-tertiary); font-size:10px; }
input { display:block; appearance:none; width:calc(100% - 12px); height:4px; margin:14px 6px 12px; border:0; border-radius:99px; background:linear-gradient(to right,var(--wb-text) 0 var(--thinking-progress),var(--wb-line) var(--thinking-progress) 100%); cursor:pointer; }
input::-webkit-slider-thumb { appearance:none; width:13px; height:13px; border:2px solid var(--wb-text); border-radius:50%; background:var(--wb-surface); box-shadow:0 1px 3px #0002; }
input::-moz-range-thumb { width:9px; height:9px; border:2px solid var(--wb-text); border-radius:50%; background:var(--wb-surface); }
input:focus-visible { outline:2px solid var(--wb-text); outline-offset:7px; }input:disabled { cursor:wait; }.disabled { opacity:.6; }
.thinking-ticks { display:flex; justify-content:space-between; gap:2px; color:var(--wb-tertiary); font-size:9px; line-height:16px; }.thinking-ticks .selected { color:var(--wb-text); font-weight:600; }
</style>
