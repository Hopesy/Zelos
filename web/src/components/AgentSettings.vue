<script setup lang="ts">
import { useZelos } from '@/stores/zelos';
import AppSelect from './AppSelect.vue';
const zelos = useZelos();
const retryOptions = Array.from({ length: 6 }, (_, value) => ({ value, label: `${value} 次` }));
const queueOptions = [{value:'one-at-a-time',label:'逐条处理'},{value:'all',label:'合并处理'}];
</script>
<template>
  <div class="agent-settings-page">
    <header class="agent-heading"><h3>智能体</h3><p>管理上下文整理与请求重试，让任务连续推进。</p></header>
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
    </section>
    <section class="agent-preferences agent-queues" aria-label="消息队列">
      <div class="agent-setting-row"><span class="agent-setting-icon"><Icon name="List" :size="19" /></span><div class="agent-setting-copy"><b>即时补充</b><p>在模型下一次可接收输入时，交付一条或全部等待的要求。</p></div><AppSelect v-model="zelos.settings.agent.steeringMode" class="agent-retry-select" aria-label="即时补充处理方式" :options="queueOptions" :disabled="!zelos.authenticated" /></div>
      <div class="agent-setting-row"><span class="agent-setting-icon"><Icon name="MessagesSquare" :size="19" /></span><div class="agent-setting-copy"><b>随后处理</b><p>当前回答结束后，交付一条或全部等待的要求；下次任务执行生效。</p></div><AppSelect v-model="zelos.settings.agent.followUpMode" class="agent-retry-select" aria-label="随后处理方式" :options="queueOptions" :disabled="!zelos.authenticated" /></div>
    </section>
    <section class="agent-execution" aria-labelledby="agent-execution-title">
      <h4 id="agent-execution-title">任务执行</h4>
      <div class="agent-execution-card">
        <div class="agent-execution-row"><Icon name="Clock" :size="17" /><div><b>持续执行</b><p>模型轮次、工具调用和 Token 持续统计，不设累计上限。</p></div></div>
        <div class="agent-execution-row"><Icon name="ShieldCheck" :size="17" /><div><b>过程与成果</b><p>计划、工具记录与产物保留在会话中，方便核对结果和继续任务。</p></div></div>
        <RouterLink class="agent-workbench" to="/tools" @click="zelos.settingsOpen = false"><span class="agent-setting-icon"><Icon name="Blocks" :size="18" /></span><span><b>工具工作台</b><small>查看工具与执行环境，任务按所选云端或本地空间运行。</small></span><Icon name="ChevronRight" :size="16" /></RouterLink>
      </div>
    </section>
    <Button v-if="!zelos.authenticated" class="agent-login" @click="zelos.requestLogin()">登录后设置</Button>
  </div>
</template>

<style scoped>
.agent-queues { margin-top:12px; }
.agent-settings-page { container-type: inline-size; }
.agent-heading { margin-bottom: 14px; }.agent-heading h3 { margin: 0; font-size: 17px; font-weight: 600; }.agent-heading p { margin: 4px 0 0; font-size: 12px; line-height: 1.6; color: var(--wb-tertiary); }
.agent-preferences, .agent-execution-card { overflow: hidden; border: 1px solid var(--wb-line); border-radius: 12px; background: var(--wb-canvas); }
.agent-setting-row { display: flex; align-items: center; gap: 11px; padding: 14px; }.agent-setting-row + .agent-setting-row { border-top: 1px solid var(--wb-line); }
.agent-setting-icon { width: 34px; height: 34px; flex-shrink: 0; display: grid; place-items: center; border-radius: 9px; color: var(--wb-secondary); background: var(--wb-panel); }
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
