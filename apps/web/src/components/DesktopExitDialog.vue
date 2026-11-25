<script setup lang="ts">
import { computed, useTemplateRef } from 'vue';
import { CalendarClock, ListTodo, Unplug } from '@lucide/vue';
import Modal from '@/components/Modal.vue';
import { Button } from '@/components/ui/button';

const props = defineProps<{ active: number; scheduled: number; local: boolean; background: boolean; unknown: boolean }>();
const emit = defineEmits<{ choose: [choice: 'quit' | 'background' | 'cancel'] }>();
const actions = useTemplateRef<HTMLDivElement>('actions');
const title = computed(() => {
  if (props.unknown) return '暂时无法确认任务状态';
  return props.active ? `还有 ${props.active} 项任务未完成` : `已启用 ${props.scheduled} 项定时任务`;
});
const description = computed(() => {
  if (!props.local) return '退出会断开这台电脑的执行器，远端的独立任务会继续运行。';
  if (props.unknown) return '现在退出可能中断本机任务。你可以稍后再试。';
  if (!props.active) return '退出会暂停定时任务，保持后台运行即可按计划执行。';
  return props.scheduled ? `退出会中断本机运行，另有 ${props.scheduled} 项定时任务也会暂停。` : '退出会中断本机运行。已保存的文件和历史记录会保留。';
});
function focusSafeAction(event: Event) {
  const safe = actions.value?.querySelector<HTMLButtonElement>('[data-variant="default"]');
  if (safe) { event.preventDefault(); safe.focus(); }
}
</script>
<template>
  <Modal open class="desktop-exit-dialog" :title="title" :description="description" @open-auto-focus="focusSafeAction" @update:open="open => !open && emit('choose', 'cancel')">
    <template #heading>
      <span class="exit-symbol" :class="{ caution: active > 0 || unknown }" aria-hidden="true"><component :is="unknown ? Unplug : active ? ListTodo : CalendarClock" :size="18" :stroke-width="1.75" /></span>
      {{ title }}
    </template>
    <div ref="actions" class="modal-actions">
      <Button variant="outline" @click="emit('choose', 'quit')">退出应用</Button>
      <Button variant="default" @click="emit('choose', background ? 'background' : 'cancel')">{{ background ? '后台运行' : '返回工作区' }}</Button>
    </div>
  </Modal>
</template>
<style>
html.desktop-exit-host, .desktop-exit-host body, .desktop-exit-host #app { background: transparent; }
.desktop-exit-host[data-exit-surface="tray"] [data-slot="dialog-overlay"] { visibility: hidden; }
.desktop-exit-host[data-exit-surface="workspace"] [data-slot="dialog-overlay"] { background: rgb(15 20 28 / 24%) !important; }
.desktop-exit-host.dark[data-exit-surface="workspace"] [data-slot="dialog-overlay"] { background: rgb(0 0 0 / 46%) !important; }
.desktop-exit-dialog { width: 408px; }
.desktop-exit-dialog .modal-title { display: flex; align-items: center; gap: 12px; padding-right: 20px; font-size: 18px; line-height: 26px; }
.desktop-exit-host[data-exit-surface="tray"] .modal-title { app-region: drag; }
.exit-symbol { display: inline-grid; place-items: center; flex: none; width: 32px; height: 32px; border-radius: 9px; border: 1px solid var(--wb-line); background: var(--wb-panel); color: var(--wb-text); }
.exit-symbol.caution { border-color: color-mix(in srgb, var(--z-caution) 28%, transparent); background: var(--z-caution-soft); color: var(--z-caution); }
.desktop-exit-dialog .modal-description { margin-top: -2px; color: var(--wb-secondary); line-height: 1.65; }
.desktop-exit-dialog .modal-actions { margin-top: 5px; }
.desktop-exit-dialog .modal-actions button { min-width: 82px; }
</style>
