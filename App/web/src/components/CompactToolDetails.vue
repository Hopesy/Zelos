<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type { AgentToolView } from '@/lib/agent-types';
import { isCommandTool, toolOutputText, toolRequestArgs } from '@/lib/tool-detail';
import { api } from '@/lib/api';
import { copyText } from '@/lib/clipboard';
import { useReplyPreference } from '@/lib/reply-disclosure';
import { plainActivityText } from '@/lib/activity-text';

const props = defineProps<{ tool: AgentToolView; visible: boolean }>();
defineEmits<{ full: [] }>();
type TextPage = { text: string; nextOffset: number | null; totalCharacters: number; offset: number };
const stored = useReplyPreference<TextPage | undefined>(() => 'compact-result:' + props.tool.id, undefined);
const busy = ref(false), error = ref(''), copied = ref(false);
const command = computed(() => isCommandTool(props.tool.name));
const args = computed(() => toolRequestArgs(props.tool));
const requestText = computed(() => command.value ? String(args.value.command || '') : JSON.stringify(args.value, null, 2));
const diagnostic = computed(() => toolOutputText(props.tool.done?.output || props.tool.progress));
const needsStored = computed(() => !!props.tool.result?.url && (!diagnostic.value.text || !!props.tool.done?.output?.truncated));
const output = computed(() => stored.value
  ? { text: stored.value.text, truncated: stored.value.offset > 0 || stored.value.nextOffset !== null || diagnostic.value.truncated }
  : needsStored.value ? { text: '', truncated: false } : diagnostic.value);
const lines = computed(() => output.value.text.replace(/\r\n/g, '\n').replace(/\n+$/, '').split('\n').filter((line, _index, all) => line || all.length > 1));
const shownLines = computed(() => command.value ? lines.value.slice(-4) : lines.value.slice(0, 5));
const clipped = computed(() => output.value.truncated || lines.value.length > shownLines.value.length || shownLines.value.some(line => line.length > 500));
const excerpt = computed(() => shownLines.value.map(line => line.length > 500 ? line.slice(0, 500) + '…' : line).join('\n'));
const summary = computed(() => plainActivityText(props.tool.done?.summary || ''));
const resultLabel = computed(() => props.tool.done?.error ? '错误' : '输出');
const empty = computed(() => busy.value ? '读取结果中…' : error.value ? '结果暂未载入' : !props.tool.done ? '等待结果…' : props.tool.done.error ? '调用失败，查看完整记录' : '无文本输出');
const clipLabel = computed(() => !clipped.value ? '' : command.value ? '末尾片段' : '部分结果');
let controller: AbortController | undefined, generation = 0, copyTimer: ReturnType<typeof setTimeout> | undefined;
async function load() {
  const url = props.tool.result?.url;
  if (!props.visible || !url || stored.value || !needsStored.value) return;
  controller?.abort(); const request = controller = new AbortController(); const current = ++generation;
  busy.value = true; error.value = '';
  try {
    let value = await api<TextPage>(url + '?view=text&offset=0', { signal: request.signal });
    if (current !== generation) return;
    if (command.value && value.nextOffset !== null) value = await api<TextPage>(url + `?view=text&offset=${Math.max(0, value.totalCharacters - 32000)}`, { signal: request.signal });
    if (current === generation) stored.value = value;
  } catch (failure) { if (current === generation && !request.signal.aborted) error.value = (failure as Error).message; }
  finally { if (current === generation) busy.value = false; }
}
async function copy() {
  try { await copyText(requestText.value); copied.value = true; clearTimeout(copyTimer); copyTimer = setTimeout(() => { copied.value = false; }, 1500); }
  catch { error.value = '复制失败，请从完整记录中复制'; }
}
watch(() => [props.visible, props.tool.result?.url, props.tool.done?.output], () => { if (props.visible) void load(); else { ++generation; controller?.abort(); busy.value = false; } }, { immediate: true });
onBeforeUnmount(() => { ++generation; controller?.abort(); clearTimeout(copyTimer); });
</script>
<template>
  <div class="compact-detail" :class="{ 'has-error': tool.done?.error }">
    <div class="result-code">
      <div class="result-heading">
        <span class="detail-label">{{ resultLabel }}</span>
        <code v-if="command && args.cwd" class="result-scope" :title="String(args.cwd)">{{ args.cwd }}</code>
        <span v-if="clipLabel" class="excerpt-label">{{ clipLabel }}</span>
        <span class="result-buttons"><button v-if="requestText" class="copy-request" :class="{ 'tool-command-copy': command }" type="button" :aria-label="copied ? '已复制' : command ? '复制命令' : '复制参数'" :title="copied ? '已复制' : command ? '复制命令' : '复制参数'" @click="copy"><Icon :name="copied ? 'Check' : 'Copy'" :size="12" /></button><button type="button" class="full-record" @click="$emit('full')">完整记录<Icon name="Maximize2" :size="11" /></button></span>
      </div>
      <pre v-if="summary" class="result-summary"><code>{{ summary }}</code></pre>
      <pre class="command-excerpt" :class="{ 'empty-result': !excerpt }"><code>{{ excerpt || empty }}</code></pre>
      <p v-if="error" class="load-error" role="alert">{{ error }}<button type="button" @click="load">重试</button></p>
    </div>
  </div>
</template>
<style scoped>
.compact-detail { min-width:0; font-size:11px; line-height:1.6; color:var(--tool-code-text); }
.detail-label { flex-shrink:0; color:var(--tool-muted); font:11px/1.7 var(--wb-font); }
button { color:var(--tool-summary); border-radius:4px; }button:hover { color:var(--tool-code-text); }button:focus-visible { outline:2px solid var(--tool-summary); outline-offset:2px; }
.copy-request { flex-shrink:0; padding:3px; }.full-record { display:flex; align-items:center; gap:4px; padding:2px 0; white-space:nowrap; }.result-buttons { display:flex; align-items:center; gap:8px; margin-left:auto; flex-shrink:0; }
pre { margin:0; white-space:pre-wrap; overflow-wrap:anywhere; font:12px/1.8 var(--z-mono); }code { font:inherit; }
.result-code { border-radius:4px; background:var(--tool-code-bg); overflow:hidden; }
.result-heading { display:flex; align-items:center; gap:8px; padding:7px 12px 2px; min-width:0; }.excerpt-label { flex-shrink:0; color:var(--tool-muted); font-size:10px; }.result-scope { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:var(--tool-muted); font:10px/1.7 var(--z-mono); }
.result-summary { padding:4px 12px 0; color:var(--tool-muted); font-size:10px; }
.command-excerpt { padding:10px 12px; max-height:140px; overflow:auto; overscroll-behavior:contain; }.has-error .command-excerpt { color:var(--tool-remove-text); }.empty-result { color:var(--tool-muted); }
.load-error { margin:0; padding:0 12px 10px; color:var(--tool-remove-text); overflow-wrap:anywhere; }.load-error button { margin-left:6px; text-decoration:underline; }
@media(max-width:600px) { pre { font-size:11px; }.command-excerpt { padding:8px 10px; }.result-heading { gap:6px; padding:7px 10px 2px; }.result-scope { display:none; } }
</style>
