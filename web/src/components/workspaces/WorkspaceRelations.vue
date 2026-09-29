<script setup lang="ts">
import { ref, watch, onBeforeUnmount } from 'vue';
import { useZelos, type Workspace } from '@/stores/zelos';
import { api, statusLabel } from '@/lib/api';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
const props = defineProps<{ workspace: Workspace | null }>();
const emit = defineEmits<{ close: [] }>();
const zelos = useZelos();
type Related = { tasks: {id:string;title:string;status:string}[]; schedules: {id:string;name:string;enabled:boolean;last_error?:string}[]; jobs:{id:string;kind:string;status:string}[] };
const data = ref<Related>(), error = ref(''), loading = ref(false); let epoch = 0;
watch([() => props.workspace?.id, () => zelos.user?.id], async () => {
  const current = ++epoch; data.value = undefined; error.value = ''; loading.value = false;
  if (!props.workspace || !zelos.authenticated) return;
  loading.value = true;
  try { const value = await api<Related>(`/workspaces/${props.workspace.id}/related`); if (current === epoch) data.value = value; }
  catch (e) { if (current === epoch) error.value = (e as Error).message; }
  finally { if (current === epoch) loading.value = false; }
}, { immediate: true });
onBeforeUnmount(() => { epoch++; });
</script>
<template>
  <Dialog :open="!!workspace" @update:open="value => { if (!value) emit('close'); }"><DialogContent class="space-related"><DialogHeader><DialogTitle>{{ workspace?.name }} · 关联工作</DialogTitle><DialogDescription>历史任务和成果保留在原位置。正在执行或排队的工作结束后，才能归档或移入回收站。</DialogDescription></DialogHeader><p v-if="loading" role="status">正在读取关联记录…</p><p v-if="error" role="alert" class="form-error">{{ error }}</p><div v-if="data" class="related-scroll"><section><h3>最近任务 <small>最多显示 30 条，进行中的任务优先</small></h3><p v-if="!data.tasks.length" class="empty">还没有关联任务</p><RouterLink v-for="task in data.tasks" :key="task.id" :to="'/task/'+task.id" @click="emit('close')"><span>{{ task.title }}</span><small>{{ statusLabel(task.status) }}</small><Icon name="ChevronRight" :size="13" /></RouterLink></section><section><h3>定时任务</h3><p v-if="!data.schedules.length" class="empty">还没有关联定时任务</p><RouterLink v-for="schedule in data.schedules" :key="schedule.id" to="/schedules" @click="emit('close')"><span>{{ schedule.name }}<small v-if="schedule.last_error" class="schedule-error">{{ schedule.last_error }}</small></span><small>{{ schedule.enabled ? '已启用' : '已暂停' }}</small><Icon name="ChevronRight" :size="13" /></RouterLink></section><section v-if="data.jobs.length"><h3>进行中的工具作业</h3><RouterLink v-for="job in data.jobs" :key="job.id" :to="{path:'/tools',query:{kind:job.kind}}" @click="emit('close')"><span>{{ job.kind }}</span><small>{{ statusLabel(job.status) }}</small><Icon name="ChevronRight" :size="13" /></RouterLink></section></div></DialogContent></Dialog>
</template>
<style scoped>
.related-scroll{max-height:55vh;overflow:auto}section+section{margin-top:22px}h3{font-size:13px;font-weight:550;margin:4px 0 10px}h3 small{font-size:10px;font-weight:400;color:var(--wb-tertiary);margin-left:8px}a{display:flex;gap:12px;align-items:center;padding:12px 0;border-bottom:1px solid var(--wb-line);font-size:12px}a>span{flex:1;min-width:0;overflow-wrap:anywhere}a>small{white-space:nowrap}small,.empty{color:var(--wb-tertiary);font-size:11px}.schedule-error{display:block;margin-top:4px}.empty{padding:14px 0}
</style>
