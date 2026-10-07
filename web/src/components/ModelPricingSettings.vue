<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import SettingsSelect from './SettingsSelect.vue';
type Rates = { input:number; output:number; cacheRead:number; cacheWrite:number };
const props = defineProps<{ models:string[]; prices:Record<string,Rates|null>; warming:string }>();
const emit = defineEmits<{ 'update:prices':[value:Record<string,Rates|null>]; 'update:warming':[value:string] }>();
const selected = ref('');
watch(() => props.models, models => { if (!models.includes(selected.value)) selected.value = models[0] || ''; }, { immediate:true, deep:true });
const mode = computed(() => !Object.hasOwn(props.prices, selected.value) ? 'auto' : props.prices[selected.value] === null ? 'unknown' : 'custom');
const fields = [{ key:'input', label:'输入' }, { key:'output', label:'输出' }, { key:'cacheRead', label:'缓存读取' }, { key:'cacheWrite', label:'缓存写入' }] as const;
function changeMode(value:string) {
  const next = { ...props.prices };
  if (value === 'auto') delete next[selected.value];
  else next[selected.value] = value === 'unknown' ? null : { input:0, output:0, cacheRead:0, cacheWrite:0 };
  emit('update:prices',next);
}
function changeRate(key:keyof Rates,value:string|number) {
  const rates = props.prices[selected.value]; if (!rates) return;
  emit('update:prices',{ ...props.prices, [selected.value]:{ ...rates, [key]:Number(value) } });
}
</script>
<template>
  <details class="model-section model-disclosure model-pricing">
    <summary><span class="pricing-icon"><Icon name="Database" :size="16" /></span><span class="pricing-heading"><strong>费用与缓存</strong><small>参考价格 · 可选缓存预热</small></span><Icon name="ChevronDown" :size="15" class="pricing-arrow" /></summary>
    <div class="pricing-body">
      <div v-if="models.length" class="pricing-selects">
        <SettingsSelect v-model="selected" :options="models.map(value=>({ value,label:value }))" label="费用对应模型" />
        <SettingsSelect :model-value="mode" @update:model-value="changeMode" :options="[{value:'auto',label:'使用模型目录价格'},{value:'custom',label:'自定义单价'},{value:'unknown',label:'价格未知'}]" label="价格来源" />
      </div>
      <div v-if="mode === 'custom' && prices[selected]" class="pricing-rates">
        <label v-for="field in fields" :key="field.key"><span>{{ field.label }}</span><Input type="number" :aria-label="field.label + '单价（美元每百万 Token）'" :model-value="prices[selected]![field.key]" @update:model-value="value=>changeRate(field.key,value)" min="0" max="100000" step="any" required /></label>
      </div>
      <p>单价单位为美元 / 百万 Token。费用按调用时单价计算；网关、折扣或套餐请填写自己的单价，实际扣费以服务商账单为准。</p>
      <div class="pricing-warming"><span>缓存预热</span><SettingsSelect :model-value="warming" @update:model-value="value=>emit('update:warming',value)" :options="[{value:'off',label:'关闭'},{value:'streaming',label:'仅回答期间'},{value:'idle',label:'回答与空闲期间'}]" label="缓存预热" /></div>
      <p>仅在模型支持缓存且预期节省费用时触发，会产生额外模型请求并计入用量。默认关闭。</p>
    </div>
  </details>
</template>
<style scoped>
.model-pricing { padding:0; }
summary { display:flex; align-items:center; gap:10px; padding:14px 18px; cursor:pointer; list-style:none; } summary::-webkit-details-marker { display:none; }
.pricing-icon { width:30px; height:30px; display:grid; place-items:center; background:var(--wb-panel); border-radius:8px; color:var(--wb-secondary); }
.pricing-heading { flex:1; display:grid; gap:3px; }.pricing-heading strong { font-size:13px; font-weight:600; }.pricing-heading small,p { font-size:11px; color:var(--wb-tertiary); line-height:1.65; }.pricing-arrow { color:var(--wb-tertiary); transition:transform .15s; } details[open] .pricing-arrow { transform:rotate(180deg); }
.pricing-body { padding:0 18px 18px; display:grid; gap:12px; }
.pricing-selects { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr); gap:10px; }
.pricing-rates { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:10px; }
.pricing-rates label { min-width:0; display:grid; gap:5px; font-size:11px; color:var(--wb-secondary); }
.pricing-warming { display:grid; grid-template-columns:auto minmax(0,180px); align-items:center; justify-content:space-between; gap:8px 12px; font-size:12px; }.pricing-warming > span { white-space:nowrap; }
@media(max-width:520px) { summary { padding:12px; }.pricing-body { padding:0 12px 12px; }.pricing-rates { grid-template-columns:repeat(2,minmax(0,1fr)); }.pricing-selects,.pricing-warming { grid-template-columns:minmax(0,1fr); } }
</style>
