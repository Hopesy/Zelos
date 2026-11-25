<script setup lang="ts">
import { useZelos } from '@/stores/zelos';
import AppSelect from './AppSelect.vue';
const zelos = useZelos();
const retryOptions = Array.from({ length: 6 }, (_, value) => ({ value, label: `${value} 次` }));
</script>
<template>
  <div class="agent-settings-page">
    <header class="agent-heading"><h3>对话</h3><p>设置后续对话的默认行为。</p></header>
    <section class="agent-preferences" aria-label="执行偏好">
      <div class="agent-setting-row">
        <span class="agent-setting-icon"><Icon name="FileText" :size="19" /></span>
        <div class="agent-setting-copy"><b>自动整理上下文</b><p>接近模型上下文容量时，保留摘要并继续执行。</p></div>
        <Switch v-model="zelos.settings.agent.autoCompact" aria-label="自动整理上下文" :disabled="!zelos.authenticated" />
      </div>
      <div class="agent-setting-row">
        <span class="agent-setting-icon"><Icon name="RefreshCw" :size="19" /></span>
        <div class="agent-setting-copy"><label for="agent-retries">请求重试</label><p>模型临时不可用时，等待后自动重试。</p></div>
        <AppSelect id="agent-retries" v-model="zelos.settings.agent.retries" class="agent-retry-select" aria-label="请求重试" :disabled="!zelos.authenticated" :options="retryOptions" />
      </div>
      <div class="agent-setting-row">
        <span class="agent-setting-icon"><Icon name="GitBranch" :size="19" /></span>
        <div class="agent-setting-copy"><label for="project-recoveries">项目断点续跑</label><p>主任务或子任务连续请求失败后，核对已有操作，延迟后从原会话继续。关闭请求重试时也停止自动续跑。</p></div>
        <AppSelect id="project-recoveries" v-model="zelos.settings.agent.projectRecoveries" class="agent-retry-select" aria-label="项目断点续跑" :disabled="!zelos.authenticated || !zelos.settings.agent.retries" :options="retryOptions" />
      </div>
    </section>
    <p class="settings-hint">自动压缩和请求重试以这里的设置为准，模型及工作目录中的高级参数不会覆盖它们。</p>
    <Button v-if="!zelos.authenticated" class="agent-login" @click="zelos.requestLogin()">登录后设置</Button>
  </div>
</template>

<style scoped>
.agent-queues { margin-top:12px; }
.agent-settings-page { container-type: inline-size; }
.agent-heading { margin-bottom: 14px; }.agent-heading h3 { margin: 0; font-size: 17px; font-weight: 600; }.agent-heading p { margin: 4px 0 0; font-size: 12px; line-height: 1.6; color: var(--wb-tertiary); }
.agent-preferences, .agent-execution-card { overflow: hidden; border: 1px solid var(--wb-line); border-radius: 12px; background: var(--wb-surface); }
.agent-setting-row { display: flex; align-items: center; gap: 11px; padding: 14px; }.agent-setting-row + .agent-setting-row { border-top: 1px solid var(--wb-line); }
.agent-setting-icon { width: 34px; height: 34px; flex-shrink: 0; display: grid; place-items: center; border-radius: 9px; border: 1px solid var(--wb-line); color: var(--wb-secondary); background: var(--wb-panel); }
.agent-setting-copy { flex: 1; min-width: 0; }.agent-setting-copy b, .agent-setting-copy label { font-size: 13px; font-weight: 550; }.agent-setting-copy p { margin: 4px 0 0; font-size: 11px; line-height: 1.6; color: var(--wb-tertiary); }.agent-setting-row :deep([role="switch"]) { flex-shrink: 0; }.agent-setting-row :deep(.agent-retry-select) { width: 96px; height: 32px; flex-shrink: 0; }
.agent-execution { margin-top: 20px; }.agent-execution h4 { margin: 0 0 10px; font-size: 13px; font-weight: 550; }
.agent-execution-row { display: flex; align-items: flex-start; gap: 10px; padding: 13px 16px; }.agent-execution-row + .agent-execution-row { border-top: 1px solid var(--wb-line); }.agent-execution-row > svg { color: var(--wb-tertiary); margin-top: 2px; flex-shrink: 0; }.agent-execution-row b { font-size: 12px; font-weight: 550; }.agent-execution-row p { margin: 4px 0 0; font-size: 11px; line-height: 1.7; color: var(--wb-tertiary); }
.agent-workbench { display: flex; align-items: center; gap: 11px; padding: 12px 14px; border-top: 1px solid var(--wb-line); color: var(--wb-text); }.agent-workbench > span:nth-child(2) { flex: 1; min-width: 0; display: grid; gap: 4px; }.agent-workbench b { font-size: 12px; font-weight: 550; }.agent-workbench small { font-size: 11px; color: var(--wb-tertiary); line-height: 1.6; }.agent-workbench > svg { flex-shrink: 0; color: var(--wb-tertiary); }.agent-workbench:hover { background: var(--wb-hover); }.agent-workbench:focus-visible { outline: 2px solid var(--wb-primary); outline-offset: -3px; }
.agent-login { margin-top: 14px; }
.agent-queues .agent-setting-row :deep(.agent-retry-select) { width: 120px; }
@container(max-width: 380px) {
  .agent-setting-row { display:grid; grid-template-columns:34px minmax(0,1fr); gap:9px; padding:12px; align-items:start; }
  .agent-setting-row :deep(.agent-retry-select), .agent-setting-row :deep([role="switch"]) { grid-column:2; justify-self:start; }
  .agent-setting-row :deep(.agent-retry-select) { width:120px; max-width:100%; }
}
</style>
