<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { api } from '@/lib/api';
import { useZelos } from '@/stores/zelos';
type Resources = { prompts: { name: string; description: string; argumentHint?: string }[] };
const props = defineProps<{ taskId?: string; workspaceId?: string | null; query: string; disabled?: boolean }>();
const emit = defineEmits<{ select: [text: string] }>();
const zelos = useZelos(), loading = ref(false), error = ref(''), value = ref<Resources | null>(null);
let generation = 0;
const slash = computed(() => /^\/[^\s]*$/.test(props.query));
const matches = computed(() => (value.value?.prompts || []).filter(item => item.name.toLowerCase().includes(props.query.slice(1).toLowerCase())).slice(0, 8));
async function load() {
  const current = ++generation; loading.value = true; error.value = '';
  try {
    const path = props.taskId ? '/tasks/' + props.taskId + '/resources' : props.workspaceId ? '/workspaces/' + props.workspaceId + '/resources' : '';
    const result = path ? await api<Resources | null>(path) : null;
    if (current === generation) value.value = result;
  } catch(e) { if (current === generation) error.value = (e as Error).message; }
  finally { if (current === generation) loading.value = false; }
}
watch(() => [props.taskId, props.workspaceId, zelos.user?.id], () => { generation++; value.value = null; error.value = ''; loading.value = false; });
watch(() => [slash.value, props.taskId, props.workspaceId, props.disabled, zelos.user?.id], () => {
  if (slash.value && !props.disabled && !value.value && !loading.value && zelos.authenticated) void load();
}, { immediate: true });
onBeforeUnmount(() => { generation++; });
</script>
<template>
  <div v-if="slash && !disabled && zelos.authenticated" class="resource-commands">
    <div class="slash-commands" aria-label="工作空间指令">
      <p v-if="loading">正在加载指令…</p>
      <p v-else-if="error" role="alert">{{ error }} <button type="button" @click="load">重试</button></p>
      <button v-for="item in matches" :key="item.name" type="button" @click="emit('select', '/' + item.name + ' ')"><b>/{{ item.name }}</b><span>{{ item.argumentHint || item.description }}</span></button>
      <p v-if="!loading && !error && !matches.length">没有匹配的指令。</p>
    </div>
  </div>
</template>
<style scoped>
.resource-commands { position: relative; }
.slash-commands { position: absolute; bottom: 32px; left: 0; width: min(440px,80vw); z-index: 15; padding: 6px; border: 1px solid var(--wb-line); background: var(--wb-surface); box-shadow: 0 8px 30px #00000012; border-radius: 12px; }
.slash-commands > button { display: flex; align-items: center; gap: 12px; text-align: left; width: 100%; padding: 10px; border-radius: 7px; }
.slash-commands > button:hover { background: var(--wb-panel); }
.slash-commands b { font-size: 12px; white-space: nowrap; }
.slash-commands span { font-size: 11px; color: var(--wb-tertiary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.slash-commands p { font-size: 12px; padding: 10px; line-height: 1.6; color: var(--wb-tertiary); }
</style>
