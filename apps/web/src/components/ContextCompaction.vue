<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import ActivityLabel from './ActivityLabel.vue';
import type { ContextCompaction } from '@/lib/context-compactions';
import { formatResponseDuration } from '@/lib/response-timing';

const props = defineProps<{ record: ContextCompaction; running?: boolean }>();
const now = ref(Date.now());
const active = computed(() => !!props.running && ['running', 'waiting'].includes(props.record.status));
const status = computed(() => !active.value && ['running', 'waiting'].includes(props.record.status) ? 'interrupted' : props.record.status);
const automatic = computed(() => !['manual', 'extension'].includes(props.record.reason || ''));
const title = computed(() => {
  if (status.value === 'completed') return automatic.value ? '上下文已自动压缩' : '上下文已压缩';
  if (status.value === 'failed') return '上下文压缩失败';
  if (status.value === 'cancelled') return '上下文压缩已取消';
  if (status.value === 'interrupted') return '上下文压缩已中断';
  if (status.value === 'waiting') {
    const seconds = Math.max(0, Math.ceil(((props.record.retryAt || now.value) - now.value) / 1000));
    return seconds ? `压缩请求暂时失败，${seconds} 秒后重试` : '正在重新连接压缩服务';
  }
  return automatic.value ? '正在自动压缩上下文' : '正在压缩上下文';
});
const reason = computed(() => ({ threshold: '上下文达到自动压缩阈值', overflow: '上下文超出模型容量', manual: '手动触发', extension: '扩展触发' })[props.record.reason || ''] || '自动整理较早的对话，为后续执行保留空间');
const duration = computed(() => {
  const end = active.value ? now.value : props.record.finishedAt;
  return end != null && props.record.startedAt > 0 ? formatResponseDuration(Math.max(0, end - props.record.startedAt)) : undefined;
});
const timestamp = computed(() => props.record.startedAt > 0 ? new Date(props.record.startedAt).toLocaleString('zh-CN', { hour12: false }) : '');
const tokens = (value?: number) => value != null && Number.isFinite(value) && value >= 0 ? Math.round(value).toLocaleString('zh-CN') : undefined;
let timer: ReturnType<typeof setInterval> | undefined;
watch(active, value => {
  clearInterval(timer); now.value = Date.now();
  if (value) timer = setInterval(() => now.value = Date.now(), 1000);
}, { immediate: true });
onBeforeUnmount(() => clearInterval(timer));
</script>

<template>
  <details class="context-compaction" :class="{ 'is-active': active, 'is-failed': status === 'failed' }" :data-status="status" :data-compaction-id="record.id">
    <summary :aria-label="title" :aria-busy="active">
      <span class="compaction-icon" aria-hidden="true"><Icon :name="status === 'failed' ? 'CircleAlert' : 'Minimize2'" :size="15" /></span>
      <span role="status" aria-live="polite"><ActivityLabel :text="title" :active="active" /></span>
      <span v-if="status === 'completed' && tokens(record.tokensBefore)" class="compaction-tokens">
        {{ tokens(record.tokensBefore) }}<template v-if="tokens(record.estimatedTokensAfter)"> → 约 {{ tokens(record.estimatedTokensAfter) }}</template> tokens
      </span>
      <span v-if="duration" class="compaction-duration">{{ duration }}</span>
      <Icon name="ChevronRight" :size="12" class="compaction-chevron" />
    </summary>
    <div class="compaction-details">
      <p>{{ reason }}<template v-if="timestamp"> · <time>{{ timestamp }}</time></template></p>
      <p v-if="record.attempt">摘要请求重试 {{ record.attempt }}<template v-if="record.maxAttempts"> / {{ record.maxAttempts }}</template> 次</p>
      <p v-if="record.error" class="compaction-error">{{ record.error }}</p>
      <p>原始聊天记录已保留。</p>
      <template v-if="record.summary">
        <h4>压缩摘要</h4><pre>{{ record.summary }}</pre>
        <p v-if="record.summaryTruncated">此处展示摘要节选，完整内容保存在原生会话记录中。</p>
      </template>
    </div>
  </details>
</template>

<style scoped>
.context-compaction{margin:12px 0;color:var(--wb-tertiary);font-size:12px;line-height:1.7}
summary{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-height:30px;width:fit-content;max-width:100%;list-style:none;cursor:pointer;border-radius:6px}
summary::-webkit-details-marker{display:none}summary:focus-visible{outline:2px solid var(--z-focus-line);outline-offset:3px}
summary>[role=status]{min-width:0;max-width:100%}
.compaction-icon{display:flex;align-items:center;justify-content:center;width:24px;height:24px;border:1px solid var(--wb-line);border-radius:6px;flex-shrink:0;background:var(--wb-panel);color:var(--wb-secondary)}
.is-active{color:var(--wb-secondary)}.is-active .compaction-icon{color:var(--z-caution);border-color:color-mix(in srgb,var(--z-caution) 28%,var(--wb-line));background:var(--z-caution-soft);animation:context-compress 1.8s ease-in-out infinite}
.is-failed summary,.compaction-error{color:var(--z-danger)}
.compaction-tokens,.compaction-duration{font-size:11px;font-variant-numeric:tabular-nums;color:var(--wb-tertiary)}
.compaction-chevron{flex-shrink:0;transition:transform .15s}.context-compaction[open] .compaction-chevron{transform:rotate(90deg)}
.compaction-details{margin:7px 0 0 11px;padding:2px 0 2px 18px;border-left:1.5px solid var(--z-border-strong);overflow-wrap:anywhere}
.compaction-details p{margin:4px 0}.compaction-details h4{font-size:12px;font-weight:500;color:var(--wb-secondary);margin:10px 0 4px}
.compaction-details pre{max-height:280px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;margin:0;color:var(--wb-secondary);font-family:inherit;font-size:12px;line-height:1.7}
@keyframes context-compress{0%,100%{transform:scale(1);opacity:1}50%{transform:scale(.82);opacity:.55}}
@media(prefers-reduced-motion:reduce){.is-active .compaction-icon{animation:none}.compaction-chevron{transition:none}}
</style>
