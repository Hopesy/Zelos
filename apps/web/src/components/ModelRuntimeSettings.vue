<script setup lang="ts">
import {computed,ref,watch} from 'vue';
const props=defineProps<{modelValue:Record<string,any>;models:string[]}>(),emit=defineEmits<{'update:modelValue':[value:Record<string,any>]}>();
const json=ref(''),error=ref(''),editor=ref<HTMLTextAreaElement>();
const hasOverrides=computed(()=>Object.keys(props.modelValue||{}).length>0);
watch(()=>props.modelValue,value=>{if(!error.value)json.value=JSON.stringify(value||{},null,2);},{immediate:true,deep:true});
function edit(event:Event){const field=event.target as HTMLTextAreaElement;json.value=field.value;try{const value=JSON.parse(json.value);if(!value||typeof value!=='object'||Array.isArray(value))throw Error();error.value='';field.setCustomValidity('');emit('update:modelValue',value);}catch{error.value='请输入有效的 JSON 对象';field.setCustomValidity(error.value);}}
function reset(event:MouseEvent){(event.currentTarget as HTMLElement).closest('summary')?.focus();error.value='';json.value='{}';editor.value?.setCustomValidity('');emit('update:modelValue',{});}
</script>
<template>
  <details class="runtime-settings model-section model-disclosure">
    <summary>
      <span class="model-section-icon"><Icon name="Code2" :size="16"/></span>
      <span class="disclosure-copy"><strong>开发者运行参数</strong><small>{{hasOverrides?'已自定义':'使用系统默认'}}</small></span>
      <button v-if="hasOverrides||error" type="button" class="disclosure-reset" aria-label="恢复系统默认运行参数" title="恢复系统默认运行参数" @click.stop.prevent="reset"><Icon name="RotateCcw" :size="14"/></button>
      <Icon name="ChevronDown" :size="15" class="disclosure-arrow"/>
    </summary>
    <div class="runtime-body">
      <p>连接协议、超时、脚本工具和压缩保留量默认自动处理。仅服务兼容或扩展开发需要时修改。</p>
      <label>运行参数 JSON<textarea ref="editor" :value="json" rows="9" spellcheck="false" aria-label="高级运行参数 JSON" @input="edit"/></label>
      <p v-if="error" role="alert" class="form-error">{{error}}</p>
      <p>自动压缩、请求重试次数始终使用“对话”设置。这里的旧同名参数不会覆盖它们。</p>
      <details><summary>可用参数</summary><p>transport、httpIdleTimeoutMs、websocketConnectTimeoutMs、compaction 保留量、codemode、images、thinkingBudgets、defaultTools、flags 等。保存时校验名称和类型。</p></details>
    </div>
  </details>
</template>
<style scoped>
.runtime-body{padding:0 14px 14px;display:grid;gap:12px}
label{min-width:0;display:grid;gap:7px;font-size:11px;color:var(--wb-secondary)}
p{margin:0;font-size:11px;line-height:1.7;color:var(--wb-tertiary)}
textarea{width:100%;resize:vertical;border:1px solid var(--z-border-strong);border-radius:8px;background:var(--wb-surface);padding:10px 12px;font:12px/1.65 var(--font-mono);color:var(--wb-text);outline:none;transition:border-color 120ms ease,box-shadow 120ms ease}textarea:focus-visible{border-color:var(--z-focus-line);box-shadow:0 0 0 3px var(--z-focus-ring)}
.runtime-body summary{padding:0;font-size:11px;color:var(--wb-secondary);cursor:pointer}
.runtime-body details p{margin-top:6px;overflow-wrap:anywhere}
</style>
