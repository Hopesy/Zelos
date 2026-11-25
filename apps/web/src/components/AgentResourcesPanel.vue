<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { api, post } from '@/lib/api';
import { useZelos } from '@/stores/zelos';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';

type Operation = { id: string; status: string; error?: string; changed?: boolean };
type Source = 'user' | 'project' | 'ancestor' | 'builtin';
type Rule = { path: string; source?: Source;conditional?:boolean };
type Resources = { version: string; skillVersion?: string; scannedAt: string;
  executionSettings?:{envKeys:string[];permissions:{allow?:string[];ask?:string[];deny?:string[];defaultMode?:string};hooks:{event:string;matcher?:string;source:string}[];invalid:boolean};
  mcp?: { name: string; path: string; scope: 'local' | 'project' | 'user'; enabled: boolean }[];
  agents: Rule[];instructions?:Rule[];agentDefinitions?:{name:string;description:string;path:string;source?:Source}[];systemFiles?: Rule[]; prompts: { name: string; description?: string; source?: Source }[]; skills?: { name: string; native: boolean; path?: string; source?: Source }[];
  diagnostics: { path: string; message: string; severity?: 'warning' | 'error' }[] };
type Snapshot = { resources: Resources | null; operation: Operation | null; readOnly: boolean };
const props = defineProps<{ taskId: string }>();
const emit = defineEmits<{ changed: [] }>();
const zelos = useZelos(), open = ref(false), value = ref<Snapshot | null>(null), error = ref(''), loading = ref(false), sending = ref(false);
const operation = computed(() => value.value?.operation);
const busy = computed(() => ['pending', 'running', 'cancelling'].includes(operation.value?.status || ''));
const failed = computed(() => ['failed', 'interrupted'].includes(operation.value?.status || ''));
const resources = computed(() => value.value?.resources);
defineExpose({ show: () => { open.value=true; }, reload: async () => { open.value = true; await refresh(); if (error.value) throw Error(error.value); } });
const rules = computed(() => [...(resources.value?.instructions || resources.value?.agents || []), ...(resources.value?.systemFiles || [])]);
const sourceLabel = (source?: Source) => ({ user: '个人', project: '项目', ancestor: '继承', builtin: '内置' }[source || 'project']);
const ruleLabel = (item: Rule) => item.path.startsWith('$ZELOS_HOME/') ? item.path.slice('$ZELOS_HOME/'.length) : item.path;
const status = computed(() => ({ pending: '等待当前回答或上下文整理结束', running: '正在加载项目规范、技能和提示词', cancelling: '正在取消刷新',
  completed: operation.value?.changed === false ? '资源已是最新' : '已刷新，下次回答使用新资源', cancelled: '已取消刷新',
  failed: '刷新失败，已加载的资源未替换', interrupted: '刷新已中断，请重试' }[operation.value?.status || ''] || ''));
