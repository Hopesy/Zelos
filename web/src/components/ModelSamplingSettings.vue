<script setup lang="ts">
import { computed, ref } from 'vue';
import SettingsSelect from './SettingsSelect.vue';
type Params = Record<string, number>;
const props = defineProps<{ base: Params; levels: Record<string, Params>; protocol: string }>();
const emit = defineEmits<{ 'update:base': [value: Params]; 'update:levels': [value: Record<string, Params>] }>();
const selected = ref('base');
const options = [{ value:'base',label:'所有档位' }, ...['low','medium','high','xhigh','max'].map(value=>({ value,label:value === 'xhigh' ? 'XHigh' : value[0]!.toUpperCase()+value.slice(1) }))];
const params = computed(() => selected.value === 'base' ? props.base : props.levels[selected.value] || {});
const fields = computed(() => [{ key:'temperature',label:'温度',min:0,max:2,step:0.1 },
  { key:props.protocol === 'google-generative-ai' ? 'topP' : 'top_p',label:'Top P',min:0,max:1,step:0.05 },
  { key:props.protocol === 'google-generative-ai' ? 'topK' : 'top_k',label:'Top K',min:0,max:100000,step:1 }]);
function change(key:string, value:string|number) {
  const next = { ...params.value };
  if (value === '') delete next[key]; else next[key] = Number(value);
  if (selected.value === 'base') emit('update:base',next);
  else { const levels = { ...props.levels }; if (Object.keys(next).length) levels[selected.value] = next; else delete levels[selected.value]; emit('update:levels',levels); }
}
function reset() { if(selected.value === 'base') emit('update:base',{}); else { const next={...props.levels};delete next[selected.value];emit('update:levels',next); } }
</script>
<template>
  <details class="model-section sampling-settings">
    <summary><Icon name="SlidersHorizontal" :size="16" /><span>采样参数<small>{{ Object.keys(base).length || Object.keys(levels).length ? '已自定义' : '使用模型默认值' }}</small></span><Icon name="ChevronDown" :size="14" /></summary>
    <div class="sampling-body">
      <div class="sampling-heading"><SettingsSelect v-model="selected" :options="options" label="采样参数的思考档位" /><button type="button" @click="reset">恢复默认</button></div>
      <div class="sampling-fields"><label v-for="field in fields" :key="field.key"><span>{{ field.label }}</span><Input type="number" :aria-label="field.label" :min="field.min" :max="field.max" :step="field.step" :model-value="params[field.key] ?? ''" :placeholder="selected === 'base' ? '模型默认' : String(base[field.key] ?? '继承默认')" @update:model-value="value=>change(field.key,value)" /></label></div>
      <p>留空沿用默认值；指定档位会覆盖通用参数。按模型实际支持的思考档位生效。只填写服务商支持的参数，部分推理模型不接受温度或 Top K。</p>
    </div>
  </details>
</template>
<style scoped>
.sampling-settings{padding:0}summary{display:flex;align-items:center;gap:10px;padding:14px 18px;cursor:pointer;list-style:none}summary::-webkit-details-marker{display:none}summary>span{flex:1;font-size:12px;font-weight:550}small{margin-left:10px;font-size:11px;color:var(--wb-tertiary);font-weight:400}.sampling-body{padding:0 18px 16px;display:grid;gap:12px}.sampling-heading{display:flex;align-items:center;justify-content:space-between;gap:12px}.sampling-heading>button{font-size:11px;color:var(--wb-secondary)}.sampling-fields{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}label{display:grid;gap:6px;font-size:11px;color:var(--wb-secondary)}p{font-size:11px;line-height:1.65;color:var(--wb-tertiary)}
</style>
<style scoped>
.sampling-heading>button{white-space:nowrap;flex-shrink:0}.sampling-heading>:first-child{flex:1;min-width:0}
</style>
