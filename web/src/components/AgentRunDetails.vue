<script setup lang="ts">
import { computed } from 'vue';
import type { ExecutionState, SkillResourceView, DocumentReviewView } from '@/lib/agent-types';
import AgentSkillResources from './AgentSkillResources.vue';
import AgentDocumentReviews from './AgentDocumentReviews.vue';
const props = defineProps<{
  state?: ExecutionState; running: boolean; queued?: boolean; runs: ExecutionState[]; selectedRun?: string;
  skillResources: SkillResourceView[]; documentReviews: DocumentReviewView[];
}>();
defineEmits<{ selectRun: [id: string]; openFile: [id: string] }>();
const hasDetails = computed(() => props.runs.length > 1 || props.state?.steps?.length || props.state?.checks?.length || props.skillResources.length || props.documentReviews.length || props.state?.tokens || props.state?.tools);
const completed = computed(() => props.state?.steps?.filter(step => step.status === 'completed').length || 0);
// Only exceptional waits need their own notice. Normal thinking, answering and
// tool execution already have a position and a status in the message stream.
const notice = computed(() => !props.running ? '' : props.queued ? '任务已排队，执行位置就绪后会自动开始。' : props.state?.phase === 'retrying' ? '模型连接中断，正在重试，已有进度已保留。' : props.state?.phase === 'compacting' ? '正在整理对话上下文，完成后继续。' : '');
</script>
<template>
  <p v-if="notice" class="run-notice" role="status">{{ notice }}</p>
  <details v-if="hasDetails" class="agent-run-details">
    <summary class="run-details-trigger"><Icon name="History" :size="13" /><span>执行详情</span><Icon name="ChevronDown" :size="12" /></summary>
    <div class="run-details-body">
      <div v-if="runs.length > 1" class="run-history">
        <label for="agent-run-select">执行历史</label>
        <select id="agent-run-select" :value="selectedRun || runs.at(-1)?.runId" @change="$emit('selectRun', ($event.target as HTMLSelectElement).value)">
          <option v-for="(run, index) in runs" :key="run.runId" :value="run.runId">第 {{ index + 1 }} 次执行{{ run.startedAt ? ' · ' + new Date(run.startedAt).toLocaleString('zh-CN', {month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}) : '' }}{{ index === runs.length - 1 ? '（最新）' : '' }}</option>
        </select>
      </div>
      <AgentSkillResources v-if="skillResources.length" :skills="skillResources" />
      <details v-if="state?.steps?.length" class="plan-section" :open="running">
        <summary><span>执行计划</span><small>{{ completed }} / {{ state.steps.length }}</small></summary>
        <ol class="execution-steps">
          <li v-for="step in state.steps" :key="step.id" :class="{complete: step.status === 'completed', current: step.status === 'running' && running}">
            <Icon :name="step.status === 'completed' ? 'Check' : step.status === 'running' && running ? 'LoaderCircle' : 'Circle'" :size="13" />
            <div><b>{{ step.title }}</b><p v-if="step.evidence">{{ step.evidence }}</p></div>
          </li>
        </ol>
      </details>
      <AgentDocumentReviews v-if="documentReviews.length" :reviews="documentReviews" @open="$emit('openFile', $event)" />
      <details v-if="state?.checks?.length" class="verification-section">
        <summary><Icon name="ShieldCheck" :size="14" /><span>交付检查</span><small>{{ state.checks.filter(check => check.passed).length }} / {{ state.checks.length }} 项通过</small></summary>
        <div v-for="check in state.checks" :key="check.label" class="verification-item" :class="{failed: !check.passed}">
          <Icon :name="check.passed ? 'Check' : 'CircleAlert'" :size="14" /><div><b>{{ check.label }}</b><p>{{ check.evidence }}</p></div>
        </div>
        <p v-if="state.verifiedFiles?.length" class="run-notice">已检查 {{ state.verifiedFiles.length }} 份成果文件的存在性与大小，内容检查见上方证据。</p>
      </details>
      <p v-if="state?.summary" class="execution-summary">{{ state.summary }}</p>
      <div v-if="state?.policy" class="run-usage"><span>{{ state.turns }}/{{ state.policy.maxTurns }} 轮</span><span>{{ state.tools }}/{{ state.policy.maxTools }} 次工具</span><span>{{ (state.tokens || 0).toLocaleString() }} token</span><span v-if="state.context?.percent != null">上下文 {{ Math.round(state.context.percent) }}%</span><span v-if="state.retryCount">重试 {{ state.retryCount }} 次</span><span v-if="state.compactions">整理 {{ state.compactions }} 次</span></div>
    </div>
  </details>
</template>
<style scoped>
.agent-run-details { margin: 12px 0 24px; color: var(--wb-secondary); font-size: 12px; }
summary { display: flex; align-items: center; gap: 8px; list-style: none; cursor: pointer; padding: 8px 0; }
summary::-webkit-details-marker { display: none; }
summary:focus-visible { outline: 2px solid var(--wb-primary); outline-offset: 3px; border-radius: 4px; }
summary small { margin-left: auto; color: var(--wb-tertiary); font-size: 11px; }
.run-details-trigger { width: fit-content; color: var(--wb-tertiary); font-size: 11px; }
.run-details-trigger:hover { color: var(--wb-text); }
.run-details-trigger > svg:last-child { transition: transform 180ms; }
.agent-run-details[open] > .run-details-trigger > svg:last-child { transform: rotate(180deg); }
.run-details-body { padding: 4px 0 4px 14px; border-left: 1px solid var(--wb-line); }
.run-history { display: flex; align-items: center; gap: 12px; margin-bottom: 10px; font-size: 11px; }
.run-history select { min-width: 0; max-width: 80%; padding: 5px; background: var(--wb-canvas); color: var(--wb-secondary); border: 1px solid var(--wb-line); border-radius: 5px; }
.execution-steps { list-style: none; display: grid; gap: 10px; margin: 5px 0 12px; padding: 0; }
.execution-steps li, .verification-item { display: flex; align-items: flex-start; gap: 8px; line-height: 1.7; }
.execution-steps li > svg, .verification-item > svg { flex-shrink: 0; margin-top: 4px; color: var(--wb-tertiary); }
.execution-steps .complete > svg, .verification-item > svg { color: var(--z-success); }
.verification-item.failed > svg { color: var(--destructive); }
.execution-steps .current > svg { animation: step-spin 1.5s linear infinite; }
b { font-weight: 500; }
p { line-height: 1.8; overflow-wrap: anywhere; }
.execution-steps p, .verification-item p, .run-notice { color: var(--wb-tertiary); font-size: 11px; }
.verification-section { margin-top: 8px; }
.verification-item { padding: 7px 0; }
.execution-summary { margin: 10px 0; }
.run-notice { margin: 10px 0; }
.run-usage { display: flex; flex-wrap: wrap; gap: 5px 14px; color: var(--wb-tertiary); font-size: 10px; margin-top: 12px; font-variant-numeric: tabular-nums; }
@keyframes step-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { * { animation: none !important; transition: none !important; } }
</style>
