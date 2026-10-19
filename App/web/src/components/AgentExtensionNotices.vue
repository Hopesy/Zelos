<script setup lang="ts">
import { computed, inject } from 'vue';
import {extensionDisplayKey} from '@/lib/extension-presentation';
import { extensionNotices } from '@/lib/extension-events';
import { useZelos } from '@/stores/zelos';
const props = defineProps<{ events: { id?: string; type: string; data: any }[]; runId?: string; running?: boolean; readOnly?: boolean }>();
const emit = defineEmits<{ draft: [text: string] }>();
const zelos = useZelos();
const display=inject(extensionDisplayKey,undefined);
const notices = computed(() => extensionNotices(props.events, props.runId, props.running));
</script>
<template>
  <p v-if="display?.title" class="extension-title">{{display.title}}</p>
  <div v-if="notices.length" class="extension-notices" aria-label="插件消息">
    <div v-for="notice in notices" :key="notice.id" class="extension-notice" :class="notice.level" :role="notice.level === 'error' ? 'alert' : 'status'">
      <Icon :name="notice.level === 'error' || notice.level === 'warning' ? 'CircleAlert' : 'Plug'" :size="14" />
      <p>{{ notice.message }}</p>
      <button v-if="notice.draft && !readOnly" type="button" @click="emit('draft', notice.draft)">添加到输入框<Icon name="ArrowDownToLine" :size="13" /></button>
      <button v-if="notice.settings && !readOnly" type="button" @click="zelos.openSettings('mcp')">管理连接<Icon name="ArrowUpRight" :size="13" /></button>
    </div>
  </div>
</template>
<style scoped>
.extension-title{font-size:12px;font-weight:600;color:var(--wb-secondary);margin:8px 0}
.extension-notices { display: grid; gap: 8px; margin: 14px 0; }
.extension-notice { display: flex; align-items: flex-start; gap: 9px; color: var(--wb-secondary); font-size: 12px; line-height: 1.7; padding: 8px 2px; }
.extension-notice > svg { flex-shrink: 0; margin-top: 3px; }
.extension-notice p { flex: 1; min-width: 0; margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.extension-notice.error, .extension-notice.warning { color: var(--wb-danger, #a34330); }
.extension-notice button { display: inline-flex; gap: 5px; align-items: center; flex-shrink: 0; border: 1px solid var(--wb-line); border-radius: 7px; padding: 3px 8px; color: var(--wb-text); background: var(--wb-surface); }
.extension-notice button:hover { background: var(--wb-hover); }
.extension-notice button:focus-visible { outline: 2px solid var(--wb-brand); outline-offset: 2px; }
@media (max-width: 600px) { .extension-notice { flex-wrap: wrap; } .extension-notice button { margin-left: 23px; } }
</style>
