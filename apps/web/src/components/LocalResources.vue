<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount, watch } from 'vue';
import { useZelos } from '@/stores/zelos';
const props = defineProps<{ kind: 'skill' | 'mcp' }>(), emit = defineEmits<{ select: [value: any] }>();
const bridge = window.zelosDesktop?.resources, zelos = useZelos();
const items = ref<any[]>([]), errors = ref<{ path: string; message: string }[]>([]), error = ref(''), busy = ref(''), query = ref('');
let epoch = 0;
watch(() => zelos.user?.id, () => { epoch++; busy.value = ''; error.value = ''; });
onBeforeUnmount(() => epoch++);
async function load() {
  if (!bridge || busy.value) return;
  const current = epoch; busy.value = 'scan'; error.value = '';
  try { const result = await bridge.list(); if (current === epoch) { items.value = result.items.filter(item => item.kind === props.kind); errors.value = result.errors; } }
  catch (e) { if (current === epoch) error.value = (e as Error).message; }
  finally { if (current === epoch) busy.value = ''; }
}
async function importItem(item: any) {
  if (!bridge || busy.value || !zelos.requireLogin()) return;
  const current = epoch; busy.value = item.id; error.value = '';
  try {
    if (props.kind === 'skill') {
      const result = await bridge.installSkill(item.id);
      if (current !== epoch) return;
      await zelos.refresh(); if (current === epoch) zelos.notify(result.warning || '技能已保存到账号，下一次执行生效');
    } else { const result = await bridge.prepare(item.id); if (current === epoch) emit('select', result); }
  } catch (e) { if (current === epoch) error.value = (e as Error).message; }
  finally { if (current === epoch) busy.value = ''; }
}
onMounted(load);
</script>
<template>
  <section class="local-resources">
    <div class="resource-toolbar"><div><h3>从本机导入</h3><p>Zelos、Codex 和 Claude 的{{ kind === 'skill' ? '技能与插件技能' : 'MCP 连接配置' }}</p></div><Button variant="outline" :disabled="!!busy" @click="load">{{ busy === 'scan' ? '扫描中…' : '重新扫描' }}</Button></div>
    <p v-if="!bridge" class="settings-hint">请在桌面版中发现本机资源。</p>
    <SearchBox v-if="items.length" v-model="query" placeholder="搜索本机资源" />
    <p v-if="error" class="form-error" role="alert">{{ error }}</p>
    <div v-for="item in items.filter(item => `${item.name} ${item.source}`.toLowerCase().includes(query.toLowerCase()))" :key="item.id" class="resource-row">
      <span class="resource-icon"><Icon :name="kind === 'skill' ? 'WandSparkles' : 'Blocks'" :size="20" /></span>
      <div class="resource-copy"><b>{{ item.name }}</b><p>{{ item.description }}</p><small v-if="item.requiredSecretKeys?.length">需重新填写：{{ item.requiredSecretKeys.join('、') }}</small></div>
      <Button variant="outline" :disabled="!!busy" @click="importItem(item)">{{ busy === item.id ? '导入中…' : kind === 'skill' && zelos.userSkills.some(skill => skill.name === item.name) ? '更新此技能' : kind === 'skill' ? '导入并启用' : '填写连接' }}</Button>
    </div>
    <p v-if="bridge && !items.length && !busy" class="settings-hint">没有发现可导入的{{ kind === 'skill' ? '技能' : '连接' }}。</p>
    <p v-if="kind === 'skill' && items.length" class="settings-hint">导入同名技能会更新已有版本，正在执行的任务不受影响。</p>
    <p v-if="errors.length" class="settings-hint" role="status">{{ errors.length }} 项资源暂时无法读取，可重新扫描后再试。</p>
  </section>
</template>
<style scoped>
.local-resources { display:grid; gap:16px; }.resource-toolbar { display:flex; align-items:center; justify-content:space-between; gap:12px; }.resource-toolbar h3 { margin:0; font-size:16px; }.resource-toolbar p,.resource-copy p { margin:4px 0; color:var(--wb-secondary); font-size:12px; }
.resource-row { display:flex; align-items:center; gap:14px; padding:16px; border:1px solid var(--wb-line); border-radius:12px; background:var(--wb-surface); transition:border-color 120ms ease,background-color 120ms ease; }.resource-row:hover { border-color:var(--z-border-strong); }.resource-icon { display:grid; place-items:center; width:38px; height:38px; border:1px solid var(--wb-line); background:var(--wb-panel); border-radius:10px; flex-shrink:0; }.resource-copy { display:grid; gap:4px; flex:1; min-width:0; }.resource-copy b { font-size:14px; font-weight:550; }.resource-copy small { font-size:11px; color:var(--z-caution); }.resource-copy code { font-size:10px; overflow-wrap:anywhere; color:var(--wb-tertiary); }.resource-row>button { flex-shrink:0; } summary { cursor:pointer; color:var(--wb-secondary); font-size:12px; }@media(max-width:600px) { .resource-row { flex-wrap:wrap; }.resource-row>button { margin-left:auto; } }
</style>
