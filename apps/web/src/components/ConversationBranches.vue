<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { api, formatDate, post } from '@/lib/api';
import { useZelos, type Task } from '@/stores/zelos';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import ConversationNavigation from './ConversationNavigation.vue';

type Node = { id: string; parentId: string | null; type: string; role?: string; title: string; content: string;
  truncated: boolean; timestamp: string; label?: string; depth: number; children: number; active: boolean; current: boolean; error: boolean; canFork: boolean };
type Detail = { id: string; version: string; label: string; content: { text: string; truncated: boolean; totalCharacters: number };
  fork: { role: string; content: string } | null };
type Tree = { nodes: Node[]; branches: { id: string; source_id: string; title: string }[]; version: string | null;
  total: number; totalEntries: number; nextOffset: number | null; readOnly?: boolean };
const props = defineProps<{ taskId: string; readOnly?: boolean; running: boolean; operation?: { id: string; kind?: string; status: string; error?: string } }>();
const emit = defineEmits<{ changed: []; navigated: [] }>();
const router = useRouter(), zelos = useZelos(), open = ref(false), nodes = ref<Node[]>([]), branches = ref<Tree['branches']>([]);
const selected = ref<Node | null>(null), detail = ref<Detail | null>(null), query = ref(''), scope = ref('all'), label = ref('');
const version = ref<string | null>(null), nextOffset = ref<number | null>(null), total = ref(0), totalEntries = ref(0), serverReadOnly = ref(false);
const loading = ref(false), detailLoading = ref(false), busy = ref(false), error = ref(''), notice = ref(''), editing = ref(false), prompt = ref('');
const locked = computed(() => props.readOnly || serverReadOnly.value || props.running || busy.value);
let listRequest: AbortController | undefined, detailRequest: AbortController | undefined, timer: ReturnType<typeof setTimeout> | undefined;
let epoch = 0, labelKey = crypto.randomUUID(), forkKey = crypto.randomUUID();
defineExpose({ show: () => { open.value = true; } });

