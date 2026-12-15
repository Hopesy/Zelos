<script setup lang="ts">
import { onMounted, ref, computed } from 'vue';
import type { ConnectionStatus } from '@/desktop';
const bridge = window.zelosDesktop?.connection;
const state = ref<ConnectionStatus>(), mode = ref<'embedded' | 'cloud'>('embedded'), url = ref(''), busy = ref(false), error = ref(''), notice = ref('');
const currentOrigin = window.location.origin;
const dirty = computed(() => state.value && (mode.value !== state.value.configuredMode || (mode.value === 'cloud' && url.value.trim().replace(/\/$/, '') !== state.value.configuredUrl)));
function load(value: ConnectionStatus) { state.value = value; mode.value = value.locked ? 'cloud' : value.configuredMode; url.value = value.environmentUrl || value.configuredUrl; }
onMounted(async () => { if (bridge) try { load(await bridge.status()); } catch (e) { error.value = (e as Error).message; } });
async function run(action: 'test' | 'save' | 'restart') {
  if (!bridge || busy.value) return;
  busy.value = true; error.value = ''; notice.value = '';
  try {
    if (action === 'test') { const result = await bridge.test({ mode: mode.value, url: url.value }); notice.value = `服务可用 · ${result.latencyMs} ms · Zelos ${result.version}`; }
    else if (action === 'save') { const result = await bridge.save({ mode: mode.value, url: url.value }); if (!result.cancelled) { load(result); notice.value = result.pendingRestart ? '配置已保存，下次启动生效。当前任务继续运行。' : '配置已保存。'; } }
    else { const result = await bridge.restart(); if (result.restarting) notice.value = '正在重启应用…'; }
  } catch (e) { error.value = (e as Error).message; }
  finally { busy.value = false; }
}
</script>
<template>
  <section class="connection-card">
    <div class="connection-heading"><span class="connection-icon"><Icon :name="state?.mode === 'embedded' ? 'Monitor' : 'Cloud'" :size="21" /></span><div><h2>服务连接</h2><p>{{ bridge ? (state?.mode === 'embedded' ? '当前使用内置服务 · Agent 在这台电脑运行' : '当前连接远端服务 · Agent 在服务端运行') : '浏览器访问 · 本机工具由已连接的桌面设备执行' }}</p></div></div>
    <div class="current-service"><span>当前地址</span><code>{{ state?.origin || currentOrigin }}</code><small v-if="state?.pendingRestart" class="pending">待重启生效</small></div>
    <template v-if="bridge && state">
      <div class="mode-options" role="group" aria-label="服务运行方式">
        <button :class="{selected:mode === 'embedded'}" :aria-pressed="mode === 'embedded'" :disabled="busy || state.locked" @click="mode = 'embedded'"><Icon name="Monitor" :size="17" /><b>内置服务</b><small>无需部署，数据保存在本机</small></button>
        <button :class="{selected:mode === 'cloud'}" :aria-pressed="mode === 'cloud'" :disabled="busy || state.locked" @click="mode = 'cloud'"><Icon name="Cloud" :size="17" /><b>云端服务</b><small>连接你部署的 Zelos 应用</small></button>
      </div>
      <label v-if="mode === 'cloud'" class="url-field">Zelos 服务地址<input v-model="url" type="url" placeholder="https://zelos.example.com" autocomplete="off" spellcheck="false" :disabled="busy || state.locked" /><small>填写应用根地址，模型网关请在模型设置中配置。可信内网可使用 HTTP，数据以明文传输。公网请使用 HTTPS。</small></label>
      <p class="connection-note">账号、任务和目录授权按服务分别保存，切换不会自动迁移数据。保存后，当前连接保持到下次启动。</p>
      <p v-if="state.locked" class="connection-note">地址由 ZELOS_SERVER_URL 环境变量指定。移除覆盖并重启后可在这里修改。</p>
      <div class="connection-actions"><Button v-if="mode === 'cloud'" variant="outline" :disabled="busy || !url.trim()" @click="run('test')">{{ busy ? '正在处理…' : '测试连接' }}</Button><Button :disabled="busy || state.locked || !dirty" @click="run('save')">保存配置</Button><Button v-if="state.pendingRestart" variant="outline" :disabled="busy" @click="run('restart')">重启应用</Button></div>
    </template>
    <p v-else-if="!bridge" class="connection-note">服务地址在 Zelos 桌面端配置。这里可以查看当前账号的云端空间和本地空间。</p>
    <p v-if="error" class="form-error" role="alert">{{ error }}</p><p v-if="notice" class="connection-notice" role="status">{{ notice }}</p>
  </section>
</template>
<style scoped>
.connection-card{border:1px solid var(--wb-line);border-radius:14px;padding:22px;background:var(--wb-surface)}.connection-heading{display:flex;align-items:center;gap:14px}.connection-icon{display:grid;place-items:center;width:42px;height:42px;border:1px solid var(--wb-line);background:var(--wb-panel);border-radius:11px;color:var(--wb-secondary)}h2{font-size:15px;font-weight:600;letter-spacing:-0.01em}p,small{color:var(--wb-tertiary);line-height:1.7;font-size:12px}.connection-heading p{margin-top:3px}.current-service{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:14px 0;font-size:12px;color:var(--wb-secondary)}code{padding:2px 8px;border:1px solid var(--wb-line);border-radius:6px;background:var(--wb-panel);font-family:var(--font-mono);font-size:11.5px;color:var(--wb-text);overflow-wrap:anywhere}.pending{background:var(--z-caution-soft);color:var(--z-caution);border:1px solid color-mix(in srgb,var(--z-caution) 28%,transparent);border-radius:5px;padding:2px 7px;font-weight:500}.mode-options{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:6px 0 20px}.mode-options button{display:grid;grid-template-columns:22px 1fr;text-align:left;align-items:center;gap:5px 8px;padding:15px 16px;border:1px solid var(--wb-line);border-radius:10px;background:var(--wb-canvas);transition:background-color 150ms ease,border-color 150ms ease}.mode-options button:hover:not(:disabled):not(.selected){background:var(--wb-hover);border-color:var(--z-border-strong)}.mode-options b{font-size:13px;font-weight:550;color:var(--wb-text)}.mode-options small{grid-column:2}.mode-options .selected{border-color:var(--wb-primary);background:var(--wb-selected)}button:disabled{opacity:.5;cursor:not-allowed}.url-field{display:grid;gap:8px;font-size:12px;color:var(--wb-secondary)}.url-field input{border:1px solid var(--z-border-strong);border-radius:8px;background:var(--wb-canvas);padding:9px 12px;font:12.5px/1.5 var(--font-mono);color:var(--wb-text);outline:none;transition:border-color 120ms ease,box-shadow 120ms ease}.url-field input:focus-visible{border-color:var(--z-focus-line);box-shadow:0 0 0 3px var(--z-focus-ring)}.connection-note{margin-top:14px}.connection-actions{display:flex;gap:10px;margin-top:18px;flex-wrap:wrap}.connection-notice{margin-top:14px;color:var(--wb-text);font-variant-numeric:tabular-nums}.form-error{margin-top:12px}button:focus-visible{outline:2px solid var(--z-focus-line);outline-offset:2px}@media(max-width:640px){.connection-card{padding:18px}.mode-options{grid-template-columns:1fr}}@media(prefers-reduced-motion:reduce){button{transition:none}}
</style>
