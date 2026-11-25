<script setup lang="ts">
import { ref } from 'vue';
import { entry, type McpEntry } from '@/lib/mcp-form';
const props = withDefaults(defineProps<{ modelValue: McpEntry[]; label: string; pairs?: boolean; secret?: boolean; placeholder?: string; limit?: number }>(), { limit: 40 });
const emit = defineEmits<{ 'update:modelValue': [value: McpEntry[]] }>();
const revealed = ref(new Set<string>());
function update(id: string, key: 'key' | 'value', value: string | number) { emit('update:modelValue', props.modelValue.map(row => row.id === id ? { ...row, [key]: String(value) } : row)); }
function remove(id: string) { const rows = props.modelValue.filter(row => row.id !== id); emit('update:modelValue', rows.length ? rows : [entry()]); revealed.value.delete(id); }
function toggle(id: string) { if (revealed.value.has(id)) revealed.value.delete(id); else revealed.value.add(id); }
</script>
<template>
  <div class="mcp-entry-list" :aria-label="label">
    <div v-for="(row,index) in modelValue" :key="row.id" class="mcp-entry-row" :class="{pairs}">
      <Input v-if="pairs" :model-value="row.key" :aria-label="`${label} ${index+1} 名称`" placeholder="名称" autocomplete="off" spellcheck="false" @update:model-value="update(row.id,'key',$event)" />
      <div class="mcp-entry-value">
        <Input :model-value="row.value" :type="secret&&!revealed.has(row.id)?'password':'text'" :aria-label="`${label} ${index+1}${pairs?' 值':''}`" :placeholder="placeholder || (pairs?'值':'输入参数')" :autocomplete="secret?'new-password':'off'" spellcheck="false" @update:model-value="update(row.id,'value',$event)" />
        <button v-if="secret" type="button" class="mcp-entry-reveal" :aria-label="`${revealed.has(row.id)?'隐藏':'显示'}${label} ${index+1}`" @click="toggle(row.id)"><Icon :name="revealed.has(row.id)?'EyeOff':'Eye'" :size="14" /></button>
      </div>
      <button type="button" class="mcp-entry-remove" :aria-label="`移除${label} ${index+1}`" :disabled="modelValue.length===1&&!row.key&&!row.value" @click="remove(row.id)"><Icon name="Trash2" :size="14" /></button>
    </div>
    <button v-if="modelValue.length<limit" type="button" class="mcp-entry-add" @click="emit('update:modelValue',[...modelValue,entry()])"><Icon name="Plus" :size="13" />添加{{label}}</button>
  </div>
</template>
<style scoped>
.mcp-entry-list { display:grid; gap:7px; min-width:0; }
.mcp-entry-row { display:grid; grid-template-columns:minmax(0,1fr) 28px; align-items:center; gap:8px; }
.mcp-entry-row.pairs { grid-template-columns:minmax(0,1fr) minmax(0,1fr) 28px; }
.mcp-entry-value { position:relative; min-width:0; }
.mcp-entry-value:has(.mcp-entry-reveal) input { padding-right:32px; }
.mcp-entry-reveal { position:absolute; right:4px; top:50%; transform:translateY(-50%); }
.mcp-reveal,.mcp-entry-reveal,.mcp-entry-remove { display:grid; place-items:center; height:28px; width:28px; border-radius:6px; color:var(--wb-tertiary); transition:background-color 120ms ease,color 120ms ease; }
.mcp-entry-reveal:hover { color:var(--wb-text); background:var(--wb-hover); }
.mcp-entry-remove:hover:not(:disabled) { color:var(--z-danger); background:var(--z-danger-soft); }
.mcp-entry-remove:disabled { opacity:.3; }
.mcp-entry-add { display:flex; align-items:center; justify-content:center; gap:5px; width:100%; min-height:30px; border:1px solid var(--wb-line); border-radius:7px; background:var(--wb-surface); color:var(--wb-secondary); font-size:11.5px; font-weight:500; transition:background-color 120ms ease,color 120ms ease,border-color 120ms ease; }
.mcp-entry-add:hover { background:var(--wb-hover); border-color:var(--z-border-strong); color:var(--wb-text); }
button:focus-visible { outline:2px solid var(--z-focus-line); outline-offset:2px; }
</style>
