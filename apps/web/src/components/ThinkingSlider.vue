<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import { THINKING_OPTIONS } from '@/lib/model-options';
const props = defineProps<{ modelValue: string; levels?: string[]; disabled?: boolean; saving?: boolean }>();
const emit = defineEmits<{ 'update:modelValue': [value: string] }>();
const id = useId();
const choices=computed(()=>props.levels===undefined?THINKING_OPTIONS:THINKING_OPTIONS.filter(option=>props.levels!.includes(option.value)));
const selectedIndex = () => choices.value.findIndex(option => option.value === props.modelValue);
const position = ref(selectedIndex());
watch(() => [props.modelValue, props.disabled,props.levels], () => { if (!props.disabled) position.value=selectedIndex(); });
const selected = computed(() => choices.value[position.value]);
const progress = computed(() => `${Math.max(0,position.value) / Math.max(1,choices.value.length - 1) * 100}%`);
function preview(event: Event) { position.value=Number((event.target as HTMLInputElement).value); }
function commit() { if(selected.value)emit('update:modelValue', selected.value.value); }
function choose(index:number){position.value=index;commit();}
</script>
<template>
  <div class="thinking-slider" :class="{disabled}">
    <div class="thinking-heading"><label :for="id">思考程度</label><span v-if="saving" role="status" class="thinking-saving">保存中…</span><output :for="id">{{ selected?.label || (choices.length ? modelValue : '由模型管理') }}</output></div>
    <p v-if="choices.length && !selected" class="thinking-notice" role="status">当前配置为 {{modelValue}}，请选择模型支持的档位。</p>
    <input v-if="choices.length" :id="id" type="range" min="0" :max="choices.length - 1" step="1" :value="Math.max(0,position)" :aria-valuetext="selected?.label || modelValue" :disabled="disabled || choices.length < 2" :style="{'--thinking-progress':progress}" @input="preview" @change="commit" />
    <div class="thinking-ticks"><button v-for="(option,index) in choices" :key="option.value" type="button" :disabled="disabled" :class="{selected:index === position}" :aria-label="`思考强度 ${option.label}`" :aria-pressed="index === position" @click="choose(index)">{{ option.label }}</button></div>
  </div>
</template>
<style scoped>
.thinking-slider { width:100%; min-width:0; }
.thinking-notice { margin:4px 0; color:var(--wb-secondary); font-size:11px; }
.thinking-heading { display:flex; align-items:center; gap:8px; font-size:12px; line-height:20px; }
.thinking-heading label { font-weight:500; }.thinking-heading output { margin-left:auto; color:var(--wb-text); font-weight:600; font-variant-numeric:tabular-nums; }.thinking-saving { color:var(--wb-tertiary); font-size:10px; }
input { display:block; appearance:none; width:calc(100% - 12px); height:4px; margin:14px 6px 12px; border:0; border-radius:99px; background:linear-gradient(to right,var(--wb-text) 0 var(--thinking-progress),var(--wb-line) var(--thinking-progress) 100%); cursor:pointer; }
input::-webkit-slider-thumb { appearance:none; width:13px; height:13px; border:2px solid var(--wb-text); border-radius:50%; background:var(--wb-surface); box-shadow:0 1px 3px #0002; }
input::-moz-range-thumb { width:9px; height:9px; border:2px solid var(--wb-text); border-radius:50%; background:var(--wb-surface); }
input:focus-visible { outline:2px solid var(--wb-text); outline-offset:7px; }input:disabled { cursor:wait; }.disabled { opacity:.6; }
.thinking-ticks { display:flex; justify-content:space-between; gap:2px; color:var(--wb-tertiary); font-size:11px; line-height:18px; font-variant-numeric:tabular-nums; }.thinking-ticks button { padding:1px 3px; border-radius:4px; transition:color .12s ease,background-color .12s ease; }.thinking-ticks button:hover:not(:disabled) { color:var(--wb-secondary); }.thinking-ticks .selected { color:var(--wb-text); font-weight:600; }
</style>
