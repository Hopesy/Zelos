<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { api } from '@/lib/api';
import MessageAttachments from './MessageAttachments.vue';
import type { InputAttachment } from '@/lib/input-attachments';
type Input = { key: string; prompt: string; mode: 'steer' | 'followUp'; version: number; status: 'pending' | 'delivered' | 'cancelled'; files?: InputAttachment[]; error?: string };
const props = defineProps<{ taskId: string; refreshKey?: string | number; readOnly?: boolean; showHistory?:boolean }>(), emit = defineEmits<{ changed: [] }>();
const items = ref<Input[]>([]), error = ref(''), loading = ref(false), busy = ref(false), open = ref(false), selected = ref<Input>(), prompt = ref(''), mode = ref<'steer' | 'followUp'>('steer'), editingError = ref('');
let generation = 0, scope = 0;
const pending = computed(() => items.value.filter(item => item.status === 'pending'));
async function load() {
  const current = ++generation; loading.value = true;
  try { const result = await api<{items:Input[]}>(`/tasks/${props.taskId}/inputs`); if (current === generation) items.value = result.items; }
  catch(e) { if (current === generation) error.value = (e as Error).message; }
  finally { if (current === generation) loading.value = false; }
}
watch(() => props.taskId, () => { generation++; scope++; items.value = []; open.value = false; busy.value = false; error.value = ''; });
watch(() => [props.taskId,props.refreshKey], () => { void load(); }, {immediate:true});
onBeforeUnmount(() => { generation++; scope++; });
function edit(item: Input) { selected.value = {...item}; prompt.value = item.prompt; mode.value = item.mode; editingError.value = ''; open.value = true; }
async function save(item: Input, cancel = false) {
  if (props.readOnly || busy.value) return;
  const id = props.taskId, current = scope; busy.value = true; error.value = ''; editingError.value = '';
  try {
    await api(`/tasks/${id}/inputs/${item.key}`, {method:cancel ? 'DELETE' : 'PATCH', body:JSON.stringify({version:item.version,...(cancel ? {} : {prompt:prompt.value.trim(),mode:mode.value})})});
    if (current !== scope) return; open.value = false; await load(); if (current === scope) emit('changed');
  } catch(e) { if (current === scope) { if (cancel) error.value = (e as Error).message; else editingError.value = (e as Error).message; await load(); } }
  finally { if (current === scope) busy.value = false; }
}
</script>
<template>
  <section v-if="(showHistory ? items.length : pending.length) || error" class="input-queue" aria-label="补充指令队列">
    <details :open="pending.length > 0"><summary><Icon name="ListFilter" :size="14" /><b>补充要求</b><span>{{ pending.length ? `${pending.length} 条待处理` : '查看投递记录' }}</span></summary>
      <p class="queue-hint">仅尚未交给模型的要求可以修改或撤回；补充要求不会中断正在执行的工具。</p>
      <article v-for="item in (showHistory ? items : pending)" :key="item.key" :class="{cancelled:item.status === 'cancelled'}"><div class="queue-meta"><span>{{ item.mode === 'steer' ? '当前任务' : '后续任务' }}</span><span>{{ item.status === 'pending' ? '待处理' : item.status === 'delivered' ? '已处理' : '已撤回' }}</span></div><p>{{ item.prompt }}</p><MessageAttachments :files="item.files" /><p v-if="item.error" class="form-error" role="alert">{{ item.error }}</p><div v-if="item.status === 'pending' && !readOnly" class="queue-actions"><button type="button" :disabled="busy" @click="edit(item)"><Icon name="Pencil" :size="12" />编辑</button><button type="button" :disabled="busy" @click="save(item,true)"><Icon name="X" :size="12" />撤回</button></div></article>
    </details><p v-if="error" class="form-error" role="alert">{{ error }} <button :disabled="loading" @click="error = ''; load()">刷新队列</button></p>
    <Modal v-model:open="open" title="编辑待处理要求" description="如果模型已经取走这条指令，修改会被拒绝。此处修改不会撤销已经执行的操作。"><form class="queue-form" @submit.prevent="selected && save(selected)"><label>补充要求<textarea v-model="prompt" rows="5" maxlength="256000" :disabled="busy" required /></label><MessageAttachments :files="selected?.files" /><p v-if="editingError" class="form-error" role="alert">{{ editingError }}</p><div class="modal-actions"><Button type="button" variant="outline" :disabled="busy" @click="open = false">取消</Button><Button type="submit" :disabled="busy || !prompt.trim()">{{ busy ? '正在保存…' : '保存修改' }}</Button></div></form></Modal>
  </section>
</template>
<style scoped>
.input-queue{margin:16px 0;padding:14px 16px;border:1px solid var(--wb-line);border-radius:12px;background:var(--wb-panel)}summary{display:flex;gap:8px;align-items:center;cursor:pointer;font-size:12px}summary b{font-weight:500}summary span{margin-left:auto;color:var(--wb-tertiary);font-size:11px}.queue-hint{font-size:11px;color:var(--wb-tertiary);line-height:1.8;margin-top:10px}article{padding-top:12px;margin-top:12px;border-top:1px solid var(--wb-line)}.queue-meta{display:flex;justify-content:space-between;gap:12px;font-size:10px;color:var(--wb-tertiary)}article p{font-size:12px;line-height:1.8;margin-top:6px;white-space:pre-wrap;overflow-wrap:anywhere;max-height:160px;overflow:auto}.cancelled p{color:var(--wb-tertiary)}.queue-actions{display:flex;justify-content:flex-end;gap:16px;margin-top:8px}.queue-actions button{display:flex;align-items:center;gap:5px;font-size:11px;color:var(--wb-secondary)}.queue-form{display:grid;gap:16px}.queue-form label{display:grid;gap:8px;font-size:12px}.queue-form textarea{background:var(--wb-surface);color:var(--wb-text);border:1px solid var(--wb-line);border-radius:8px;padding:10px;line-height:1.7}.queue-form textarea{resize:vertical}.form-error{font-size:12px;line-height:1.7}.form-error button{text-decoration:underline}button:disabled{opacity:.5}button:focus-visible,textarea:focus-visible{outline:2px solid var(--wb-brand);outline-offset:2px}
</style>