function clearSelection() {
  detailRequest?.abort(); selected.value = null; detail.value = null; editing.value = false; detailLoading.value = false;
}
function cancel() { epoch++; listRequest?.abort(); detailRequest?.abort(); clearTimeout(timer); loading.value = false; busy.value = false; clearSelection(); }
async function load(more = false) {
  listRequest?.abort(); const request = new AbortController(); listRequest = request;
  const currentEpoch = epoch, taskId = props.taskId;
  const params = new URLSearchParams({ scope: scope.value, q: query.value.trim() });
  if (more) { if (nextOffset.value === null || !version.value) return false; params.set('offset', String(nextOffset.value)); params.set('version', version.value); }
  loading.value = true; error.value = '';
  try {
    const value = await api<Tree>(`/tasks/${taskId}/conversation/tree?${params}`, { signal: request.signal });
    if (request.signal.aborted || epoch !== currentEpoch || !open.value) return false;
    nodes.value = more ? [...nodes.value, ...value.nodes] : value.nodes; branches.value = value.branches;
    version.value = value.version; nextOffset.value = value.nextOffset; total.value = value.total; totalEntries.value = value.totalEntries;
    serverReadOnly.value = !!value.readOnly; return true;
  } catch (e) { if (!request.signal.aborted && epoch === currentEpoch) error.value = (e as Error).message; return false; }
  finally { if (listRequest === request) loading.value = false; }
}
async function choose(node: Node) {
  detailRequest?.abort(); const request = new AbortController(); detailRequest = request;
  const currentEpoch = epoch;
  selected.value = node; detail.value = null; editing.value = false; label.value = node.label || ''; notice.value = ''; error.value = '';
  detailLoading.value = true;
  try {
    const value = await api<Detail>(`/tasks/${props.taskId}/conversation/entries/${encodeURIComponent(node.id)}`, { signal: request.signal });
    if (request.signal.aborted || epoch !== currentEpoch || !open.value) return;
    // An active answer may append entries between loading the list and detail.
    // Do not combine two revisions for a label or branch action.
    if (value.version !== version.value) { clearSelection(); error.value = '会话历史已变化，请刷新后重新选择'; return; }
    detail.value = value; label.value = value.label;
  } catch (e) { if (!request.signal.aborted && epoch === currentEpoch) error.value = (e as Error).message; }
  finally { if (detailRequest === request) detailLoading.value = false; }
}
async function refresh(keepSelection = true) {
  const id = keepSelection ? selected.value?.id : undefined; clearSelection(); notice.value = '';
  if (await load()) { const node = nodes.value.find(item => item.id === id); if (node) await choose(node); }
}
watch(open, value => {
  cancel(); error.value = ''; notice.value = ''; nodes.value = []; branches.value = [];
  query.value = ''; scope.value = 'all'; version.value = null; nextOffset.value = null; total.value = 0; totalEntries.value = 0;
  if (value) void load();
});
watch(() => props.taskId, () => { cancel(); open.value = false; });
watch([query, scope], () => {
  if (!open.value) return; listRequest?.abort(); clearSelection(); clearTimeout(timer); notice.value = '';
  loading.value = true;
  timer = setTimeout(() => { void load(); }, 180);
});
watch(label, () => { labelKey = crypto.randomUUID(); notice.value = ''; });
watch(prompt, () => { forkKey = crypto.randomUUID(); });
onBeforeUnmount(cancel);
async function saveLabel() {
  if (locked.value || !detail.value || label.value.trim() === detail.value.label) return;
  const currentEpoch = epoch, taskId = props.taskId;
  const value = { entryId: detail.value.id, version: detail.value.version, label: label.value.trim(), idempotencyKey: labelKey };
  busy.value = true; error.value = ''; notice.value = '';
  try {
    await post(`/tasks/${taskId}/conversation/label`, value);
    if (epoch !== currentEpoch || !open.value) return;
    await refresh(); if (epoch === currentEpoch) notice.value = value.label ? '标签已保存' : '标签已移除';
  } catch (e) { if (epoch === currentEpoch) error.value = (e as Error).message; }
  finally { if (epoch === currentEpoch) busy.value = false; }
}
function editFork() {
  if (locked.value || !detail.value?.fork) return;
  prompt.value = detail.value.fork.role === 'user' ? detail.value.fork.content : ''; editing.value = true; forkKey = crypto.randomUUID();
}
async function fork() {
  if (locked.value || !selected.value || !detail.value?.fork || !prompt.value.trim()) return;
  const currentEpoch = epoch, taskId = props.taskId;
  const value = { entryId: selected.value.id, prompt: prompt.value.trim(), idempotencyKey: forkKey };
  busy.value = true; error.value = '';
  try {
    const task = await post<Task>(`/tasks/${taskId}/conversation/fork`, value); zelos.upsertTask(task);
    if (epoch !== currentEpoch || !open.value) return;
    open.value = false; await router.push(`/task/${task.id}`);
  } catch (e) { if (epoch === currentEpoch) error.value = (e as Error).message; }
  finally { if (epoch === currentEpoch) busy.value = false; }
}
function rowKey(event: KeyboardEvent) {
  if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
  const buttons = [...(event.currentTarget as HTMLElement).parentElement!.querySelectorAll<HTMLButtonElement>('.branch-node')];
  const index = buttons.indexOf(event.currentTarget as HTMLButtonElement);
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : index + (event.key === 'ArrowDown' ? 1 : -1);
  buttons[Math.max(0, Math.min(next, buttons.length - 1))]?.focus(); event.preventDefault();
}
function icon(node: Node) {
  if (node.label) return 'Bookmark';
  if (node.type === 'compaction' || node.type === 'branch_summary' || node.role === 'branchSummary' || node.role === 'compactionSummary') return 'Layers';
  return ({ user: 'User', assistant: 'Sparkles', toolResult: 'Wrench', bashExecution: 'Terminal' } as Record<string, string>)[node.role || ''] || 'GitCommitHorizontal';
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="branch-dialog" :class="{ 'has-selection': !!selected }">
      <DialogHeader>
        <DialogTitle>会话历史与分支</DialogTitle>
        <DialogDescription>查看完整记录，标记重要节点，切换到历史位置或创建新分支。</DialogDescription>
      </DialogHeader>
      <div class="branch-toolbar">
        <label class="branch-search"><Icon name="Search" :size="15" /><input v-model="query" aria-label="搜索会话节点" placeholder="搜索内容或标签" maxlength="200" :disabled="busy" /></label>
        <button class="icon-button" aria-label="刷新会话树" :disabled="loading || busy" @click="refresh()"><Icon name="RefreshCw" :size="15" :class="{ spinning: loading }" /></button>
      </div>
      <div class="branch-filters" aria-label="筛选会话节点">
        <button v-for="filter in [{ value: 'all', label: '全部' }, { value: 'current', label: '当前分支' }, { value: 'labels', label: '已标记' }]" :key="filter.value" :aria-pressed="scope === filter.value" :disabled="busy" @click="scope = filter.value">{{ filter.label }}</button>
        <span>{{ total }} / {{ totalEntries }} 个节点</span>
      </div>
      <div class="branch-history" aria-label="会话节点" :aria-busy="loading">
        <p v-if="loading && !nodes.length" class="branch-empty" role="status">正在读取会话历史…</p>
        <p v-else-if="!nodes.length" class="branch-empty">{{ totalEntries ? '没有匹配的节点' : '完成一次模型回复后，可以在这里查看会话树。' }}</p>
        <button v-for="node in nodes" :key="node.id" class="branch-node" :class="{ selected: selected?.id === node.id, inactive: !node.active, failed: node.error }" :style="{ '--branch-depth': Math.min(node.depth, 8) }" :data-entry-id="node.id" :aria-pressed="selected?.id === node.id" :disabled="busy || loading" @click="choose(node)" @keydown="rowKey">
          <span class="branch-symbol"><Icon :name="icon(node)" :size="15" /></span>
          <span class="branch-copy"><span class="branch-heading"><b>{{ node.title }}</b><small v-if="node.current" class="current-leaf">当前位置</small><small v-if="node.error" class="branch-error">未完成</small><small v-if="node.children > 1"><Icon name="GitBranch" :size="11" />{{ node.children }}</small></span><span class="branch-preview">{{ node.content || '无文字内容' }}</span><span v-if="node.label" class="branch-label"><Icon name="Bookmark" :size="11" />{{ node.label }}</span></span>
          <Icon class="branch-chevron" name="ChevronRight" :size="14" />
        </button>
        <button v-if="nextOffset !== null" class="branch-more" :disabled="loading || busy" @click="load(true)">{{ loading ? '正在加载…' : `加载更多 · 已显示 ${nodes.length} / ${total}` }}</button>
      </div>
      <section v-if="selected" class="branch-detail" aria-label="节点详情">
        <header><b>{{ selected.title }}</b><time>{{ formatDate(selected.timestamp) }}</time><button class="icon-button" aria-label="关闭节点详情" :disabled="busy" @click="clearSelection"><Icon name="X" :size="14" /></button></header>
        <p v-if="detailLoading" class="muted" role="status">正在读取节点…</p>
        <template v-else-if="detail">
          <pre class="branch-content">{{ detail.content.text || '无文字内容' }}</pre>
          <p v-if="detail.content.truncated" class="branch-hint">显示前 {{ detail.content.text.length.toLocaleString() }} 字符，共 {{ detail.content.totalCharacters.toLocaleString() }} 字符。工具的完整结果可在消息流中查看。</p>
          <form class="branch-label-form" @submit.prevent="saveLabel"><Icon name="Bookmark" :size="15" /><input v-model="label" aria-label="节点标签" placeholder="添加标签，留空可移除" maxlength="80" :disabled="locked" /><Button type="submit" variant="outline" size="sm" :disabled="locked || label.trim() === detail.label">保存标签</Button></form>
          <Button v-if="detail.fork && !editing" class="branch-fork-action" variant="outline" size="sm" :disabled="locked" @click="editFork"><Icon name="GitBranch" :size="14" />{{ detail.fork.role === 'user' ? '编辑并创建分支' : '从此处创建分支' }}</Button>
          <form v-if="editing" class="branch-editor" @submit.prevent="fork">
            <label for="branch-prompt">{{ detail.fork?.role === 'user' ? '修改这条消息' : '新分支的下一条要求' }}</label>
            <textarea id="branch-prompt" v-model="prompt" rows="3" maxlength="256000" :disabled="locked" />
            <p class="branch-hint">原对话会保留；新分支共用工作目录，文件和外部操作不会回滚。</p>
            <div><Button variant="outline" type="button" :disabled="busy" @click="editing = false">取消</Button><Button type="submit" :disabled="locked || !prompt.trim()">{{ busy ? '正在创建…' : '创建分支并执行' }}</Button></div>
          </form>
        </template>
      </section>
      <ConversationNavigation :task-id="taskId" :node="detail ? selected : null" :version="detail?.version" :disabled="locked" :operation="operation" @changed="emit('changed')" @completed="open = false; emit('navigated')" />
      <p v-if="notice" class="branch-notice" role="status"><Icon name="Check" :size="14" />{{ notice }}</p>
      <p v-if="error" class="form-error" role="alert">{{ error }}</p>
      <p v-if="running" class="branch-hint">当前会话正在处理，可以浏览历史；修改标签和切换或创建分支需等待处理结束。</p>
      <div v-if="branches.length" class="related-branches"><span>关联对话</span><RouterLink v-for="branch in branches" :key="branch.id" :to="`/task/${branch.id === taskId ? branch.source_id : branch.id}`" @click="open = false"><Icon name="GitBranch" :size="12" />{{ branch.id === taskId ? '查看来源对话' : branch.title }}</RouterLink></div>
    </DialogContent>
  </Dialog>
</template>

<style scoped>
:global(.branch-dialog) { display: flex; flex-direction: column; max-width: min(760px, calc(100% - 24px)) !important; max-height: 90dvh; overflow: hidden; gap: 12px !important; }
:global(.branch-dialog > [data-slot=dialog-header]) { flex-shrink: 0; padding-right: 24px; }
.branch-toolbar, .branch-filters, .branch-notice, .branch-hint, .related-branches { flex-shrink: 0; }
.branch-toolbar { display: flex; align-items: center; gap: 8px; }
.branch-search { display: flex; align-items: center; gap: 8px; min-width: 0; flex: 1; padding: 8px 10px; border: 1px solid var(--z-border-strong); border-radius: 8px; background: var(--wb-surface); color: var(--wb-tertiary); transition: border-color 130ms ease, box-shadow 130ms ease; }
.branch-search input, .branch-label-form input { min-width: 0; flex: 1; width: 100%; outline: none; background: transparent; color: var(--wb-text); font-size: 12px; }
.branch-search:focus-within, .branch-label-form:focus-within { border-color: var(--z-focus-line); box-shadow: 0 0 0 3px var(--z-focus-ring); }
.branch-filters { display: flex; align-items: center; gap: 4px; font-size: 11px; }
.branch-filters button { padding: 5px 10px; border-radius: 6px; color: var(--wb-secondary); border: 1px solid transparent; transition: all 120ms ease; }
.branch-filters button[aria-pressed=true] { background: var(--wb-panel); border-color: var(--wb-line); color: var(--wb-text); font-weight: 600; }
.branch-filters > span { margin-left: auto; color: var(--wb-tertiary); font-variant-numeric: tabular-nums; }
.branch-history { flex: 1 1 auto; max-height: 36dvh; min-height: 70px; overflow: auto; overscroll-behavior: contain; border: 1px solid var(--wb-line); border-radius: 10px; background: var(--wb-surface); padding: 4px; }
.branch-node { position: relative; display: grid; grid-template-columns: 20px minmax(0, 1fr) 14px; gap: 8px; width: 100%; text-align: left; padding: 9px 8px 9px calc(8px + var(--branch-depth) * 12px); border-radius: 7px; font-size: 12px; align-items: start; transition: background-color 120ms ease; }
.branch-node:hover, .branch-node.selected { background: var(--wb-hover); }
.branch-node:focus-visible { outline: 2px solid var(--z-focus-line); outline-offset: -2px; }
.branch-symbol { color: var(--wb-secondary); margin-top: 2px; }
.branch-node.selected .branch-symbol { color: var(--wb-text); }
.branch-node.inactive .branch-symbol { color: var(--wb-tertiary); }
.branch-copy { display: grid; gap: 3px; min-width: 0; }
.branch-heading { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; min-width: 0; }
.branch-heading b { font-size: 12px; font-weight: 550; overflow-wrap: anywhere; }
.branch-heading small { display: inline-flex; align-items: center; gap: 3px; font-size: 10px; color: var(--wb-tertiary); }
.branch-heading .current-leaf { padding: 1px 6px; border-radius: 4px; background: var(--wb-primary); color: var(--wb-canvas); font-weight: 500; }
.branch-heading .branch-error { padding: 1px 6px; border-radius: 4px; background: var(--z-danger-soft); color: var(--z-danger); }
.branch-preview { white-space: pre-wrap; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; line-height: 1.55; color: var(--wb-secondary); font-size: 11px; }
.branch-label { display: flex; align-items: center; gap: 4px; font-size: 10px; color: var(--wb-secondary); overflow-wrap: anywhere; }
.branch-chevron { margin-top: 3px; visibility: hidden; color: var(--wb-tertiary); }
.branch-node:hover .branch-chevron, .branch-node:focus-visible .branch-chevron, .branch-node.selected .branch-chevron { visibility: visible; }
.branch-more { display: block; width: 100%; padding: 10px; font-size: 11px; color: var(--wb-secondary); text-decoration: underline; text-underline-offset: 3px; }
.branch-empty { padding: 20px 10px; text-align: center; color: var(--wb-tertiary); font-size: 12px; }
.branch-detail { display: grid; flex: 0 1 auto; min-width: 0; min-height: 0; overflow: auto; overscroll-behavior: contain; gap: 10px; border-top: 1px solid var(--wb-line); padding-top: 10px; }
.branch-detail > header { display: flex; align-items: center; gap: 8px; font-size: 12px; }
.branch-detail > header b { min-width: 0; overflow-wrap: anywhere; }
.branch-detail time { margin-left: auto; flex-shrink: 0; color: var(--wb-tertiary); font-size: 10px; }
.branch-content { max-height: 22dvh; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; font-size: 12px; line-height: 1.7; font-family: inherit; padding: 10px; border-radius: 8px; background: var(--wb-hover); margin: 0; }
.branch-label-form { display: flex; align-items: center; gap: 8px; border: 1px solid var(--wb-line); border-radius: 8px; padding: 5px 5px 5px 10px; color: var(--wb-tertiary); }
.branch-label-form button { flex-shrink: 0; }
.branch-fork-action { justify-self: start; }
.branch-editor { display: grid; min-width: 0; gap: 8px; font-size: 12px; }
.branch-editor textarea { width: 100%; padding: 10px; border: 1px solid var(--wb-line); border-radius: 8px; background: var(--wb-surface); line-height: 1.6; resize: vertical; }
.branch-editor > div { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 8px; }
.branch-hint { color: var(--wb-tertiary); font-size: 11px; line-height: 1.6; margin: 0; }
.branch-notice { display: flex; gap: 5px; align-items: center; font-size: 12px; color: var(--wb-secondary); margin: 0; }
.related-branches { display: flex; flex-wrap: wrap; gap: 8px; font-size: 11px; color: var(--wb-tertiary); }
.related-branches a { display: inline-flex; align-items: center; gap: 5px; color: var(--wb-text); text-decoration: underline; text-underline-offset: 3px; overflow-wrap: anywhere; }
button:disabled { opacity: .5; cursor: default; }
@media (max-width: 480px) { .branch-node { padding-left: calc(7px + var(--branch-depth) * 5px); gap: 5px; } .branch-filters button { padding-inline: 7px; } .branch-detail > header { flex-wrap: wrap; } }
@media (max-width: 480px) { :global(.branch-dialog.has-selection .branch-history) { max-height: 18dvh; } }
</style>
