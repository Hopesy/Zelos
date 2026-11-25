<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { useZelos } from '@/stores/zelos';
import { brand } from '@/config/brand';
import { asset } from '@/lib/assets';
import DesktopConnectionSettings from './DesktopConnectionSettings.vue';
import DesktopRuntime from './DesktopRuntime.vue';
import { frontendBuild } from '@/config/build';

const zelos = useZelos(), router = useRouter(), connectionOpen = ref(false);
const desktop = Boolean(window.zelosDesktop?.connection);
function openTools() { zelos.settingsOpen = false; void router.push('/tools'); }
</script>

<template>
  <div class="about-page">
    <header><h3>关于 Zelos</h3></header>
    <div class="about-scroll">
      <div class="about-brand">
        <img :src="asset('zelos-logo')" alt="" />
        <h1>{{ brand.name }}</h1>
        <p>你的 AI 工作伙伴</p>
        <span class="about-version">版本 {{ frontendBuild.version }} · {{ frontendBuild.channel === 'internal' ? '内部测试' : frontendBuild.channel === 'development' ? '开发版本' : '正式版本' }}</span>
      </div>
      <div class="about-info">
        <DesktopRuntime v-if="desktop" :authenticated="zelos.authenticated" />
        <div class="about-row"><span><Icon name="Server" :size="16" />服务状态</span><span class="about-status" :class="{ error: zelos.connectionError }"><i />{{ zelos.connectionError ? '连接异常' : '已连接' }}</span></div>
        <details class="about-disclosure">
          <summary><span><Icon name="Code2" :size="16" />开源致谢</span><Icon name="ChevronRight" :size="14" /></summary>
          <div class="about-detail"><span>Pi SDK <small>MIT License</small></span><a href="https://github.com/earendil-works/pi" target="_blank" rel="noopener noreferrer">查看项目<Icon name="ArrowUpRight" :size="14" /></a></div>
        </details>
        <details class="about-disclosure">
          <summary><span><Icon name="Wrench" :size="16" />高级选项</span><Icon name="ChevronRight" :size="14" /></summary>
          <div class="about-advanced">
            <button v-if="desktop" type="button" @click="connectionOpen = true"><span>服务连接<small>查看或切换应用服务</small></span><Icon name="ChevronRight" :size="14" /></button>
            <button type="button" @click="openTools"><span>工具调试<small>单独检查工具的运行情况</small></span><Icon name="ArrowUpRight" :size="14" /></button>
          </div>
        </details>
      </div>
    </div>
    <Modal v-model:open="connectionOpen" title="服务连接" class="about-connection-dialog"><DesktopConnectionSettings v-if="connectionOpen" /></Modal>
  </div>
</template>

<style scoped>
:global(.settings-content[data-settings-section="about"]) { padding: 0; overflow: hidden; scrollbar-gutter: auto; }
.about-page { display: flex; flex-direction: column; height: 100%; min-height: 0; }
header { flex-shrink: 0; padding: 0 20px 16px 16px; }h3 { font-size: 19px; font-weight: 650; letter-spacing: -.4px; margin: 0; }
.about-scroll { min-height: 0; flex: 1; overflow-y: auto; overflow-x: hidden; overscroll-behavior-y: contain; scrollbar-gutter: stable; padding: 0 10px 24px 16px; }
.about-scroll::-webkit-scrollbar { width: 10px; }
.about-brand { display: flex; align-items: center; flex-direction: column; padding: 20px 0 28px; }
.about-brand img { width: 62px; height: 62px; padding: 11px; border-radius: 16px; border: 1px solid var(--z-border-strong); background: var(--wb-surface); box-shadow: 0 2px 8px rgba(0, 0, 0, .05); }.about-brand h1 { font-size: 25px; font-weight: 650; letter-spacing: -.03em; margin: 13px 0 4px; }
.about-brand p { font-size: 12px; color: var(--wb-secondary); }.about-version { font-size: 11px; font-family: var(--font-mono); color: var(--wb-secondary); background: var(--wb-panel); margin-top: 12px; padding: 3px 9px; border: 1px solid var(--wb-line); border-radius: 6px; }
.about-info { border: 1px solid var(--wb-line); border-radius: 12px; background: var(--wb-surface); overflow: hidden; }
.about-row, summary { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 14px 16px; font-size: 12.5px; }
.about-row > span, summary > span { display: inline-flex; align-items: center; gap: 9px; }.about-row svg, summary svg { color: var(--wb-tertiary); flex-shrink: 0; }
.about-status { display: inline-flex; align-items: center; gap: 5px; padding: 2px 8px; border-radius: 5px; border: 1px solid color-mix(in srgb, var(--z-success) 24%, transparent); background: var(--z-success-soft); color: var(--z-success); font-size: 11px; font-weight: 500; }.about-status i { width: 6px; height: 6px; background: currentColor; border-radius: 50%; }.about-status.error { color: var(--z-danger); background: var(--z-danger-soft); border-color: color-mix(in srgb, var(--z-danger) 24%, transparent); }
.about-disclosure { border-top: 1px solid var(--wb-line); }summary { cursor: pointer; list-style: none; }summary::-webkit-details-marker { display: none; }summary:hover { background: var(--wb-hover); }details[open] > summary > svg { transform: rotate(90deg); }
.about-detail { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; padding: 0 16px 16px 41px; font-size: 12px; color: var(--wb-secondary); }.about-detail small { display: block; font-size: 10px; color: var(--wb-tertiary); margin-top: 4px; }.about-detail a { display: inline-flex; align-items: center; gap: 4px; font-size: 11px; }.about-detail a:hover { text-decoration: underline; }
.about-advanced { padding: 0 8px 8px 32px; }.about-advanced button { display: flex; justify-content: space-between; align-items: center; gap: 12px; width: 100%; text-align: left; padding: 10px 8px; border-radius: 6px; font-size: 12px; }.about-advanced button:hover { background: var(--wb-hover); }.about-advanced small { display: block; color: var(--wb-tertiary); font-size: 11px; margin-top: 4px; }.about-advanced svg { flex-shrink: 0; color: var(--wb-tertiary); }
summary:focus-visible, button:focus-visible, a:focus-visible { outline: 2px solid var(--wb-primary); outline-offset: -2px; }
:global(.about-connection-dialog) { max-width: min(560px, calc(100vw - 24px)) !important; max-height: calc(100dvh - 24px); overflow-y: auto; }
:global(.about-connection-dialog .connection-card) { padding: 0; border: 0; background: transparent; }
@media (max-width: 600px) { header { padding-left: 10px; padding-right: 10px; }.about-scroll { padding-left: 10px; padding-right: 0; }.about-brand { padding: 18px 0 24px; } }
</style>
