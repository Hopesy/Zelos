<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref } from "vue";
import type { OfficeEngineStatus } from "@/desktop";
import SettingRow from "./SettingRow.vue";
const bridge = window.zelosDesktop?.office;
const state = ref<OfficeEngineStatus>(), error = ref(""), pending = ref(false);
const busy = computed(() => pending.value || ["downloading", "verifying", "extracting"].includes(state.value?.phase || ""));
const label = computed(() => state.value?.ready ? "已就绪 · 可离线使用" : ({ downloading: "正在下载", verifying: "正在校验", extracting: "正在解压，请稍候", cancelled: "下载已取消", failed: "安装未完成" } as Record<string, string>)[state.value?.phase || ""] || "尚未安装");
let timer: ReturnType<typeof setInterval> | undefined;
async function refresh() { try { state.value = await bridge?.status(); } catch (e) { error.value = (e as Error).message; } }
async function install() { pending.value = true; error.value = ""; try { state.value = await bridge!.install(); } catch (e) { error.value = (e as Error).message; } finally { pending.value = false; await refresh(); } }
async function cancel() { const result = await bridge!.cancel(); if (result.message) error.value = result.message; }
onMounted(() => { if (bridge) { void refresh(); timer = setInterval(refresh, 1000); } });
onBeforeUnmount(() => clearInterval(timer));
</script>
<template>
  <template v-if="bridge">
    <h3>本机文档引擎</h3>
    <div class="settings-card">
      <SettingRow title="Office 转换与排版预览" description="下载约 356 MiB，建议预留 2 GB。仅处理本机文档，不会更改默认 Office 应用。PDF 预览无需安装。">
        <Button v-if="!state?.ready" variant="outline" :disabled="busy" @click="install">{{ busy ? "正在处理…" : state?.phase === 'failed' ? "重试安装" : "下载安装" }}</Button>
        <Icon v-else name="Check" :size="17" />
      </SettingRow>
      <div class="engine-state" aria-live="polite">
        <span>{{ label }}<small v-if="state?.ready"> · LibreOffice {{ state.version }}</small></span>
        <template v-if="state?.phase === 'downloading'">
          <progress :value="state.received" :max="state.total" aria-label="文档引擎下载进度" />
          <small>{{ Math.floor(state.received / 1048576) }} / {{ Math.ceil(state.total / 1048576) }} MiB</small>
          <button @click="cancel">取消下载</button>
        </template>
        <p v-if="error || state?.error" role="alert">{{ error || state?.error }}</p>
      </div>
    </div>
  </template>
</template>
<style scoped>
.engine-state { border-top: 1px solid var(--wb-line); background: var(--wb-panel); padding: 11px 18px; display: flex; gap: 10px; flex-wrap: wrap; align-items: center; color: var(--wb-secondary); font-size: 12px; font-variant-numeric: tabular-nums; }
small { color: var(--wb-tertiary); font-size: 11px; }
progress { width: 110px; height: 5px; accent-color: var(--wb-primary); }
button { margin-left: auto; color: var(--wb-secondary); text-decoration: underline; text-underline-offset: 3px; transition: color 120ms ease; }
button:hover { color: var(--wb-text); }
p { flex-basis: 100%; line-height: 1.6; }
</style>
