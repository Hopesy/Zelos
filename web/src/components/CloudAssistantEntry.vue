<script setup lang="ts">
import { cloudWorkspace } from '@/config/brand';

defineProps<{ loading: boolean; error?: string; signedIn: boolean }>();
defineEmits<{ retry: []; login: [] }>();
</script>

<template>
  <section class="assistant-entry" :aria-label="cloudWorkspace.name" :aria-busy="loading">
    <header class="page-topbar assistant-entry-header">
      <Icon :name="cloudWorkspace.icon" /><b>{{ cloudWorkspace.name }}</b>
    </header>
    <div class="assistant-entry-body">
      <div class="assistant-entry-content" :class="{ 'is-loading': loading }">
        <div class="assistant-entry-symbol" aria-hidden="true">
          <span class="assistant-entry-orbit" />
          <span class="assistant-entry-mark"><Icon :name="cloudWorkspace.icon" :size="28" :stroke="1.4" /></span>
        </div>
        <div class="assistant-entry-copy" role="status" aria-live="polite" aria-atomic="true">
          <h1>{{ loading ? '正在接续你的工作' : error ? '暂时无法连接' : '把事情交给云端助理' }}</h1>
          <p>{{ loading ? '同步对话与任务进度…' : error || '登录后，随时交代任务、查看进展。' }}</p>
        </div>
        <span v-if="loading" class="assistant-entry-dots" aria-hidden="true"><i /><i /><i /></span>
        <Button v-else size="sm" class="assistant-entry-action" @click="signedIn ? $emit('retry') : $emit('login')">
          <Icon :name="signedIn ? 'RefreshCw' : 'ArrowRight'" :size="14" />{{ signedIn ? '重新连接' : '登录并继续' }}
        </Button>
      </div>
    </div>
    <div v-if="loading" class="assistant-entry-composer" aria-hidden="true">
      <div class="assistant-entry-draft">
        <span class="assistant-entry-line" />
        <div class="assistant-entry-tools"><span /><span /><i /><span /></div>
      </div>
      <span class="assistant-entry-footnote" />
    </div>
  </section>
</template>

<style scoped>
.assistant-entry {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--wb-canvas);
}
.assistant-entry-header { border-bottom-color: transparent; }
.assistant-entry-body {
  display: grid;
  place-items: center;
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 32px 24px 48px;
}
.assistant-entry-content { display: flex; flex-direction: column; align-items: center; max-width: 360px; text-align: center; }
.assistant-entry-symbol { position: relative; display: grid; place-items: center; width: 76px; height: 76px; margin-bottom: 22px; }
.assistant-entry-mark {
  display: grid;
  place-items: center;
  width: 52px;
  height: 52px;
  border-radius: 17px;
  border: 1px solid var(--wb-line);
  background: var(--wb-panel);
  color: var(--wb-secondary);
}
.assistant-entry-orbit { position: absolute; inset: 0; border: 1px solid var(--wb-line); border-radius: 50%; opacity: .65; }
.is-loading .assistant-entry-orbit { animation: assistant-entry-breathe 2.6s ease-in-out infinite; }
.assistant-entry-copy h1 { font-size: 18px; line-height: 1.5; font-weight: 550; letter-spacing: .2px; color: var(--wb-text); }
.assistant-entry-copy p { margin-top: 9px; font-size: 12px; line-height: 1.8; color: var(--wb-tertiary); overflow-wrap: anywhere; }
.assistant-entry-dots { display: flex; align-items: center; gap: 5px; height: 32px; margin-top: 14px; }
.assistant-entry-dots i { width: 4px; height: 4px; border-radius: 50%; background: var(--wb-secondary); opacity: .25; animation: assistant-entry-dot 1.5s ease-in-out infinite; }
.assistant-entry-dots i:nth-child(2) { animation-delay: .18s; }
.assistant-entry-dots i:nth-child(3) { animation-delay: .36s; }
.assistant-entry-action { margin-top: 24px; gap: 7px; border-radius: 9px; }
.assistant-entry-composer { width: min(760px, calc(100% - 64px)); margin: 0 auto; padding-bottom: 22px; flex: none; }
.assistant-entry-draft { padding: 20px 18px 16px; border: 1px solid var(--wb-line); border-radius: 22px; opacity: .7; }
.assistant-entry-line { display: block; width: 156px; max-width: 55%; height: 7px; border-radius: 4px; background: var(--wb-hover); }
.assistant-entry-tools { display: flex; align-items: center; gap: 12px; margin-top: 28px; }
.assistant-entry-tools span { display: block; width: 18px; height: 18px; border-radius: 6px; background: var(--wb-hover); }
.assistant-entry-tools span:nth-child(2) { width: 38px; height: 7px; }
.assistant-entry-tools span:last-child { width: 27px; height: 27px; border-radius: 50%; }
.assistant-entry-tools i { flex: 1; }
.assistant-entry-footnote { display: block; width: 98px; height: 5px; margin: 18px auto 0; border-radius: 3px; background: var(--wb-hover); }
@keyframes assistant-entry-breathe { 0%, 100% { transform: scale(.92); opacity: .4; } 50% { transform: scale(1.05); opacity: .8; } }
@keyframes assistant-entry-dot { 0%, 70%, 100% { opacity: .2; transform: translateY(0); } 35% { opacity: .7; transform: translateY(-2px); } }
@media (max-width: 540px) { .assistant-entry-composer { width: calc(100% - 32px); } .assistant-entry-body { padding: 20px; } }
@media (max-height: 480px) { .assistant-entry-composer { display: none; } .assistant-entry-body { padding: 16px; } .assistant-entry-symbol { margin-bottom: 12px; } }
@media (prefers-reduced-motion: reduce) { .is-loading .assistant-entry-orbit, .assistant-entry-dots i { animation: none; } }
</style>
