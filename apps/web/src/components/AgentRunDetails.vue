<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount, useId } from 'vue';
import type { ResponseExecution } from '@/lib/response-execution';
import { responseDuration, formatResponseDuration } from '@/lib/response-timing';
import AgentSkillResources from './AgentSkillResources.vue';
import AgentDocumentReviews from './AgentDocumentReviews.vue';
import ToolExecutionRow from './ToolExecutionRow.vue';
import {api} from '@/lib/api';
const props = withDefaults(defineProps<{ execution?: ResponseExecution; running: boolean; queued?: boolean;taskId?:string }>(), {
  execution: () => ({ runs: [], usage: { turns: 0, tools: 0, tokens: 0, retryCount: 0, compactions: 0 }, skillResources: [], documentReviews: [], internalTools: [] }),
});
const expanded = ref(false), detailsId = useId();
const exporting=ref(false),exportError=ref('');
async function diagnostics(){
 if(!props.taskId||exporting.value)return;const taskId=props.taskId;exporting.value=true;exportError.value='';
 try{const value=await api(`/tasks/${taskId}/context/diagnostics`);if(taskId!==props.taskId)return;
  const url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:'application/json'})),link=document.createElement('a');link.href=url;link.download=`zelos-diagnostics-${taskId}.json`;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }catch(error){if(taskId===props.taskId)exportError.value=(error as Error).message;}finally{exporting.value=false;}
}
defineEmits<{ openFile: [id: string] }>();
const state = computed(() => props.execution.state);
const timing = computed(() => props.execution.timing);
const now = ref(Date.now());
let clock: ReturnType<typeof setInterval> | undefined;
const ticking = computed(() => timing.value?.startedAt != null && timing.value.endedAt == null && ['queued', 'running', 'waiting'].includes(timing.value.status));
watch(ticking, value => {
  clearInterval(clock);
  now.value = Date.now();
  if (value) clock = setInterval(() => { now.value = Date.now(); }, 1000);
}, { immediate: true });
onBeforeUnmount(() => clearInterval(clock));
const duration = computed(() => responseDuration(timing.value, now.value));
const hasDetails = computed(() => duration.value != null || props.execution.runs.length || props.execution.documentReviews.length || props.execution.internalTools.length);
const completed = computed(() => state.value?.steps?.filter(step => step.status === 'completed').length || 0);
const failedChecks = computed(() => (state.value?.checks?.filter(check => !check.passed).length || 0) + props.execution.documentReviews.filter(review => !review.passed).length);
const hasRecords = computed(() => props.execution.usage.turns || props.execution.usage.retryCount || props.execution.usage.compactions || props.execution.skillResources.length || props.execution.internalTools.length || props.execution.runs.length > 1 || state.value?.summary);
// Normal progress already has its place in the message stream.
const notice = computed(() => !props.running ? '' : props.queued ? '任务已排队，就绪后自动开始。' : state.value?.recovery ? '' : state.value?.phase === 'retrying' ? '连接中断，正在重试…' : state.value?.phase === 'compacting' ? '正在整理上下文…' : '');
</script>
<template>
  <p v-if="notice" class="run-notice" role="status">{{ notice }}</p>
  <section v-if="hasDetails || $slots.actions" class="agent-run-details">
    <div class="run-details-heading">
    <button v-if="hasDetails" type="button" class="run-details-trigger" :aria-expanded="expanded" :aria-controls="detailsId" @click="expanded = !expanded">
      <Icon name="History" :size="13" /><span>运行记录</span>
      <span v-if="failedChecks" class="check-warning"><Icon name="CircleAlert" :size="12" />{{ failedChecks }} 项检查异常</span>
      <Icon name="ChevronRight" :size="12" class="disclosure-arrow" />
    </button>
    <slot name="actions" />
    </div>
    <div v-show="expanded" v-if="hasDetails" :id="detailsId" class="run-details-body">
      <div class="run-metrics" aria-label="本次回答统计">
        <span v-if="duration != null" class="response-duration" title="本次回答总用时，包含排队、思考、工具执行和授权等待；继续执行时累计计算。">
          <Icon name="Clock" :size="13" /><strong>{{ formatResponseDuration(duration) }}</strong>
          <small v-if="ticking">{{ timing?.status === 'waiting' || state?.phase === 'waiting' ? '等待中' : '计时中' }}</small>
        </span>
        <span v-if="execution.runs.length" title="本次回答累计工具调用次数"><Icon name="Code2" :size="13" /><strong>{{ execution.usage.tools.toLocaleString() }}</strong>次工具</span>
        <span v-if="execution.runs.length" title="本次回答累计 token 用量"><strong>{{ execution.usage.tokens.toLocaleString() }}</strong>token</span>
      </div>
      <section v-if="state?.steps?.length" class="detail-section plan-section">
        <h3><Icon name="ListTree" :size="13" /><span>计划进度</span><small>{{ completed }}/{{ state.steps.length }}</small></h3>
        <ol class="execution-steps">
          <li v-for="step in state.steps" :key="step.id" :class="{ complete: step.status === 'completed', current: step.status === 'running' && running }">
            <Icon :name="step.status === 'completed' ? 'CircleCheck' : step.status === 'running' && running ? 'LoaderCircle' : 'Circle'" :size="13" />
            <div><b>{{ step.title }}</b><p v-if="step.evidence">{{ step.evidence }}</p></div>
          </li>
        </ol>
      </section>
      <section v-if="state?.checks?.length || execution.documentReviews.length" class="detail-section verification-section">
        <h3><Icon name="ShieldCheck" :size="13" /><span>检查记录</span><small :class="{ 'check-warning': failedChecks }">{{ failedChecks ? failedChecks + ' 项异常' : state?.checks?.length ? state.checks.filter(check => check.passed).length + ' 项通过' : execution.documentReviews.length + ' 项渲染' }}</small></h3>
        <div v-for="check in state?.checks" :key="check.label" class="verification-item" :class="{ failed: !check.passed }">
          <Icon :name="check.passed ? 'Check' : 'CircleAlert'" :size="13" /><div><b>{{ check.label }}</b><p v-if="check.evidence">{{ check.evidence }}</p></div>
        </div>
        <AgentDocumentReviews v-if="execution.documentReviews.length" :reviews="execution.documentReviews" @open="$emit('openFile', $event)" />
      </section>
      <section v-if="hasRecords || taskId" class="detail-section diagnostic-records">
        <h3><Icon name="NotebookPen" :size="13" /><span>诊断记录</span></h3>
        <div class="run-usage"><span v-if="execution.usage.turns">{{ execution.usage.turns }} 轮模型回复</span><span v-if="execution.usage.retryCount">重试 {{ execution.usage.retryCount }} 次</span><span v-if="execution.usage.compactions">整理 {{ execution.usage.compactions }} 次</span></div>
        <AgentSkillResources v-if="execution.skillResources.length" :skills="execution.skillResources" />
        <p v-if="state?.summary" class="execution-summary">{{ state.summary }}</p>
        <section v-for="(run, index) in execution.runs.slice(0, -1)" :key="run.runId" class="previous-run">
          <h4><span>第 {{ index + 1 }} 次执行记录</span><small>{{ run.tools || 0 }} 次工具 · {{ (run.tokens || 0).toLocaleString() }} token</small></h4>
          <p v-if="run.summary">{{ run.summary }}</p>
          <ol v-if="run.steps?.length" class="execution-steps">
            <li v-for="step in run.steps" :key="step.id" :class="{ complete: step.status === 'completed' }"><Icon :name="step.status === 'completed' ? 'CircleCheck' : 'Circle'" :size="12" /><div><b>{{ step.title }}</b><p v-if="step.evidence">{{ step.evidence }}</p></div></li>
          </ol>
          <p v-for="check in run.checks" :key="check.label" :class="{ 'check-warning': !check.passed }">{{ check.passed ? '通过' : '未通过' }} · {{ check.label }}<span v-if="check.evidence">：{{ check.evidence }}</span></p>
        </section>
        <ToolExecutionRow v-for="tool in execution.internalTools" :key="tool.id" :tool="tool" :running="running && tool.runId === state?.runId" />
        <button v-if="taskId" class="diagnostic-export" :disabled="exporting" @click="diagnostics"><Icon :name="exporting?'LoaderCircle':'Download'" :size="13"/>{{exporting?'正在导出…':'导出运行诊断'}}</button><p v-if="exportError" class="check-warning" role="alert">{{exportError}}</p>
      </section>
    </div>
  </section>
