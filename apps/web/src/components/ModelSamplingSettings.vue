<script setup lang="ts">
import {computed} from 'vue';type Params=Record<string,number>;
const props=defineProps<{base:Params;levels:Record<string,Params>;protocol:string}>(),emit=defineEmits<{'update:base':[value:Params];'update:levels':[value:Record<string,Params>]}>();
const fields=computed(()=>[{key:'temperature',label:'温度',max:2,step:0.1},{key:props.protocol==='google-generative-ai'?'topP':'top_p',label:'Top P',max:1,step:0.05},{key:props.protocol==='google-generative-ai'?'topK':'top_k',label:'Top K',max:100000,step:1}]);
const hasOverrides=computed(()=>Object.keys(props.base).length>0||Object.keys(props.levels).length>0);
function change(key:string,value:string|number){const next={...props.base};if(value==='')delete next[key];else next[key]=Number(value);emit('update:base',next);}
function reset(event:MouseEvent){(event.currentTarget as HTMLElement).closest('summary')?.focus();emit('update:base',{});emit('update:levels',{});}
</script>
<template>
  <details class="model-section model-disclosure sampling-settings">
    <summary>
      <span class="model-section-icon"><Icon name="SlidersHorizontal" :size="16"/></span>
      <span class="disclosure-copy"><strong>采样参数</strong><small>{{hasOverrides?'已自定义':'使用模型默认'}}</small></span>
      <button v-if="hasOverrides" type="button" class="disclosure-reset" aria-label="恢复默认采样参数" title="恢复默认采样参数" @click.stop.prevent="reset"><Icon name="RotateCcw" :size="14"/></button>
      <Icon name="ChevronDown" :size="15" class="disclosure-arrow"/>
    </summary>
    <div class="sampling-body">
      <p>通常无需修改。仅服务明确支持时填写，留空使用模型默认值。</p>
      <div class="sampling-fields"><label v-for="field in fields" :key="field.key">{{field.label}}<Input type="number" :aria-label="field.label" :min="0" :max="field.max" :step="field.step" :model-value="base[field.key]??''" placeholder="模型默认" @update:model-value="value=>change(field.key,value)"/></label></div>
      <p v-if="Object.keys(levels).length">保留了旧配置中的档位参数。<button type="button" @click="emit('update:levels',{})">改用统一参数</button></p>
    </div>
  </details>
</template>
<style scoped>
.sampling-body{padding:0 14px 14px;display:grid;gap:12px}
.sampling-fields{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
label{min-width:0;display:grid;gap:6px;font-size:11px;color:var(--wb-secondary)}
p{margin:0;font-size:11px;line-height:1.7;color:var(--wb-tertiary)}
.sampling-body button{font-size:11px;text-decoration:underline;text-underline-offset:3px;color:var(--wb-secondary);transition:color 120ms ease}.sampling-body button:hover{color:var(--wb-text)}
</style>
