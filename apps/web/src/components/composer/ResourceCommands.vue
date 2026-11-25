<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from 'vue';
import { api, post } from '@/lib/api';
import { useZelos, type StoredFile } from '@/stores/zelos';
import { composerCommands, completionToken, commandMatches, type ComposerCommand } from '@/lib/composer-commands';
import {pluginShortcut} from '@/lib/plugin-shortcut';
import {useRouter} from 'vue-router';
import type { ResourceChoice } from '@/lib/composer-resources';
type Resources = { prompts?: { name: string; description: string; argumentHint?: string }[]; skills?: { name: string; native: boolean; description?: string }[] };
type FileMatch = { path: string; name: string; size: number };
type ExtensionCatalog = { available: boolean; operation?:{status?:string;error?:string};commands: { name: string; description: string; arguments: boolean;shortcut?:string }[]; providers: boolean; triggers: string[] };
type ExtensionCompletion = { text: string; caret: number; label: string; description: string };
const props = defineProps<{ assistant?: boolean; taskId?: string; workspaceId?: string | null; query: string; caret: number; focused: boolean; disabled?: boolean; running?: boolean; revision?: number; extensionRevision?: string; scheduled?: boolean; attachmentCount: number }>();
const emit = defineEmits<{ prepared:[taskId:string]; resource: [choice: ResourceChoice, start: number, end: number]; select: [command: ComposerCommand, completeOnly: boolean]; complete: [text: string, caret: number]; attach: [file: StoredFile, start: number, end: number]; busy: [busy: boolean]; accessibility: [value: { open: boolean; listId: string; activeId?: string }] }>();
const zelos = useZelos(), id = useId(), listId = 'composer-completions-' + id.replaceAll(':', ''), list = ref<HTMLElement>();
const router=useRouter(),preparing=ref(false);
async function preparePlugins(){if(preparing.value||props.running)return;const current=scope;preparing.value=true;error.value='';try{const task=await post<any>(props.taskId?`/tasks/${props.taskId}/extensions/prepare`:`/workspaces/${props.workspaceId}/plugins/prepare`,props.taskId?{}:{idempotencyKey:crypto.randomUUID()});if(current!==scope)return;zelos.upsertTask(task);if(!props.taskId){emit('prepared',task.id);await router.push('/task/'+task.id);}else extensions.value.operation={status:'queued'};}catch(e){if(current===scope)error.value=(e as Error).message;}finally{if(current===scope)preparing.value=false;}}
const loading = ref(false), error = ref(''), resources = ref<Resources | null>(null), files = ref<FileMatch[]>([]), truncated = ref(false), active = ref(0), dismissed = ref(''), selecting = ref(false);
const connectors = ref<ResourceChoice[] | null>(null);
const connectorMatches = computed(() => (connectors.value || []).filter(item => `${item.name} ${item.description || ''}`.toLocaleLowerCase().includes((token.value?.query || '').toLocaleLowerCase())));
const fingerprint = computed(() => JSON.stringify([props.query, props.caret]));
watch(fingerprint, () => { dismissed.value = ''; });
const extensions = ref<ExtensionCatalog>({ available: false, commands: [], providers: false, triggers: [] }), suggestions = ref<ExtensionCompletion[]>([]), forced = ref('');
const isExtension = (name: string) => !composerCommands.some(command => command.name === name) && extensions.value.commands.some(command => command.name === name);
const token = computed(() => {
  const native = completionToken(props.query, props.caret); if (native) return native;
  const before = props.query.slice(0, props.caret), command = /^\/([^\s/]+)[ \t]/.exec(before);
  const argument = command && isExtension(command[1]!) && extensions.value.commands.find(item => item.name === command[1])?.arguments;
  const word = before.match(/(?:^|\s)(\S*)$/)?.[1] || '';
  if (props.taskId && (argument || extensions.value.providers && (forced.value === fingerprint.value || extensions.value.triggers.some(value => word.startsWith(value)))))
    return { kind: 'extension' as const, query: before, start: 0, end: props.caret };
  return null;
});
const visible = computed(() => !!token.value && props.focused && !props.disabled && !props.scheduled && zelos.authenticated && fingerprint.value !== dismissed.value);
const contextPath = computed(() => props.taskId ? '/tasks/' + props.taskId : props.workspaceId ? '/workspaces/' + props.workspaceId : '');
const pickerTitle = computed(() => token.value?.kind === 'mcp' ? 'MCP 连接器' : token.value?.kind === 'skill' ? '技能' : '快捷命令');
const skills = computed<ComposerCommand[]>(() => (resources.value?.skills || []).map(skill => ({ name: skill.name, description: skill.description || '使用技能 ' + skill.name, kind: 'skill' })));
const commands = computed<ComposerCommand[]>(() => [
  ...composerCommands.filter(command => token.value?.start === 0 && (!command.taskOnly || props.taskId) && (!props.assistant || command.name !== 'tree')),
  ...extensions.value.commands.filter(command => isExtension(command.name)).map(command => ({ name: command.name, description: command.description, argumentHint: command.arguments ? '[参数]' : undefined, kind: 'extension' as const, idleOnly: true })),
  ...(resources.value?.prompts || []).filter(prompt => !composerCommands.some(command => command.name === prompt.name)).map(prompt => ({ ...prompt, kind: 'prompt' as const })),
].filter((command, index, all) => all.findIndex(item => item.name === command.name) === index));
const matches = computed(() => commandMatches(token.value?.kind === 'skill' ? skills.value : commands.value, token.value?.query || ''));
const count = computed(() => token.value?.kind === 'command' || token.value?.kind === 'skill' ? matches.value.length : token.value?.kind === 'extension' ? suggestions.value.length : connectorMatches.value.length);
let generation = 0, scope = 0, timer: ReturnType<typeof setTimeout> | undefined, controller: AbortController | undefined;
let catalogGeneration = 0, catalogController: AbortController | undefined;
watch(() => [props.taskId, props.extensionRevision, props.revision, zelos.user?.id], async () => {
  const current = ++catalogGeneration; catalogController?.abort(); catalogController = new AbortController();
  extensions.value = { available: false, commands: [], providers: false, triggers: [] };
  if (!props.taskId || !zelos.user?.id) return;
  try {
    const value = await api<ExtensionCatalog>(`/tasks/${props.taskId}/extension-commands`, { signal: catalogController.signal });
    if (current === catalogGeneration) extensions.value = value;
  } catch { /* The normal resource request supplies connection errors. */ }
}, { immediate: true });
function cancel() { generation++; clearTimeout(timer); controller?.abort(); }
async function load() {
  cancel(); const current = generation, mode = token.value?.kind, path = contextPath.value;
  error.value = ''; loading.value = true; controller = new AbortController();
  try {
    if (mode === 'extension') {
      if (!extensions.value.available) throw Error('插件会话尚未加载，发送指令时会重新加载');
      const value = await post<{ items: ExtensionCompletion[] }>(`/tasks/${props.taskId}/extension-completions`, { text: props.query, caret: props.caret, force: forced.value === fingerprint.value }, { signal: controller.signal });
      if (current === generation) suggestions.value = value.items;
    } else if (mode === 'mcp') {
      connectors.value = null;
      const value = await api<any[]>('/mcp', { signal: controller.signal });
      if (current === generation) connectors.value = value.filter(item => item.enabled && item.exposure !== 'hidden').map(item => ({ kind: 'mcp', id: item.id, name: item.name, description: item.description || `${item.tools?.length || 0} 个工具` }));
    } else {
      const [workspace, account] = await Promise.allSettled([
        path ? api<Resources | null>(path + '/resources', { signal: controller.signal }) : Promise.resolve(null),
        api<Resources>('/resource-choices', { signal: controller.signal }),
      ]);
      const value = workspace.status === 'fulfilled' ? workspace.value : null;
      if (account.status === 'rejected') throw account.reason;
      const catalog = account.value;
      if (workspace.status === 'rejected' && current === generation) error.value = '工作空间技能暂不可用，仍可选择账号技能。' + workspace.reason.message;
      if (current === generation) { const skills = [...(value?.skills || []), ...(catalog.skills || [])]; resources.value = { ...value, skills: skills.filter((item, index) => skills.findIndex(other => other.name === item.name) === index) }; }
    }
  } catch (e) { if (current === generation) error.value = (e as Error).message; }
  finally { if (current === generation) loading.value = false; }
}
watch(() => [props.taskId, props.workspaceId, props.revision, zelos.user?.id], () => { scope++; preparing.value=false; cancel(); resources.value = null; connectors.value = null; files.value = []; error.value = ''; dismissed.value = ''; loading.value = false; });
watch(() => [visible.value, token.value?.kind, token.value?.query, props.taskId, props.workspaceId, props.revision, zelos.user?.id], (next, previous) => {
  // The command catalog is independent of the filter. Typing should not launch
  // another desktop resource read for every character while it is loading.
  if (next[0] && ['command', 'skill', 'mcp'].includes(String(next[1])) && previous?.[0] && previous[1] === next[1] && next.slice(3).every((value, index) => value === previous[index + 3])) { active.value = 0; return; }
  cancel(); active.value = 0; files.value = []; suggestions.value = []; truncated.value = false; loading.value = false; error.value = '';
  if (!visible.value) return;
  if (token.value?.kind === 'extension') { loading.value = true; timer = setTimeout(() => void load(), 160); }
  else if (token.value?.kind === 'mcp' || !resources.value) void load();
}, { immediate: true });
watch(count, value => { active.value = Math.max(0, Math.min(active.value, value - 1)); });
watch(() => [visible.value, active.value, count.value], () => emit('accessibility', { open: visible.value, listId, activeId: count.value ? listId + '-' + active.value : undefined }), { immediate: true });
onBeforeUnmount(() => { scope++; cancel(); catalogGeneration++; catalogController?.abort(); });
async function choose(index: number, completeOnly = false) {
  if (selecting.value || !token.value) return;
  if (token.value.kind === 'extension') {
    const item = suggestions.value[index]; if (!item) return;
    dismissed.value = fingerprint.value; emit('complete', item.text, item.caret); return;
  }
  if (token.value.kind === 'command' || token.value.kind === 'skill') {
    const command = matches.value[index]; if (!command) return;
    if (command.kind === 'skill') { const name = command.name; dismissed.value = fingerprint.value; emit('resource', { kind: 'skill', id: name, name, description: command.description }, token.value.start, token.value.end); return; }
    if (command.idleOnly && props.running) { error.value = '请等待当前回答结束后再执行此指令'; return; }
    dismissed.value = fingerprint.value; emit('select', command, completeOnly); return;
  }
  const connector = connectorMatches.value[index]; if (!connector) return;
  dismissed.value = fingerprint.value; emit('resource', connector, token.value.start, token.value.end);
}
function handleKey(event: KeyboardEvent) {
  if (!visible.value && event.key === 'Tab' && !event.shiftKey && !event.isComposing && !event.altKey && !event.ctrlKey && !event.metaKey && extensions.value.providers) {
    forced.value = fingerprint.value; dismissed.value = ''; event.preventDefault(); return true;
  }
  if (!visible.value || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return false;
  if (event.key === 'Escape') { dismissed.value = fingerprint.value; event.preventDefault(); event.stopPropagation(); return true; }
  if (['ArrowDown', 'ArrowUp'].includes(event.key) && count.value) {
    event.preventDefault(); active.value = (active.value + (event.key === 'ArrowDown' ? 1 : -1) + count.value) % count.value;
    void nextTick(() => list.value?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })); return true;
  }
  if (['Enter', 'Tab'].includes(event.key) && !event.shiftKey) {
    if (count.value) { event.preventDefault(); void choose(active.value, event.key === 'Tab'); return true; }
    if (token.value?.kind === 'mcp' || token.value?.kind === 'skill' || loading.value) { event.preventDefault(); return true; }
  }
  return false;
}
defineExpose({ handleKey, isExtension,shortcut:(event:KeyboardEvent)=>pluginShortcut(event,extensions.value.commands), dismiss: () => { dismissed.value = fingerprint.value; } });
</script>
<template>
  <div v-if="visible" class="resource-commands" @pointerdown.prevent>
    <div class="slash-commands" :aria-label="pickerTitle">
      <header>{{ pickerTitle }}<small>↑↓ 选择 · Enter 确认 · Esc 收起</small></header>
      <p v-if="!assistant&&token?.kind==='command'&&!extensions.available&&(taskId||workspaceId)"><template v-if="running||preparing">正在准备插件…</template><button v-else type="button" @click="preparePlugins">加载插件命令与补全</button><span v-if="extensions.operation?.error"> · {{extensions.operation.error}}</span></p>
      <div ref="list" :id="listId" role="listbox" class="completion-list" :aria-busy="loading || selecting">
        <template v-if="token?.kind === 'command' || token?.kind === 'skill'">
          <button v-for="(item,index) in matches" :id="listId + '-' + index" :key="item.name" type="button" role="option" :aria-selected="active === index" :aria-disabled="item.idleOnly && running" @pointermove="active=index" @click="choose(index)">
            <Icon :name="item.kind === 'skill' ? 'WandSparkles' : 'Terminal'" :size="15" /><b>{{ item.kind === 'skill' ? item.name : '/' + item.name }}</b><span>{{ item.description }}<small v-if="item.argumentHint">{{ item.argumentHint }}</small></span><i>{{ item.kind === 'action' ? '操作' : item.kind === 'skill' ? '技能' : item.kind === 'extension' ? '插件' : '模板' }}</i>
          </button>
        </template>
        <template v-else-if="token?.kind === 'extension'">
          <button v-for="(item,index) in suggestions" :id="listId + '-' + index" :key="index" type="button" role="option" :aria-selected="active === index" @pointermove="active=index" @click="choose(index)"><b>{{ item.label }}</b><span>{{ item.description }}</span><i>插件</i></button>
        </template>
        <template v-else>
          <button v-for="(item,index) in connectorMatches" :id="listId + '-' + index" :key="item.id" type="button" role="option" :aria-selected="active === index" @pointermove="active=index" @click="choose(index)"><Icon name="Blocks" :size="15" /><b>{{ item.name }}</b><span>{{ item.description }}</span><i>MCP</i></button>
        </template>
      </div>
      <p v-if="loading">正在加载…</p><p v-else-if="!count && !error">{{ token?.kind === 'mcp' ? '没有匹配的 MCP 连接器' : token?.kind === 'skill' ? '没有匹配的技能' : '没有匹配的命令' }}</p>
      <p v-if="truncated">结果较多，请输入更完整的文件名或路径。</p>
      <p v-if="error" role="alert">{{ error }} <button type="button" @click="load">重试</button></p>
    </div>
  </div>
