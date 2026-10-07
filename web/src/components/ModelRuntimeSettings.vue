<script setup lang="ts">
import {computed,ref,watch} from 'vue';
import SettingsSelect from './SettingsSelect.vue';
import {THINKING_OPTIONS} from '@/lib/model-options';
const props=defineProps<{modelValue:Record<string,any>;models:string[]}>();
const emit=defineEmits<{'update:modelValue':[value:Record<string,any>]}>();
const selected=ref(''),json=ref(''),error=ref('');
watch(()=>props.models,value=>{if(!value.includes(selected.value))selected.value=value[0]||'';},{immediate:true});
watch(()=>props.modelValue,value=>{if(!error.value)json.value=JSON.stringify(value||{},null,2);},{immediate:true,deep:true});
function set(path:string,value:any){const next=JSON.parse(JSON.stringify(props.modelValue||{})),keys=path.split('.');let target=next;for(const key of keys.slice(0,-1))target=target[key]||=( {} );if(value===''||value===undefined)delete target[keys.at(-1)!];else target[keys.at(-1)!]=value;emit('update:modelValue',next);}
const transport=computed({get:()=>props.modelValue?.transport||'auto',set:value=>set('transport',value==='auto'?undefined:value)});
const codemode=computed({get:()=>props.modelValue?.codemode?.mode||'on',set:value=>set('codemode.mode',value)});
const depth=computed({get:()=>props.modelValue?.modelThinkingLevels?.[selected.value]||'default',set:value=>{const next={...props.modelValue,modelThinkingLevels:{...props.modelValue?.modelThinkingLevels}};if(value==='default')delete next.modelThinkingLevels[selected.value];else next.modelThinkingLevels[selected.value]=value;emit('update:modelValue',next);}});
function editJson(event:Event){const field=event.target as HTMLTextAreaElement;json.value=field.value;try{const value=JSON.parse(field.value);if(!value||typeof value!=='object'||Array.isArray(value))throw Error();error.value='';field.setCustomValidity('');emit('update:modelValue',value);}catch{error.value='请输入有效的 JSON 对象';field.setCustomValidity(error.value);}}
</script>
<template>
 <details class="runtime-settings model-section">
  <summary><Icon name="SlidersHorizontal" :size="16"/><span>高级运行策略<small>{{Object.keys(modelValue||{}).length?'已自定义':'使用默认值'}}</small></span><Icon name="ChevronDown" :size="14"/></summary>
  <div class="runtime-body">
   <div class="runtime-grid">
    <label>连接方式<SettingsSelect v-model="transport" label="模型连接方式" :options="['auto','sse','websocket','websocket-cached'].map(value=>({value,label:({auto:'自动',sse:'SSE',websocket:'WebSocket','websocket-cached':'WebSocket · 缓存连接'} as Record<string,string>)[value]!}))"/></label>
    <label>脚本工具模式<SettingsSelect v-model="codemode" label="脚本工具模式" :options="[{value:'on',label:'工具与脚本并用'},{value:'only',label:'通过脚本调用工具'}]"/></label>
    <label>网络空闲超时（毫秒）<Input type="number" min="0" :model-value="modelValue.httpIdleTimeoutMs??''" placeholder="SDK 默认" @update:model-value="value=>set('httpIdleTimeoutMs',value===''?undefined:Number(value))"/></label>
    <label>WebSocket 连接超时（毫秒）<Input type="number" min="0" :model-value="modelValue.websocketConnectTimeoutMs??''" placeholder="SDK 默认" @update:model-value="value=>set('websocketConnectTimeoutMs',value===''?undefined:Number(value))"/></label>
    <label>压缩预留 Token<Input type="number" min="0" :model-value="modelValue.compaction?.reserveTokens??''" placeholder="自动" @update:model-value="value=>set('compaction.reserveTokens',value===''?undefined:Number(value))"/></label>
    <label>保留近期 Token<Input type="number" min="0" :model-value="modelValue.compaction?.keepRecentTokens??''" placeholder="自动" @update:model-value="value=>set('compaction.keepRecentTokens',value===''?undefined:Number(value))"/></label>
   </div>
   <div v-if="models.length" class="runtime-grid"><label>模型偏好<SettingsSelect v-model="selected" label="模型偏好" :options="models.map(value=>({value,label:value}))"/></label><label>默认思考程度<SettingsSelect v-model="depth" label="该模型的思考程度" :options="[{value:'default',label:'沿用会话默认'},...THINKING_OPTIONS]"/></label></div>
   <label class="runtime-check"><input type="checkbox" :checked="modelValue.images?.autoResize!==false" @change="set('images.autoResize',($event.target as HTMLInputElement).checked)"/>自动缩放视觉图片</label>
   <p>网络超时用于处理失去响应的连接，不限制任务的总执行时间。留空沿用默认策略。</p>
   <details class="runtime-json"><summary>其他运行参数</summary><label>运行参数 JSON<textarea :value="json" rows="8" spellcheck="false" aria-label="高级运行参数 JSON" @input="editJson"/></label><p v-if="error" role="alert">{{error}}</p><p>可配置逐模型压缩、重试、常用模型集合、工具集合、思考预算与插件参数。保存时会校验参数名称和类型。</p></details>
  </div>
 </details>
</template>
<style scoped>
.runtime-settings{padding:0}summary{display:flex;gap:10px;align-items:center;padding:14px 18px;cursor:pointer;list-style:none}summary::-webkit-details-marker{display:none}summary>span{flex:1;font-size:12px;font-weight:550}small{margin-left:10px;color:var(--wb-tertiary);font-size:11px;font-weight:400}.runtime-body{padding:0 18px 16px;display:grid;gap:12px}.runtime-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}label{display:grid;gap:6px;min-width:0;font-size:11px;color:var(--wb-secondary)}p{margin:0;font-size:11px;line-height:1.7;color:var(--wb-tertiary)}.runtime-check{display:flex;align-items:center;gap:8px}.runtime-check input{width:14px;height:14px;min-height:0;accent-color:var(--wb-text)}.runtime-json{border-top:1px solid var(--wb-line)}.runtime-json summary{padding:10px 0;font-size:11px}.runtime-json textarea{width:100%;resize:vertical;border:1px solid var(--wb-line);border-radius:8px;background:var(--wb-surface);padding:10px;font:12px/1.6 monospace;color:var(--wb-text)}@media(max-width:480px){.runtime-grid{grid-template-columns:1fr}}
</style>
