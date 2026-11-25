<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { api } from '@/lib/api';
import MessageAttachments from './MessageAttachments.vue';
import type { QueuedInput } from '@/lib/conversation-feedback';

const props = defineProps<{ taskId: string; refreshKey?: string | number; readOnly?: boolean; showHistory?: boolean; submission?: QueuedInput }>();
const emit = defineEmits<{ changed: []; acknowledged: [key: string] }>();
const items = ref<QueuedInput[]>([]), error = ref(''), loading = ref(false), busy = ref(false);
const open = ref(false), expanded = ref(false), selected = ref<QueuedInput>(), prompt = ref('');
const mode = ref<'steer' | 'followUp'>('steer'), editingError = ref('');
let generation = 0, scope = 0;
const merged = computed(() => props.submission && !items.value.some(item => item.key === props.submission!.key)
  ? [...items.value, props.submission] : items.value);
const pending = computed(() => merged.value.filter(item => ['pending', 'sending'].includes(item.status)));
const visible = computed(() => props.showHistory ? merged.value : expanded.value ? pending.value : pending.value.slice(0, 2));
const editable = computed(() => selected.value?.status === 'pending' && !props.readOnly);
function status(item: QueuedInput) {
  if (item.error) return '需要重试';
  return item.status === 'sending' ? '正在发送' : item.status === 'delivered' ? '已送达' : item.status === 'cancelled' ? '已撤回'
    : item.mode === 'steer' ? '等待接收' : '排队中';
}
async function load() {
  const current = ++generation; loading.value = true;
  try {
    const result = await api<{ items: QueuedInput[] }>(`/tasks/${props.taskId}/inputs`);
    if (current !== generation) return;
    items.value = result.items; error.value = '';
    if (props.submission && result.items.some(item => item.key === props.submission!.key)) emit('acknowledged', props.submission.key);
    if (selected.value) {
      const latest = result.items.find(item => item.key === selected.value!.key);
      if (latest && latest.status !== 'pending') selected.value = latest;
    }
  } catch (e) { if (current === generation) error.value = (e as Error).message; }
  finally { if (current === generation) loading.value = false; }
}
watch(() => props.taskId, () => { generation++; scope++; items.value = []; open.value = false; expanded.value = false; busy.value = false; error.value = ''; });
watch(() => [props.taskId, props.refreshKey, props.submission?.key, props.submission?.status], () => { void load(); }, { immediate: true });
onBeforeUnmount(() => { generation++; scope++; });
function edit(item: QueuedInput) {
  selected.value = { ...item }; prompt.value = item.prompt; mode.value = item.mode; editingError.value = ''; open.value = true;
}
async function save(item: QueuedInput, action: 'edit' | 'cancel' | 'switch' = 'edit') {
  if (props.readOnly || busy.value || item.status !== 'pending') return;
  const id = props.taskId, current = scope; busy.value = true; error.value = ''; editingError.value = '';
  try {
    const value = action === 'switch' ? { prompt: item.prompt, mode: item.mode === 'steer' ? 'followUp' : 'steer' }
      : { prompt: prompt.value.trim(), mode: mode.value };
    await api(`/tasks/${id}/inputs/${item.key}`, { method: action === 'cancel' ? 'DELETE' : 'PATCH',
      body: JSON.stringify({ version: item.version, ...(action === 'cancel' ? {} : value) }) });
    if (current !== scope) return;
    open.value = false; await load(); if (current === scope) emit('changed');
  } catch (e) {
    if (current === scope) {
      const message = (e as Error).message;
      await load();
      if (current === scope) { if (action === 'edit') editingError.value = message; else error.value = message; }
    }
  } finally { if (current === scope) busy.value = false; }
}
</script>

