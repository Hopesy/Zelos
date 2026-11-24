<script setup lang="ts">
import { computed, ref, onMounted, onUnmounted } from 'vue';
import type { DesktopRuntimeStatus } from '@/desktop';
import { frontendBuild } from '@/config/build';
const state = ref<DesktopRuntimeStatus>(), error = ref(''), busy = ref(false), notice = ref('');
const props = defineProps<{ authenticated: boolean }>();
const preparing = computed(() => ['connecting', 'reconnecting'].includes(state.value?.execution.phase || ''));
const executionLabel = computed(() => {
  if (!props.authenticated) return '登录后自动连接';
  const execution = state.value?.execution;
  if (execution?.online) return '在线';
  if (preparing.value) return execution?.phase === 'reconnecting' ? '正在自动重连' : '正在连接';
  return execution?.error || '未连接';
});
let timer: ReturnType<typeof setTimeout>, disposed = false;
async function refresh() {
  clearTimeout(timer);
  try { const result = await window.zelosDesktop?.runtime?.status(); if (!disposed) { state.value = result; error.value = ''; } }
  catch (e) { if (!disposed) error.value = (e as Error).message; }
  finally { if (!disposed) timer = setTimeout(refresh, 8000); }
}
async function run(action: 'reconnect' | 'diagnostics' | 'restart' | 'update') {
  if (busy.value) return; busy.value = true; notice.value = ''; error.value = '';
  try {
    if (action === 'reconnect') await window.zelosDesktop?.execution?.reconnect?.();
    if (action === 'restart') await window.zelosDesktop?.connection?.restart();
    if (action === 'update') await window.zelosDesktop?.runtime?.update();
    if (action === 'diagnostics') { const value = await window.zelosDesktop?.runtime?.diagnostics(); if (value?.saved) notice.value = '诊断已保存，包含版本与运行状态。'; }
    await refresh();
  } catch(e) { error.value = (e as Error).message; } finally { busy.value = false; }
}
onMounted(refresh); onUnmounted(() => { disposed = true; clearTimeout(timer); });
</script>
<template>
  <section class="runtime-panel" aria-label="运行状态">
    <h4>运行状态</h4>
    <template v-if="state">
      <dl><dt>任务服务</dt><dd>{{ state.mode === 'embedded' ? '这台电脑 · 内置服务' : '远端服务' }}<small>{{ state.origin }}</small></dd>
      <dt>服务连接</dt><dd>{{ state.service.ok ? `已连接 · ${state.service.latencyMs} ms` : state.service.error || '待连接' }}</dd>
      <dt>本机执行器</dt><dd>{{ executionLabel }}</dd>
      <dt>授权目录</dt><dd>{{ state.execution.workspaces?.filter(item => item.directoryState === 'available').length || 0 }} 个可访问 / {{ state.execution.workspaces?.length || 0 }} 个已授权</dd>
      <template v-if="state.browser"><dt>任务浏览器</dt><dd>{{state.browser.pages.length}} / {{state.browser.limits.total}} 页 · {{state.browser.workingSetMiB}} MiB<small>浏览器页面进程的当前内存工作集</small></dd></template>
      <dt>本机相关任务</dt><dd>{{ state.activity.unknown ? '正在等待服务状态' : `${state.activity.active || 0} 项活动 · ${state.activity.scheduled || 0} 项定时` }}</dd>
      <dt>桌面构建</dt><dd>{{ state.desktop.buildId || '开发版本' }}<small v-if="state.desktop.builtAt">{{ new Date(state.desktop.builtAt).toLocaleString() }}</small></dd>
      <dt>服务构建</dt><dd>{{ state.service.build?.buildId || state.service.version || '待连接' }}</dd>
      <dt>界面构建</dt><dd>{{ frontendBuild.buildId }}</dd></dl>
      <p v-if="state.mode === 'embedded' && state.desktop.buildId && state.desktop.buildId !== frontendBuild.buildId" class="form-error">桌面与界面构建不同，请安装同一版本的完整包。</p>
      <div class="runtime-actions"><button v-if="authenticated && !preparing && !state.execution.online && !state.execution.activeCalls" :disabled="busy" @click="run('reconnect')">重连本机执行器</button><button :disabled="busy" @click="run('restart')">重启应用</button><button :disabled="busy" @click="run('diagnostics')">导出诊断</button><button :disabled="busy" @click="run('update')">安装离线更新</button></div>
    </template><p v-else>正在读取运行状态…</p>
    <p v-if="error" class="form-error" role="alert">{{ error }}</p><p v-if="notice" role="status">{{ notice }}</p>
  </section>
</template>
<style scoped>.runtime-panel{padding:16px;border-top:1px solid var(--wb-line);font-size:12px}.runtime-panel h4{margin-bottom:12px}dl{display:grid;grid-template-columns:90px 1fr;gap:10px}dt{color:var(--wb-tertiary)}dd{margin:0;overflow-wrap:anywhere}small{display:block;color:var(--wb-tertiary);margin-top:3px}.runtime-actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:16px}.runtime-actions button{padding:6px 8px;border:1px solid var(--wb-line);border-radius:5px}p{margin-top:10px}</style>
