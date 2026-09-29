<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { api } from '@/lib/api';
import { useZelos } from '@/stores/zelos';
type Resources = { version: string; runId?: string; scannedAt: string; target: string; scope: string; agents: { path: string; hash: string; characters: number }[]; prompts: { name: string; description: string; argumentHint?: string; filePath: string; hash: string }[]; diagnostics: { path: string; message: string }[] };
const props = defineProps<{ taskId?: string; workspaceId?: string | null; query: string; disabled?: boolean }>();
const emit = defineEmits<{ select: [text: string] }>();
const zelos = useZelos(), open = ref(false), loading = ref(false), error = ref(''), value = ref<Resources | null>(null), preview = ref(false);
let generation = 0;
const slash = computed(() => /^\/[^\s]*$/.test(props.query));
const matches = computed(() => (value.value?.prompts || []).filter(item => item.name.toLowerCase().includes(props.query.slice(1).toLowerCase())).slice(0, 8));
async function load(refresh = false) {
  const current = ++generation; loading.value = true; error.value = '';
  try {
    const path = props.taskId ? `/tasks/${props.taskId}/resources${refresh ? '/preview' : ''}` : props.workspaceId ? `/workspaces/${props.workspaceId}/resources` : '';
    const result = path ? await api<Resources | null>(path) : null;
    if (current !== generation) return;
    value.value = result; preview.value = refresh || !result?.runId;
  } catch(e) { if (current === generation) error.value = (e as Error).message; }
  finally { if (current === generation) loading.value = false; }
}
watch(() => [props.taskId, props.workspaceId, zelos.user?.id], () => { generation++; value.value = null; open.value = false; error.value = ''; loading.value = false; });
watch(() => [slash.value, props.taskId, props.workspaceId, zelos.user?.id], () => {
  if (slash.value && !value.value && !loading.value && zelos.authenticated) void load();
}, { immediate: true });
onBeforeUnmount(() => { generation++; });
function show() { if (!zelos.requireLogin()) return; open.value = true; void load(); }
function choose(name: string) { emit('select', `/${name} `); open.value = false; }
</script>
<template>
  <div class="resource-commands">
    <button type="button" class="resource-trigger" :disabled="disabled" @click="show"><Icon name="BookOpen" :size="13" />规范与模板</button>
    <div v-if="slash && !disabled" class="slash-commands" aria-label="工作空间指令">
      <p v-if="loading">正在读取模板…</p><p v-else-if="error" role="alert">{{ error }} <button @click="load()">重试</button></p>
      <button v-for="item in matches" :key="item.name" type="button" @click="choose(item.name)"><b>/{{ item.name }}</b><span>{{ item.argumentHint || item.description }}</span></button>
      <p v-if="!loading && !error && !matches.length">{{ workspaceId || taskId ? '没有匹配模板。可在工作空间的 .pi/prompts 中添加 Markdown 模板。' : '先选择工作空间，再查看可用模板。' }}</p>
    </div>
    <Modal v-model:open="open" title="工作空间规范与模板" description="查看 Agent 使用的文件来源。修改文件后，下一轮执行会读取新快照。">
      <div class="resource-panel">
        <div class="resource-toolbar"><span>{{ preview ? '下一轮资源预览' : '本轮已加载快照' }}</span><Button size="sm" variant="outline" :disabled="loading || (!taskId && !workspaceId)" @click="load(true)"><Icon name="RefreshCw" :size="13" />{{ loading ? '正在读取…' : '检查更新' }}</Button></div>
        <p v-if="error" class="form-error" role="alert">{{ error }}</p>
        <template v-if="value"><p class="resource-scope">{{ value.scope }}</p><p class="resource-version">{{ value.target === 'desktop' ? '本机' : '云端' }} · 版本 {{ value.version.slice(0, 10) }} · {{ new Date(value.scannedAt).toLocaleString() }}</p>
          <h3>项目规范</h3><p v-if="!value.agents.length" class="resource-empty">未发现根目录规范。支持 AGENTS.override.md、AGENTS.md 或 CLAUDE.md，同目录只加载优先级最高的有效文件。</p><div v-for="file in value.agents" :key="file.path" class="resource-row"><b>{{ file.path }}</b><small>{{ file.characters }} 字符 · {{ file.hash.slice(0, 10) }}</small></div>
          <h3>提示模板</h3><p v-if="!value.prompts.length" class="resource-empty">在 .pi/prompts 中放入 Markdown 文件，即可使用 /文件名 调用。支持 $1、$ARGUMENTS 等 Pi 参数写法。</p>
          <button v-for="item in value.prompts" :key="item.name" type="button" class="resource-template" @click="choose(item.name)"><b>/{{ item.name }} <small>{{ item.argumentHint }}</small></b><span>{{ item.description }}</span><small>{{ item.filePath }} · {{ item.hash.slice(0, 10) }}</small></button>
          <div v-if="value.diagnostics.length" class="resource-diagnostics" role="status"><h3>需要检查</h3><p v-for="(item,index) in value.diagnostics" :key="index"><b>{{ item.path }}</b>：{{ item.message }}</p></div>
        </template><p v-else-if="!loading && !error" class="resource-empty">{{ taskId ? '此任务尚无资源快照，可点击“检查更新”查看下一轮配置。' : '选择工作空间后，可查看项目规范和模板。' }}</p>
      </div>
    </Modal>
  </div>
</template>
<style scoped>
.resource-commands{position:relative}.resource-trigger{display:flex;align-items:center;gap:6px;font-size:11px;color:var(--wb-tertiary);padding:5px 2px}.resource-trigger:hover{color:var(--wb-text)}.resource-trigger:disabled{opacity:.5}.slash-commands{position:absolute;bottom:32px;left:0;width:min(440px,80vw);z-index:15;padding:6px;border:1px solid var(--wb-line);background:var(--wb-surface);box-shadow:0 8px 30px #00000012;border-radius:12px}.slash-commands>button{display:flex;align-items:center;gap:12px;text-align:left;width:100%;padding:10px;border-radius:7px}.slash-commands>button:hover,.resource-template:hover{background:var(--wb-panel)}.slash-commands b{font-size:12px;white-space:nowrap}.slash-commands span{font-size:11px;color:var(--wb-tertiary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.slash-commands p{font-size:12px;padding:10px;line-height:1.6;color:var(--wb-tertiary)}.resource-panel{max-height:60vh;overflow:auto;display:grid;gap:12px}.resource-toolbar{display:flex;justify-content:space-between;align-items:center;font-size:12px}.resource-scope,.resource-empty{font-size:12px;line-height:1.8;color:var(--wb-secondary)}.resource-version{font-size:10px;color:var(--wb-tertiary)}h3{font-size:12px;font-weight:600;margin-top:4px}.resource-row{display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px;padding:12px;border:1px solid var(--wb-line);border-radius:9px;font-size:12px}.resource-row small,.resource-template small{font-size:10px;color:var(--wb-tertiary)}.resource-template{display:grid;gap:5px;text-align:left;width:100%;border:1px solid var(--wb-line);border-radius:9px;padding:12px}.resource-template b{font-size:12px}.resource-template span{font-size:12px;color:var(--wb-secondary)}.resource-diagnostics{font-size:12px;line-height:1.8;padding:12px;border-radius:9px;background:var(--wb-panel)}.resource-diagnostics p{margin-top:6px;overflow-wrap:anywhere}
</style>