let scope = 0, read = 0, fingerprint = '', requestId = '';
async function load() {
  const current = scope, request = ++read; loading.value = true;
  try {
    const result = await api<Snapshot>(`/tasks/${props.taskId}/resources/status`);
    if (current !== scope || request !== read) return;
    value.value = result; error.value = '';
    const next = JSON.stringify([result.resources?.version, result.resources?.skillVersion, result.resources?.scannedAt]);
    if (fingerprint && next !== fingerprint) emit('changed'); fingerprint = next;
  } catch (e) { if (current === scope && request === read) error.value = (e as Error).message; }
  finally { if (current === scope && request === read) loading.value = false; }
}
async function refresh() {
  if (sending.value || busy.value || value.value?.readOnly) return;
  const current = scope; sending.value = true; error.value = ''; ++read;
  requestId ||= crypto.randomUUID();
  try {
    const result = await post<{ operation: Operation }>(`/tasks/${props.taskId}/resources/refresh`, { idempotencyKey: requestId });
    if (current !== scope) return;
    value.value = { resources: resources.value || null, readOnly: false, operation: result.operation }; requestId = '';
    await load();
  } catch (e) { if (current === scope) error.value = (e as Error).message; }
  finally { if (current === scope) sending.value = false; }
}
async function cancel() {
  if (!operation.value || sending.value || value.value?.readOnly) return;
  const current = scope; sending.value = true;
  try { await post(`/tasks/${props.taskId}/resources/cancel`, { id: operation.value.id }); if (current === scope) await load(); }
  catch (e) { if (current === scope) error.value = (e as Error).message; }
  finally { if (current === scope) sending.value = false; }
}
watch(() => [props.taskId, zelos.user?.id], () => {
  ++scope; ++read; value.value = null; error.value = ''; sending.value = false; fingerprint = ''; requestId = ''; open.value = false;
}, { immediate: true });
watch(open, opened => { if (opened) void load(); });
const timer = setInterval(() => { if ((open.value || busy.value) && !loading.value && !sending.value) void load(); }, 1200);
onBeforeUnmount(() => { ++scope; ++read; clearInterval(timer); });
</script>
<template>
  <Dialog v-model:open="open">
    <DialogContent class="resources-popover" aria-label="会话加载详情">
      <DialogTitle>会话加载详情</DialogTitle><DialogDescription>工作指令、技能、模板和 MCP 配置在每次新回答时自动更新，可在这里查看来源和加载问题。</DialogDescription>
      <div v-if="resources" class="resources-list">
        <section><h4><Icon name="FileText" :size="14" />规范与系统提示词<span>{{ rules.length }}</span></h4>
          <div v-for="item in rules" :key="item.path" class="resource-item resource-source"><span>{{ ruleLabel(item) }}{{ item.conditional ? ' · 按路径加载' : '' }}</span><small>{{ sourceLabel(item.source || (item.path.startsWith('$ZELOS_HOME/') ? 'user' : 'project')) }}</small></div>
          <p v-if="!rules.length" class="resources-empty">暂无项目规范</p>
        </section>
        <section v-if="resources.agentDefinitions?.length"><h4><Icon name="Bot" :size="14" />Agent 角色<span>{{ resources.agentDefinitions.length }}</span></h4>
          <div v-for="item in resources.agentDefinitions" :key="item.name" class="resource-item resource-source" :title="item.description"><span>{{ item.name }}<small class="resource-path">{{ item.path }}</small></span><small>{{ sourceLabel(item.source) }}</small></div>
        </section>
        <section><h4><Icon name="Puzzle" :size="14" />技能<span>{{ resources.skills?.length || 0 }}</span></h4>
          <div v-for="item in resources.skills" :key="item.name" class="resource-item resource-source" :title="item.path"><span>{{ item.name }}</span><small>{{ sourceLabel(item.source) }}</small></div>
          <p v-if="!resources.skills?.length" class="resources-empty">暂无已启用技能</p>
        </section>
        <section><h4><Icon name="Terminal" :size="14" />提示词<span>{{ resources.prompts.length }}</span></h4>
          <div v-for="item in resources.prompts" :key="item.name" class="resource-item resource-source" :title="item.description"><span>/{{ item.name }}</span><small>{{ sourceLabel(item.source) }}</small></div>
          <p v-if="!resources.prompts.length" class="resources-empty">暂无提示词模板</p>
        </section>
        <section><h4><Icon name="Plug" :size="14" />MCP 文件配置<span>{{ resources.mcp?.length || 0 }}</span></h4>
          <div v-for="item in resources.mcp" :key="item.name" class="resource-item resource-source" :title="item.path"><span>{{ item.name }}<small class="resource-path">{{ item.path === '$USER_CLAUDE_CONFIG' ? '~/.claude.json' : item.path }}</small></span><small>{{ !item.enabled ? '已禁用' : item.scope === 'local' ? '项目私有' : sourceLabel(item.scope) }}</small></div>
          <p v-if="!resources.mcp?.length" class="resources-empty">暂无 MCP 文件配置</p>
          <p v-else class="resources-empty">配置已发现；实际连接状态可在连接器中查看。</p>
        </section>
        <section v-if="resources.executionSettings"><h4><Icon name="Settings" :size="14" />执行配置</h4>
          <p class="resources-empty">环境变量只显示名称，值不会显示在资源面板。</p>
          <div v-for="key in resources.executionSettings.envKeys" :key="key" class="resource-item">{{ key }}</div>
          <p class="resources-empty">权限规则：拒绝 {{ resources.executionSettings.permissions.deny?.length || 0 }} · 询问 {{ resources.executionSettings.permissions.ask?.length || 0 }} · 允许 {{ resources.executionSettings.permissions.allow?.length || 0 }}</p>
          <p v-if="resources.executionSettings.permissions.defaultMode" class="resources-empty">配置默认模式：{{ resources.executionSettings.permissions.defaultMode }}</p>
          <div v-for="(hook,index) in resources.executionSettings.hooks" :key="index" class="resource-item">{{ hook.event }}<small v-if="hook.matcher"> · {{ hook.matcher }}</small><small class="resource-path">{{ hook.source }}</small></div>
        </section>
      </div>
      <p v-else class="resources-empty">{{ loading ? '正在读取资源…' : '开始对话或刷新后，可查看已加载的资源。' }}</p>
      <p v-for="item in resources?.diagnostics" :key="item.path + item.message" class="resources-diagnostic" :class="item.severity === 'warning' ? 'resources-warning' : 'resources-error'">{{ item.path }}：{{ item.message }}</p>
      <div v-if="status" class="resources-state" :class="{ 'resources-error': failed }" role="status"><Icon :name="failed ? 'CircleAlert' : busy ? 'Clock' : 'Check'" :size="14" /><span>{{ status }}</span></div>
      <p v-if="operation?.error" class="resources-error">{{ operation.error }}</p>
      <p v-if="error" class="resources-error" role="alert">{{ error }} <button type="button" @click="load">重试读取</button></p>
      <footer v-if="!value?.readOnly">
        <p>每次新回答自动读取最新配置。手动刷新将在当前回答结束后生效。</p>
        <button v-if="busy" type="button" class="resources-action" :disabled="sending || operation?.status==='cancelling'" @click="cancel">取消刷新</button>
        <button v-else type="button" class="resources-action" :disabled="sending" @click="refresh"><Icon name="RefreshCw" :size="13" :class="{ 'resources-spin': sending }" />{{ sending ? '提交中…' : failed ? '重试刷新' : '刷新资源' }}</button>
      </footer>
    </DialogContent>
  </Dialog>
