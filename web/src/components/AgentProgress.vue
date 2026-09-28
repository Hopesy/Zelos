<script lang="ts">
export type { ExecutionState, AgentToolView } from "@/lib/agent-types";
</script>
<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type { ExecutionState, AgentToolView, SkillResourceView, DocumentReviewView } from "@/lib/agent-types";
import ToolExecutionRow from "./ToolExecutionRow.vue";
import AgentSkillResources from "./AgentSkillResources.vue";
import AgentDocumentReviews from "./AgentDocumentReviews.vue";
const props = defineProps<{
  state?: ExecutionState;
  running: boolean;
  queued?: boolean;
  tools: AgentToolView[];
  runs?: ExecutionState[];
  selectedRun?: string;
  skillResources?: SkillResourceView[];
  documentReviews?: DocumentReviewView[];
}>();
const emit = defineEmits<{ selectRun: [id: string]; openFile: [id: string] }>();
const expanded = ref(props.running),
  allTools = ref(false);
watch(
  () => props.running,
  (value) => {
    expanded.value = value;
  },
);
const completed = computed(
  () => props.state?.steps?.filter((s) => s.status === "completed").length || 0,
);
const activeTool = computed(() =>
  [...props.tools].reverse().find((t) => !t.done && !t.awaitingApproval),
);
const visibleTools = computed(() =>
  allTools.value ? props.tools : props.tools.slice(-3),
);
const special = computed(() =>
  ["retrying", "compacting", "verifying"].includes(props.state?.phase || ""),
);
const phaseLabel = computed(() => {
  if (props.queued) return "任务已排队";
  if (!props.running)
    return props.state?.outcome === "completed"
      ? "执行完成"
      : props.state?.outcome === "waiting"
        ? "等待你的答复"
        : props.state?.phase === "halted"
          ? "执行需要处理"
          : "进度已保存";
  if (props.state?.phase === "retrying") return "正在重新连接模型";
  if (props.state?.phase === "compacting") return "正在整理对话上下文";
  if (props.state?.phase === "verifying") return "正在检查交付结果";
  return (
    activeTool.value?.label ||
    props.state?.steps?.find((s) => s.status === "running")?.title ||
    "正在分析你的任务"
  );
});
const subtitle = computed(() =>
  props.running
    ? props.queued
      ? "执行位置就绪后会自动开始"
      : props.state?.phase === "retrying"
        ? "已保留进度，将按退避策略继续"
        : props.state?.phase === "compacting"
          ? "保留关键信息，为接下来的步骤准备空间"
          : `${props.tools.filter((t) => t.done && !t.done.error && !t.awaitingApproval).length} 项操作已完成 · 可以随时补充要求`
    : `${props.tools.length} 项执行记录${props.state?.verifiedFiles?.length ? " · " + props.state.verifiedFiles.length + " 份成果已检查" : ""}`,
);
watch(
  () => props.state?.runId,
  () => {
    allTools.value = false;
  },
);
</script>
<template>
  <section
    v-if="state?.phase || tools.length || running"
    :class="[
      'agent-activity',
      { 'is-live': running, 'is-recovering': special },
    ]"
    aria-label="智能体执行状态"
  >
    <div v-if="runs && runs.length > 1" class="run-history">
      <Icon name="History" :size="13" /><label for="agent-run-select"
        >执行历史</label
      ><select
        id="agent-run-select"
        :value="selectedRun || runs.at(-1)?.runId"
        @change="emit('selectRun', ($event.target as HTMLSelectElement).value)"
      >
        <option
          v-for="(run, index) in runs"
          :key="run.runId"
          :value="run.runId"
        >
          第 {{ index + 1 }} 次执行{{
            run.startedAt
              ? " · " +
                new Date(run.startedAt).toLocaleString("zh-CN", {
                  month: "numeric",
                  day: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })
              : ""
          }}{{ index === runs.length - 1 ? "（最新）" : "" }}
        </option>
      </select>
    </div>
    <button
      class="activity-heading"
      :aria-expanded="expanded"
      aria-controls="agent-activity-detail"
      @click="expanded = !expanded"
    >
      <span class="activity-symbol" aria-hidden="true"
        ><BrandMark v-if="running" :size="22" /><Icon
          v-else
          :name="
            state?.outcome === 'completed'
              ? 'CheckCheck'
              : state?.outcome === 'waiting'
                ? 'MessageCircleQuestion'
                : 'Pause'
          "
          :size="18"
      /></span>
      <span class="activity-copy"
        ><span class="activity-title"
          ><Transition name="phase"
            ><b :key="phaseLabel">{{ phaseLabel }}</b></Transition
          ></span
        ><small>{{ subtitle }}</small></span
      >
      <span v-if="running" class="activity-live" aria-hidden="true"
        ><i /><i /><i
      /></span>
      <Icon
        name="ChevronDown"
        :size="15"
        :class="['activity-chevron', { expanded }]"
      />
    </button>
    <div v-if="running" class="activity-track" aria-hidden="true">
      <span
        :class="{ determinate: state?.steps?.length }"
        :style="
          state?.steps?.length
            ? {
                width: `${Math.max(3, (completed / state.steps.length) * 100)}%`,
              }
            : {}
        "
      />
    </div>
    <div
      id="agent-activity-detail"
      :class="['activity-collapse', { expanded }]"
      :inert="!expanded"
      :aria-hidden="!expanded"
    >
      <div class="activity-inner">
        <div class="activity-body">
          <AgentSkillResources v-if="skillResources?.length" :skills="skillResources" />
          <details
            v-if="state?.steps?.length"
            class="plan-section"
            :open="running"
          >
            <summary class="activity-section-label">
              <span>执行计划</span
              ><span>{{ completed }} / {{ state.steps.length }}</span>
            </summary>
            <TransitionGroup name="step" tag="ol" class="execution-steps"
              ><li
                v-for="step in state.steps"
                :key="step.id"
                :class="{
                  complete: step.status === 'completed',
                  current: step.status === 'running' && running,
                }"
              >
                <span class="step-marker"
                  ><Icon
                    :name="
                      step.status === 'completed'
                        ? 'Check'
                        : step.status === 'running' && running
                          ? 'LoaderCircle'
                          : 'Circle'
                    "
                    :size="13"
                /></span>
                <div>
                  <b>{{ step.title }}</b>
                  <p v-if="step.evidence && !running">{{ step.evidence }}</p>
                </div>
              </li></TransitionGroup
            >
          </details>
          <div v-if="tools.length" class="tools-section">
            <div class="activity-section-label">
              <span
                >操作记录 <small>{{ tools.length }}</small></span
              ><button v-if="tools.length > 3" @click="allTools = !allTools">
                {{ allTools ? "收起记录" : `查看全部 ${tools.length} 项` }}
              </button>
            </div>
            <TransitionGroup name="step" tag="div" class="execution-tools"
              ><ToolExecutionRow
                v-for="tool in visibleTools"
                :key="tool.id"
                :tool="tool"
                :running="running"
            /></TransitionGroup>
          </div>
          <AgentDocumentReviews v-if="documentReviews?.length" :reviews="documentReviews" @open="emit('openFile', $event)" />
          <details v-if="state?.checks?.length" class="verification-section">
            <summary>
              <Icon name="ShieldCheck" :size="14" /><span>交付检查</span
              ><small
                >{{ state.checks.filter((c) => c.passed).length }} /
                {{ state.checks.length }} 项通过</small
              ><Icon name="ChevronDown" :size="13" />
            </summary>
            <div
              v-for="check in state.checks"
              :key="check.label"
              class="verification-item"
            >
              <Icon :name="check.passed ? 'Check' : 'CircleAlert'" :size="14" />
              <div>
                <b>{{ check.label }}</b
                ><small>{{ check.evidence }}</small>
              </div>
            </div>
            <p v-if="state.verifiedFiles?.length" class="verification-note">
              已检查
              {{ state.verifiedFiles.length }}
              份成果文件的存在性与大小，内容检查见上方证据。
            </p>
          </details>
          <p v-if="state?.summary" class="execution-summary">
            {{ state.summary }}
          </p>
          <div v-if="state?.policy" class="activity-footer">
            <span>{{ state.turns }}/{{ state.policy.maxTurns }} 轮</span
            ><span>{{ state.tools }}/{{ state.policy.maxTools }} 次工具</span
            ><span>{{ (state.tokens || 0).toLocaleString() }} token</span
            ><span v-if="state.context?.percent != null"
              >上下文 {{ Math.round(state.context.percent) }}%</span
            ><span v-if="state.retryCount">重试 {{ state.retryCount }} 次</span
            ><span v-if="state.compactions"
              >整理 {{ state.compactions }} 次</span
            >
          </div>
        </div>
      </div>
    </div>
  </section>
</template>
<style scoped src="./AgentProgress.css"></style>
