<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import SettingsSelect from './SettingsSelect.vue';
import { MCP_CONFIG_MAX_BYTES, parseMcpConfig, type McpConfig } from '@/lib/mcp-config';
const props = defineProps<{ disabled?: boolean; name?: string; error?: string }>();
const emit = defineEmits<{ save: [value: McpConfig]; cancel: [] }>();
const source = ref(''), picked = ref(''), fileInput = ref<HTMLInputElement>(), reading = ref(false), fileError = ref('');
const example = JSON.stringify({ mcpServers: { playwright: { command: 'npx', args: ['@playwright/mcp@latest'], type: 'stdio' } } }, null, 2);
const parsed = computed(() => {
  if (!source.value.trim()) return { items: [] as McpConfig[], error: '' };
  try { return { items: parseMcpConfig(source.value, props.name), error: '' }; }
  catch (cause) { return { items: [] as McpConfig[], error: (cause as Error).message }; }
});
watch(() => parsed.value.items, items => { if (!items.some(item => item.name === picked.value)) picked.value = items[0]?.name || ''; });
watch(source, () => { fileError.value = ''; });
const selected = computed(() => parsed.value.items.find(item => item.name === picked.value));
let generation = 0;
onBeforeUnmount(() => generation++);
async function readFile(event: Event) {
  const input = event.target as HTMLInputElement, file = input.files?.[0]; input.value = '';
  if (!file || props.disabled) return;
  const current = ++generation; reading.value = true; fileError.value = '';
  try {
    if (file.size > MCP_CONFIG_MAX_BYTES) throw Error('配置文件不能超过 1 MB。');
    const text = await file.text();
    if (current === generation) source.value = text;
  } catch (cause) { if (current === generation) fileError.value = (cause as Error).message; }
  finally { if (current === generation) reading.value = false; }
}
function submit() { if (!props.disabled && !reading.value && !fileError.value && selected.value) emit('save', selected.value); }
</script>
<template>
  <form class="mcp-config-import" @submit.prevent="submit">
    <div class="mcp-json-panel">
      <div class="mcp-json-heading"><label for="mcp-json">JSON 配置</label><Button type="button" variant="ghost" size="sm" :disabled="disabled||reading" @click="fileInput?.click()"><Icon name="Upload" :size="14"/>{{reading?'读取中…':'导入文件'}}</Button></div>
      <input ref="fileInput" class="mcp-json-file" type="file" accept=".json,application/json" hidden :disabled="disabled||reading" @change="readFile"/>
      <textarea id="mcp-json" v-model="source" :placeholder="example" :disabled="disabled||reading" aria-label="MCP JSON 配置" spellcheck="false" autocomplete="off" autocapitalize="off"/>
    </div>
    <div v-if="parsed.items.length>1" class="mcp-json-choice"><span>本次添加的连接器</span><SettingsSelect v-model="picked" :disabled="disabled||reading" :options="parsed.items.map(item=>({value:item.name,label:item.name}))" label="选择配置中的连接器"/></div>
    <div v-if="selected" class="mcp-json-preview"><Icon :name="selected.connection.transport==='stdio'?'Terminal':'Globe'" :size="15"/><strong>{{selected.name}}</strong><code>{{selected.connection.transport==='stdio'?selected.connection.command:selected.connection.url}}</code></div>
    <p v-if="fileError||parsed.error||error" class="mcp-json-error" role="alert">{{fileError||parsed.error||error}}</p>
    <div class="mcp-json-actions"><Button type="button" variant="outline" :disabled="disabled" @click="emit('cancel')">取消</Button><Button type="submit" :disabled="disabled||reading||!!fileError||!selected">{{disabled?'正在保存…':selected?.enabled===false?'保存':'保存并连接'}}</Button></div>
  </form>
</template>
<style scoped>
.mcp-config-import { display:grid; gap:12px; min-width:0; }
.mcp-json-panel { padding:10px 14px 14px; border:1px solid var(--z-border-strong); border-radius:12px; background:var(--wb-surface); min-width:0; }
.mcp-json-heading { display:flex; align-items:center; justify-content:space-between; gap:12px; margin-bottom:8px; font-size:12px; font-weight:500; }
.mcp-json-heading button { color:var(--wb-secondary); font-size:12px; }
textarea { display:block; width:100%; min-height:300px; max-height:55dvh; padding:12px 14px; border:1px solid var(--wb-line); border-radius:9px; background:var(--wb-panel); color:var(--wb-text); resize:vertical; font:12px/1.7 var(--font-mono); tab-size:2; outline:none; transition:border-color 130ms ease,box-shadow 130ms ease,background-color 130ms ease; }
textarea::placeholder { color:var(--wb-tertiary); }
textarea:focus-visible { background:var(--wb-canvas); border-color:var(--z-focus-line); box-shadow:0 0 0 3px var(--z-focus-ring); }
.mcp-json-choice { display:flex; align-items:center; justify-content:space-between; gap:12px; font-size:12px; }
.mcp-json-choice > :last-child { max-width:65%; }
.mcp-json-preview { display:flex; align-items:center; flex-wrap:wrap; gap:8px; padding:8px 11px; border-radius:9px; border:1px solid var(--wb-line); background:var(--wb-panel); color:var(--wb-secondary); font-size:12px; }
.mcp-json-preview strong { font-weight:550; color:var(--wb-text); }
.mcp-json-preview code { padding:1px 6px; border-radius:4px; background:var(--wb-surface); border:1px solid var(--wb-line); color:var(--wb-secondary); font-family:var(--font-mono); overflow-wrap:anywhere; font-size:11px; }
.mcp-json-error { margin:0; color:var(--z-danger); font-size:12px; line-height:1.7; overflow-wrap:anywhere; }
.mcp-json-actions { display:flex; justify-content:flex-end; gap:10px; margin-top:6px; }
</style>