</template>
<style scoped>
.resource-path { display:block; overflow-wrap:anywhere; opacity:.75; margin-top:3px; font-family:var(--font-mono); font-size:10.5px; }
.resources-trigger { position:relative; display:inline-flex; align-items:center; justify-content:center; width:30px; height:30px; flex:none; border-radius:7px; color:var(--wb-secondary); transition:background .15s,color .15s; }
.resources-trigger:hover,.resources-trigger[data-state="open"] { background:var(--wb-panel); color:var(--wb-text); }
.resources-dot { position:absolute; right:3px; top:3px; width:5px; height:5px; border-radius:50%; background:var(--z-caution); }
:global(.resources-popover[data-slot="dialog-content"]) { width:320px; max-width:calc(100vw - 24px); max-height:min(540px,var(--reka-popover-content-available-height,75vh)); overflow:auto; padding:15px 16px; gap:0; border:1px solid var(--z-border-strong); border-radius:13px; background:var(--wb-surface); color:var(--wb-text); box-shadow:var(--wb-shadow),var(--z-surface-highlight); }
header { display:flex; justify-content:space-between; align-items:flex-start; gap:12px; margin-bottom:14px; }
h3 { font-size:14px; font-weight:600; margin:0; } header p,footer p { font-size:11px; line-height:1.6; color:var(--wb-tertiary); margin:3px 0 0; }
header button { display:grid; place-items:center; width:24px; height:24px; border-radius:6px; color:var(--wb-tertiary); } header button:hover { background:var(--wb-panel); color:var(--wb-text); }
.resources-list { display:grid; gap:12px; }.resources-list section { min-width:0; }
h4 { display:flex; align-items:center; gap:7px; margin:0 0 5px; font-size:12px; font-weight:500; color:var(--wb-secondary); } h4 span { margin-left:auto; font-size:11px; color:var(--wb-tertiary); }
.resource-item { margin-left:21px; font-size:12px; line-height:1.8; overflow-wrap:anywhere; }.resources-empty { margin:4px 0; color:var(--wb-tertiary); font-size:11px; line-height:1.7; }.resources-list .resources-empty { margin-left:21px; }
.resource-source { display:flex; align-items:baseline; justify-content:space-between; gap:10px; }.resource-source span { min-width:0; }.resource-source > small { flex:none; padding:1px 6px; border-radius:4px; border:1px solid var(--wb-line); background:var(--wb-panel); color:var(--wb-secondary); font-size:10px; }
.resources-diagnostic { font-size:11px; line-height:1.7; margin:6px 0 0; overflow-wrap:anywhere; }.resources-warning { color:var(--wb-secondary); }
.resources-state { display:flex; align-items:flex-start; gap:7px; padding-top:12px; font-size:11px; color:var(--wb-secondary); line-height:1.7; }.resources-state svg { margin-top:2px; flex:none; }
.resources-error { color:var(--z-danger); font-size:11px; line-height:1.7; margin:6px 0 0; overflow-wrap:anywhere; }.resources-error button { text-decoration:underline; }
footer { display:grid; gap:10px; margin-top:12px; padding-top:10px; border-top:1px solid var(--wb-line); }.resources-action { display:flex; align-items:center; justify-content:center; gap:6px; padding:7px 10px; border:1px solid var(--wb-line); border-radius:7px; font-size:12px; font-weight:500; }.resources-action:hover { background:var(--wb-panel); }.resources-action:disabled { opacity:.5; cursor:default; }
.resources-spin { animation:resources-spin 1s linear infinite; } @keyframes resources-spin { to { transform:rotate(360deg); } } @media(prefers-reduced-motion:reduce) { .resources-spin { animation:none; } }
</style>
