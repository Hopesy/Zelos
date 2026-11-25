<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { recoveryLabel, type RecoveryState } from '@/lib/agent-recovery';
const props = defineProps<{ recovery?: RecoveryState; running?: boolean }>();
const now = ref(Date.now());
const active = computed(() => !!props.running && ['waiting', 'running'].includes(props.recovery?.status || ''));
const label = computed(() => props.recovery ? recoveryLabel(props.recovery, now.value, !!props.running) : '');
let timer: ReturnType<typeof setInterval> | undefined;
watch(() => active.value && props.recovery?.status === 'waiting', value => {
  clearInterval(timer); now.value = Date.now();
  if (value) timer = setInterval(() => now.value = Date.now(), 500);
}, { immediate: true });
onBeforeUnmount(() => clearInterval(timer));
</script>
<template>
  <details v-if="recovery && recovery.status !== 'completed'" :key="recovery.id" class="recovery-notice" :class="{ 'is-active': active, 'is-failed': recovery.status === 'failed' }">
    <summary :aria-label="label" :title="recovery.error ? '查看连接详情' : label">
      <Icon :name="active ? 'LoaderCircle' : recovery.status === 'failed' ? 'CircleAlert' : recovery.kind === 'compaction' ? 'Minimize2' : recovery.kind === 'branch' ? 'GitBranch' : 'RefreshCw'" :size="13" :class="{ spin: active }" />
      <span role="status">{{ label }}</span><small v-if="recovery.attempt">{{ recovery.status === 'waiting' || recovery.status === 'running' ? `第 ${recovery.attempt}/${recovery.maxAttempts} 次重试` : `重试 ${recovery.attempt} 次` }}</small>
      <Icon v-if="recovery.error" name="ChevronRight" :size="12" class="recovery-chevron" />
    </summary>
    <p v-if="recovery.error">{{ recovery.error }}</p>
    <p v-else>{{ recovery.kind === 'branch' ? '分支摘要保留离开分支的信息，原分支仍可从会话树查看。' : recovery.kind === 'compaction' ? '整理模型上下文不会删除原始聊天记录。' : '原始尝试保留在处理过程中，后续回复使用恢复后的结果。' }}</p>
  </details>
</template>
<style scoped>
.recovery-notice{margin:6px 0 10px;color:var(--wb-tertiary);font-size:11px;line-height:1.7}.recovery-notice summary{display:flex;align-items:center;gap:7px;flex-wrap:wrap;width:fit-content;max-width:100%;list-style:none;cursor:pointer;border-radius:5px;min-height:26px}.recovery-notice summary::-webkit-details-marker{display:none}.recovery-notice summary>svg{flex-shrink:0}.recovery-notice small{font-size:10px;font-variant-numeric:tabular-nums}.recovery-notice p{margin-top:5px;padding-left:20px;overflow-wrap:anywhere;white-space:pre-wrap}.is-active{color:var(--wb-secondary)}.is-failed{color:var(--destructive)}.recovery-chevron{opacity:0;transition:transform .15s,opacity .15s}summary:hover .recovery-chevron,summary:focus-visible .recovery-chevron{opacity:1}.recovery-notice[open] .recovery-chevron{transform:rotate(90deg)}summary:focus-visible{outline:2px solid var(--z-focus-line);outline-offset:2px}.spin{animation:recovery-spin 1.5s linear infinite}@keyframes recovery-spin{to{transform:rotate(360deg)}}@media(prefers-reduced-motion:reduce){.spin{animation:none}.recovery-chevron{transition:none}}
</style>
