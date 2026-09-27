<script setup lang="ts">
import { useZelos } from '@/stores/zelos';
import SettingRow from './SettingRow.vue';
const zelos = useZelos();
</script>
<template>
  <h3>Zelos Agent</h3>
  <p class="settings-hint">任务在服务端持续执行。计划和工具记录会保存到会话，中断后可以核对已有成果再继续。</p>
  <div class="settings-card">
    <SettingRow title="自动整理上下文" description="接近模型上下文容量时，使用 Pi 保留摘要并继续执行"><Switch v-model="zelos.settings.agent.autoCompact" aria-label="自动整理上下文" :disabled="!zelos.authenticated" /></SettingRow>
    <SettingRow title="请求重试" description="模型临时不可用时按退避策略重试"><select v-model.number="zelos.settings.agent.retries" class="form-select" aria-label="请求重试" :disabled="!zelos.authenticated"><option v-for="n in 6" :key="n" :value="n - 1">{{ n - 1 }} 次</option></select></SettingRow>
    <div class="agent-budget-fields"><label>每次最多模型轮数<Input v-model.number="zelos.settings.agent.maxTurns" type="number" min="2" max="100" :disabled="!zelos.authenticated" /></label><label>每次最多工具调用<Input v-model.number="zelos.settings.agent.maxTools" type="number" min="1" max="200" :disabled="!zelos.authenticated" /></label><label>累计 token 预算<Input v-model.number="zelos.settings.agent.maxTokens" type="number" min="1000" max="2000000" step="1000" :disabled="!zelos.authenticated" /></label></div>
    <p class="settings-hint">预算在每次执行开始时生效，包含输入、输出、缓存和上下文整理用量。达到上限后会停止；已发出的请求可能产生少量超额用量。</p>
    <SettingRow title="成果核验" description="工具覆盖计划、执行、工作空间和核验。使用工具完成任务后，登记检查证据并校验生成文件。"><Icon name="ShieldCheck" class="brand" /></SettingRow>
    <SettingRow title="执行环境" description="文件按任务隔离，代码和浏览器在临时容器执行"><RouterLink to="/tools" @click="zelos.settingsOpen = false">工具工作台</RouterLink></SettingRow>
  </div>
</template>
<style scoped>.agent-budget-fields{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;padding:18px 0}.agent-budget-fields label{font-size:12px;display:grid;gap:8px;color:var(--wb-secondary)}.form-select{width:85px}@media(max-width:600px){.agent-budget-fields{grid-template-columns:1fr}}</style>