</template>
<style scoped>
.resource-commands { position:absolute; left:8px; right:8px; bottom:calc(100% + 6px); z-index:20; }
.slash-commands { width:min(480px,100%); padding:6px; border:1px solid var(--z-border-strong); background:var(--wb-surface); box-shadow:var(--wb-shadow),var(--z-surface-highlight); border-radius:12px; color:var(--wb-text); }
header { display:flex; gap:8px; align-items:center; justify-content:space-between; padding:7px 9px; font-size:11px; color:var(--wb-secondary); } header small { color:var(--wb-tertiary); font-size:10px; }
.completion-list { max-height:min(260px,35vh); overflow:auto; }
.completion-list > button { display:flex; align-items:center; gap:12px; text-align:left; width:100%; padding:9px; border-radius:7px; }
.completion-list > button[aria-selected="true"] { background:var(--wb-panel); }.completion-list > button[aria-disabled="true"] { opacity:.5; }
.completion-list b { font-size:12px; flex:none; max-width:45%; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }.completion-list span { flex:1; min-width:0; font-size:11px; color:var(--wb-secondary); overflow:hidden; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; }.completion-list span small { display:block; color:var(--wb-tertiary); font-size:10px; line-height:1.6; }.completion-list i { margin-left:auto; flex:none; font-size:10px; color:var(--wb-tertiary); font-style:normal; }.file-path { flex:1; }.completion-list svg { flex:none; }
.slash-commands p { font-size:11px; padding:8px 9px; line-height:1.6; color:var(--wb-tertiary); }.slash-commands p button { text-decoration:underline; }
</style>