<template>
  <section v-if="visible.length || error" class="input-queue" :class="{ 'queue-history': showHistory }" aria-label="补充指令队列">
    <div class="queue-list" :class="{ expanded: expanded || showHistory }">
      <article v-for="item in visible" :key="item.key" class="queue-item" :class="{ cancelled: item.status === 'cancelled', 'has-error': item.error }">
        <Icon :name="item.error ? 'CircleAlert' : item.status === 'delivered' ? 'Check' : item.status === 'sending' ? 'LoaderCircle' : item.mode === 'steer' ? 'ArrowRight' : 'Clock'" :size="14" :class="{ spinning: item.status === 'sending' }" />
        <span class="queue-status" :title="item.error || (item.mode === 'steer' ? '在当前执行中补充' : '当前回复结束后执行')">{{ status(item) }}</span>
        <button type="button" class="queue-preview" :title="item.prompt" aria-label="查看补充消息" @click="edit(item)">{{ item.prompt }}</button>
        <span v-if="item.files?.length" class="queue-files" :title="`${item.files.length} 个附件`"><Icon name="Paperclip" :size="12" />{{ item.files.length }}</span>
        <div v-if="item.status === 'pending' && !readOnly" class="queue-actions">
          <button type="button" :disabled="busy" :title="item.mode === 'followUp' ? '改为补充当前执行' : '改为下一轮执行'" :aria-label="item.mode === 'followUp' ? '补充当前执行' : '排到下一轮'" @click="save(item, 'switch')"><Icon :name="item.mode === 'followUp' ? 'ArrowUp' : 'Clock'" :size="14" /></button>
          <button type="button" :disabled="busy" title="编辑" aria-label="编辑补充消息" @click="edit(item)"><Icon name="Pencil" :size="13" /></button>
          <button type="button" :disabled="busy" title="撤回" aria-label="撤回补充消息" @click="save(item, 'cancel')"><Icon name="X" :size="14" /></button>
        </div>
      </article>
    </div>
    <button v-if="!showHistory && pending.length > 2" type="button" class="queue-more" :aria-expanded="expanded" @click="expanded = !expanded"><Icon name="ChevronDown" :size="12" :style="expanded ? 'transform:rotate(180deg)' : undefined" />{{ expanded ? '收起' : `另有 ${pending.length - 2} 条` }}</button>
    <p v-if="error" class="form-error" role="alert">{{ error }} <button :disabled="loading" @click="load">刷新</button></p>
    <Modal v-model:open="open" :title="editable ? '编辑补充消息' : '补充消息'">
      <form class="queue-form" @submit.prevent="selected && save(selected)">
        <label>消息内容<textarea v-model="prompt" rows="5" maxlength="256000" :readonly="!editable" :disabled="busy" required /></label>
        <div v-if="editable" class="queue-modes" aria-label="投递时机">
          <button type="button" :aria-pressed="mode === 'steer'" :disabled="busy" @click="mode = 'steer'">补充当前执行</button>
          <button type="button" :aria-pressed="mode === 'followUp'" :disabled="busy" @click="mode = 'followUp'">排到下一轮</button>
        </div>
        <p class="queue-hint">{{ editable ? mode === 'steer' ? '当前步骤结束后接收这条补充。' : '当前回复结束后自动开始。' : selected ? status(selected) : '' }}</p>
        <MessageAttachments :files="selected?.files" />
        <p v-if="editingError" class="form-error" role="alert">{{ editingError }}</p>
        <div class="modal-actions"><Button type="button" variant="outline" :disabled="busy" @click="open = false">{{ editable ? '取消' : '关闭' }}</Button><Button v-if="editable" type="submit" :disabled="busy || !prompt.trim()">{{ busy ? '正在保存…' : '保存修改' }}</Button></div>
      </form>
    </Modal>
  </section>
</template>

<style scoped>
.input-queue{margin:0 4px 8px;padding:4px 9px;border:1px solid var(--z-border-strong);border-radius:12px;background:var(--wb-surface);box-shadow:0 1px 2px rgba(0,0,0,.03);min-width:0}
.queue-list.expanded{max-height:152px;overflow-y:auto;overscroll-behavior:contain}.queue-history .queue-list{max-height:55vh}
.queue-item{display:flex;align-items:center;gap:8px;min-height:33px;color:var(--wb-secondary);font-size:12px;min-width:0}
.queue-item+.queue-item{border-top:1px solid var(--wb-line)}.queue-item>svg{flex:none;color:var(--wb-tertiary)}
.queue-status{flex:none;padding:1px 6px;border-radius:5px;border:1px solid var(--wb-line);background:var(--wb-panel);font-size:10.5px;color:var(--wb-secondary)}.has-error .queue-status{color:var(--z-caution);border-color:color-mix(in srgb,var(--z-caution) 30%,transparent);background:var(--z-caution-soft)}
.queue-preview{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:left;line-height:28px;color:var(--wb-text)}.queue-preview:hover{text-decoration:underline}
.queue-files{display:flex;align-items:center;gap:2px;color:var(--wb-tertiary);font-size:10px;flex:none;font-variant-numeric:tabular-nums}
.queue-actions{display:flex;gap:2px;flex:none}.queue-actions button{display:grid;place-items:center;width:25px;height:25px;border-radius:6px;color:var(--wb-secondary);transition:background-color 120ms ease,color 120ms ease}
.queue-actions button:hover:not(:disabled){background:var(--wb-hover);color:var(--wb-text)}.queue-more{display:flex;gap:4px;align-items:center;font-size:11px;color:var(--wb-tertiary);padding:3px 0 5px}
.cancelled{opacity:.65}.queue-form{display:grid;gap:12px}.queue-form label{display:grid;gap:8px;font-size:12px}.queue-form textarea{background:var(--wb-surface);color:var(--wb-text);border:1px solid var(--z-border-strong);border-radius:8px;padding:10px;line-height:1.7;max-height:min(200px,30dvh);overflow:auto;resize:none}
.queue-modes{display:flex;gap:6px}.queue-modes button{font-size:12px;padding:6px 11px;border-radius:7px;border:1px solid var(--wb-line);color:var(--wb-secondary);transition:all 120ms ease}.queue-modes button[aria-pressed=true]{background:var(--wb-primary);color:var(--wb-canvas);border-color:var(--wb-primary);font-weight:500}
.queue-hint{font-size:11px;color:var(--wb-tertiary)}.form-error{font-size:11px;line-height:1.6;padding:4px 0;overflow-wrap:anywhere}.form-error button{text-decoration:underline}button:disabled{opacity:.5}button:focus-visible,textarea:focus-visible{outline:2px solid var(--z-focus-line);outline-offset:2px}.spinning{animation:queue-spin 1s linear infinite}@keyframes queue-spin{to{transform:rotate(360deg)}}@media(prefers-reduced-motion:reduce){.spinning{animation:none}}
</style>