</template>
<style scoped>
.diagnostic-export{display:flex;align-items:center;gap:6px;color:var(--wb-secondary);font-size:11px;margin:8px 0 3px;padding:5px 0}.diagnostic-export:hover{color:var(--wb-text)}.diagnostic-export:disabled{opacity:.5;cursor:wait}
.agent-run-details { color: var(--wb-secondary); font-size: 12px; line-height: 1.6; }
.run-details-heading { display:flex; align-items:center; flex-wrap:wrap; gap:4px 16px; margin:8px 0 4px; }.run-details-heading:empty { display:none; }
.run-details-trigger { display:flex; align-items:center; gap:7px; width:fit-content; max-width:100%; min-height:30px; padding:5px 0; color:var(--wb-tertiary); font-size:11px; white-space:nowrap; }
.run-details-trigger:focus-visible { outline:2px solid var(--wb-primary); outline-offset:3px; border-radius:4px; }
.run-details-trigger > svg:first-child { color:var(--wb-tertiary); flex-shrink:0; }
.run-details-trigger:hover { color:var(--wb-text); }
.disclosure-arrow { flex-shrink: 0; opacity: 0; color: var(--wb-tertiary); transition: opacity 150ms, transform 150ms; }
.run-details-trigger:hover > .disclosure-arrow,.run-details-trigger:focus-visible > .disclosure-arrow { opacity:1; }
.run-details-trigger[aria-expanded=true] > .disclosure-arrow { transform:rotate(90deg); }
.run-details-body { padding:2px 0 3px; }
.run-metrics { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 18px; padding: 4px 0 7px; font-size: 11px; font-variant-numeric: tabular-nums; }
.run-metrics > span { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 5px; }
.run-metrics svg, .run-metrics small { color: var(--wb-tertiary); }
.run-metrics strong { color: var(--wb-text); font-weight: 500; }
.detail-section { margin-top:10px; padding-top:8px; border-top:1px solid var(--wb-line); }
.detail-section h3,.previous-run h4 { display:flex; align-items:center; flex-wrap:wrap; gap:7px; margin:0 0 6px; font-size:12px; font-weight:500; }
.detail-section h3 > svg,.detail-section small { color:var(--wb-tertiary); }
.detail-section small { font-size:11px; font-weight:400; }
.execution-steps { list-style: none; display: grid; gap: 9px; margin: 5px 0 10px; padding: 0; }
.execution-steps li, .verification-item { display: flex; align-items: flex-start; gap: 8px; line-height: 1.7; }
.execution-steps li > svg, .verification-item > svg { flex-shrink: 0; margin-top: 4px; color: var(--wb-tertiary); }
.execution-steps .complete > svg, .verification-item > svg { color: var(--z-success); }
.verification-item.failed > svg, .check-warning { color: var(--destructive); }
.check-warning { display: inline-flex; align-items: center; gap: 4px; font-size: 11px; }
.execution-steps .current > svg { animation: step-spin 1.5s linear infinite; }
b { font-weight: 500; }
p { line-height: 1.7; overflow-wrap: anywhere; }
.execution-steps p, .verification-item p, .run-notice { color: var(--wb-tertiary); font-size: 11px; }
.verification-item { padding: 5px 0; }
.execution-summary, .previous-run p { margin: 5px 0; font-size: 11px; }
.run-notice { margin: 6px 0; }
.run-usage { display: flex; flex-wrap: wrap; gap: 5px 12px; color: var(--wb-tertiary); font-size: 11px; font-variant-numeric: tabular-nums; }
.run-usage:not(:empty) { margin: 3px 0 7px; }
.previous-run { margin:10px 0; font-size:11px; }
@keyframes step-spin { to { transform: rotate(360deg); } }
@media (hover: none) { .disclosure-arrow { opacity: 1; } }
@media (prefers-reduced-motion: reduce) { * { animation: none !important; transition: none !important; } }
</style>
