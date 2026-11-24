<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount, inject } from 'vue';
import {extensionDisplayKey} from '@/lib/extension-presentation';
import ActivityLabel from './ActivityLabel.vue';
import { responseDuration, formatResponseDuration, type ResponseTiming } from '@/lib/response-timing';
const props = defineProps<{ timing?: ResponseTiming; running?: boolean; label?: string; icon?: string; settled?: boolean; total?: boolean }>();
const now = ref(Date.now()); let timer: ReturnType<typeof setInterval> | undefined;
const active = computed(() => !props.total && !props.settled && (!!props.running || props.timing?.status === 'waiting'));
const display=inject(extensionDisplayKey,undefined);
const indicator=computed(()=>display?.value.workingIndicator);
const customFrame=computed(()=>{const frames=indicator.value?.frames||[];return frames.length?frames[Math.floor(now.value/(indicator.value?.interval||120))%frames.length]:'';});
const ticking = computed(() => active.value || ['queued','running','waiting'].includes(props.timing?.status || ''));
watch([ticking,()=>indicator.value?.interval], ([value]) => { clearInterval(timer); now.value = Date.now(); if (value) timer = setInterval(() => now.value = Date.now(), indicator.value?Math.max(80,indicator.value.interval):1000); }, { immediate: true });
onBeforeUnmount(() => clearInterval(timer));
const duration = computed(() => responseDuration(props.timing, now.value));
const totalLabel = computed(() => !props.timing ? '执行过程' : ticking.value ? '已用时' : props.timing.status === 'cancelled' || props.timing.status === 'interrupted' ? '已停止 · 总用时' : props.timing.status === 'failed' ? '未完成 · 总用时' : '总用时');
</script>
<template>
  <span v-if="!active || display?.workingVisible!==false || timing?.status==='waiting'" class="response-progress" :class="{ active, 'total-time': total }" :role="total ? 'timer' : 'status'" :aria-live="total ? 'off' : 'polite'">
    <span v-if="active && indicator" aria-hidden="true">{{customFrame}}</span>
    <Icon v-else-if="active && icon" :name="display?.workingMessage ? 'Sparkles' : icon" :size="14" />
    <span v-else-if="active" class="progress-dot" aria-hidden="true" />
    <ActivityLabel class="progress-label" :active="active" :text="total ? totalLabel : active ? (timing?.status !== 'waiting' && display?.workingMessage) || label || '正在处理' : timing?.status === 'cancelled' || timing?.status === 'interrupted' ? '已停止' : timing?.status === 'failed' ? '未完成' : '用时'" />
    <span v-if="duration != null" class="progress-time">{{ formatResponseDuration(duration) }}</span>
  </span>
</template>
<style scoped>
.response-progress { display: inline-flex; align-items: center; gap: 8px; color: var(--wb-tertiary); font-size: 12px; line-height: 24px; }
.progress-time { font-variant-numeric: tabular-nums; white-space: nowrap; }
.total-time { color:var(--wb-secondary); gap:6px; }
.progress-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--wb-primary); animation: progress-breathe 1.8s ease-in-out infinite; }

@keyframes progress-breathe { 50% { opacity: .35; transform: scale(.75); } }

@media (prefers-reduced-motion: reduce) { .progress-dot { animation:none; } }
</style>
