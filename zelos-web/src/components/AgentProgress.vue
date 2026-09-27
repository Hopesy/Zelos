<script lang="ts">
export type { ExecutionState, AgentToolView } from "@/lib/agent-types";
</script>
<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type { ExecutionState, AgentToolView } from "@/lib/agent-types";
import ToolExecutionRow from "./ToolExecutionRow.vue";
const props = defineProps<{
  state?: ExecutionState;
  running: boolean;
  queued?: boolean;
  tools: AgentToolView[];
  runs?: ExecutionState[];
  selectedRun?: string;
}>();
const emit = defineEmits<{ selectRun: [id: string] }>();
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
  [...props.tools].reverse().find((t) => !t.done),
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
    return props.state?.outcome === "completed" ? "执行完成" : "执行进度已保存";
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
          : "Zelos 正在工作，你可以随时补充要求"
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
      <span :class="['activity-orb', { settled: !running }]" aria-hidden="true"
        ><span class="orb-ring" /><span class="orb-core"
          ><Icon
            :name="
              running
                ? special
                  ? 'Brain'
                  : 'Sparkles'
                : state?.outcome === 'completed'
                  ? 'Check'
                  : 'Pause'
            "
            :size="17" /></span
      ></span>
      <span class="activity-copy"
        ><span class="activity-title"
          ><Transition name="phase"
            ><b :key="phaseLabel">{{ phaseLabel }}</b></Transition
          ></span
        ><small>{{ subtitle }}</small></span
      >
      <span v-if="running" class="activity-live"
        ><i /><span>{{ queued ? "排队中" : "执行中" }}</span></span
      >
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
    >
      <div class="activity-inner">
        <div class="activity-body">
          <div v-if="state?.steps?.length" class="plan-section">
            <div class="activity-section-label">
              <span>执行计划</span
              ><span>{{ completed }} / {{ state.steps.length }}</span>
            </div>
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
          </div>
          <div v-if="tools.length" class="tools-section">
            <div class="activity-section-label">
              <span>执行记录</span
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
          <div v-if="state?.checks?.length" class="verification-section">
            <div class="activity-section-label">
              <span>交付检查</span
              ><span
                >{{ state.checks.filter((c) => c.passed).length }} 项通过</span
              >
            </div>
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
              {{
                state.verifiedFiles.length
              }}
              份成果文件的存在性与大小，内容检查见上方证据。
            </p>
          </div>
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
<style scoped>
.activity-title {
  display: grid;
  min-height: 20px;
}
.activity-title b {
  grid-area: 1/1;
}
.run-history {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 18px;
  border-bottom: 1px solid var(--wb-line);
  font-size: 10px;
  color: var(--wb-tertiary);
}
.run-history select {
  margin-left: auto;
  background: transparent;
  max-width: 75%;
  padding: 3px;
  color: var(--wb-secondary);
}
.agent-activity {
  --activity-accent: var(--wb-brand, #00a98f);
  border: 1px solid var(--wb-line);
  border-radius: 16px;
  margin: 22px 0;
  background: var(--wb-surface, var(--popover));
  overflow: hidden;
  transition:
    border-color 0.3s,
    box-shadow 0.3s;
}
.agent-activity.is-live {
  border-color: color-mix(in srgb, var(--activity-accent) 23%, var(--wb-line));
  box-shadow: 0 3px 20px
    color-mix(in srgb, var(--activity-accent) 4%, transparent);
}
.activity-heading {
  display: flex;
  align-items: center;
  gap: 13px;
  width: 100%;
  padding: 17px 18px;
  text-align: left;
  min-height: 76px;
}
.activity-heading:focus-visible {
  outline: 2px solid var(--activity-accent);
  outline-offset: -3px;
  border-radius: 14px;
}
.activity-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.activity-copy b {
  font-size: 13px;
  font-weight: 550;
  line-height: 20px;
  overflow-wrap: anywhere;
}
.activity-copy small {
  font-size: 11px;
  color: var(--wb-tertiary);
  line-height: 16px;
}
.activity-orb {
  width: 36px;
  height: 36px;
  position: relative;
  display: grid;
  place-items: center;
  flex-shrink: 0;
}
.orb-core {
  width: 30px;
  height: 30px;
  border-radius: 10px;
  display: grid;
  place-items: center;
  background: color-mix(in srgb, var(--activity-accent) 10%, transparent);
  color: var(--activity-accent);
  animation: orb-breathe 2.6s ease-in-out infinite;
}
.orb-ring {
  position: absolute;
  inset: 0;
  border-radius: 50%;
  border: 1px solid transparent;
  border-top-color: color-mix(in srgb, var(--activity-accent) 48%, transparent);
  border-right-color: color-mix(
    in srgb,
    var(--activity-accent) 15%,
    transparent
  );
  animation: orbit 3s linear infinite;
}
.settled .orb-ring {
  display: none;
}
.settled .orb-core {
  animation: none;
}
.activity-live {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--activity-accent);
  font-size: 10px;
  white-space: nowrap;
}
.activity-live i {
  height: 5px;
  width: 5px;
  border-radius: 50%;
  background: currentColor;
  animation: dot-breathe 1.8s ease-in-out infinite;
}
.activity-chevron {
  color: var(--wb-tertiary);
  transition: transform 0.25s;
}
.activity-chevron.expanded {
  transform: rotate(180deg);
}
.activity-track {
  height: 2px;
  background: color-mix(in srgb, var(--activity-accent) 6%, transparent);
  overflow: hidden;
}
.activity-track span {
  display: block;
  width: 28%;
  height: 100%;
  background: linear-gradient(
    90deg,
    transparent,
    var(--activity-accent),
    transparent
  );
  animation: flow 2.4s ease-in-out infinite;
}
.activity-track span.determinate {
  animation: none;
  background: var(--activity-accent);
  transition: width var(--wb-motion-progress) var(--wb-ease-out);
}
.activity-collapse {
  display: grid;
  grid-template-rows: 0fr;
  opacity: 0;
  transition:
    grid-template-rows var(--wb-motion-expand) var(--wb-ease-out),
    opacity 0.2s;
}
.activity-collapse.expanded {
  grid-template-rows: 1fr;
  opacity: 1;
}
.activity-inner {
  overflow: hidden;
  min-height: 0;
}
.activity-body {
  padding: 0 18px 14px;
}
.activity-section-label {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 10px;
  color: var(--wb-tertiary);
  letter-spacing: 0.04em;
  margin: 15px 0 10px;
}
.activity-section-label button {
  color: var(--activity-accent);
  font-size: 10px;
  padding: 3px;
}
.execution-steps {
  padding: 0;
  margin: 0;
  list-style: none;
}
.execution-steps li {
  position: relative;
  display: flex;
  gap: 11px;
  padding: 0 0 17px;
  font-size: 12px;
}
.execution-steps li:not(:last-child):before {
  content: "";
  position: absolute;
  top: 19px;
  bottom: 1px;
  left: 8px;
  width: 1px;
  background: var(--wb-line);
}
.step-marker {
  height: 18px;
  width: 18px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  flex-shrink: 0;
  color: var(--wb-tertiary);
  background: var(--wb-panel);
}
.complete .step-marker,
.current .step-marker {
  color: var(--activity-accent);
  background: color-mix(in srgb, var(--activity-accent) 9%, transparent);
}
.execution-steps b {
  font-weight: 500;
  line-height: 18px;
}
.execution-steps p {
  font-size: 11px;
  color: var(--wb-tertiary);
  margin-top: 5px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.current .step-marker svg,
.working .tool-symbol svg {
  animation: orbit 1.3s linear infinite;
}
.execution-tools {
  display: grid;
  gap: 3px;
  max-height: 330px;
  overflow: auto;
  overflow-anchor: none;
}
.execution-tool {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 10px;
  border-radius: 8px;
  font-size: 11px;
  transition: background var(--wb-motion-state);
}
.execution-tool.working {
  background: color-mix(in srgb, var(--activity-accent) 5%, transparent);
}
.tool-symbol {
  color: var(--activity-accent);
  display: grid;
  place-items: center;
  width: 17px;
}
.failed .tool-symbol,
.failed .tool-state {
  color: #bd6b46;
}
.tool-copy {
  display: flex;
  gap: 9px;
  align-items: baseline;
  flex: 1;
  min-width: 0;
}
.tool-copy b {
  font-weight: 450;
  white-space: nowrap;
}
.tool-copy code {
  font-size: 10px;
  color: var(--wb-tertiary);
  white-space: nowrap;
  text-overflow: ellipsis;
  overflow: hidden;
}
.tool-state {
  font-size: 10px;
  color: var(--wb-tertiary);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.working .tool-state {
  color: var(--activity-accent);
}
.verification-section {
  border-top: 1px solid var(--wb-line);
  margin-top: 12px;
}
.verification-item {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  padding: 7px 0;
  font-size: 12px;
}
.verification-item svg {
  margin-top: 2px;
  color: var(--activity-accent);
}
.verification-item b {
  font-weight: 500;
}
.verification-item small {
  display: block;
  margin-top: 4px;
  color: var(--wb-tertiary);
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.verification-note {
  font-size: 10px;
  color: var(--wb-tertiary);
  line-height: 1.6;
  margin: 10px 0;
}
.execution-summary {
  font-size: 12px;
  line-height: 1.8;
  margin: 12px 0;
  white-space: pre-wrap;
  color: var(--wb-secondary);
}
.activity-footer {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 16px;
  font-size: 10px;
  color: var(--wb-tertiary);
  border-top: 1px solid var(--wb-line);
  padding-top: 11px;
  margin-top: 12px;
  font-variant-numeric: tabular-nums;
}
.step-enter-active,
.step-leave-active {
  transition:
    opacity 0.25s,
    transform 0.3s;
}
.step-enter-from,
.step-leave-to {
  opacity: 0;
  transform: translateY(5px);
}
.step-move {
  transition: transform 0.3s;
}
.phase-enter-active,
.phase-leave-active {
  transition:
    opacity var(--wb-motion-fast),
    transform 0.16s;
}
.phase-enter-from {
  opacity: 0;
  transform: translateY(3px);
}
.phase-leave-to {
  opacity: 0;
  transform: translateY(-3px);
}
@keyframes orbit {
  to {
    transform: rotate(360deg);
  }
}
@keyframes orb-breathe {
  50% {
    transform: scale(0.92);
    opacity: 0.75;
  }
}
@keyframes dot-breathe {
  50% {
    opacity: 0.35;
  }
}
@keyframes flow {
  from {
    transform: translateX(-100%);
  }
  to {
    transform: translateX(460%);
  }
}
@media (max-width: 600px) {
  .activity-heading {
    padding: 14px 12px;
    gap: 9px;
  }
  .activity-body {
    padding: 0 12px 12px;
  }
  .activity-live span {
    display: none;
  }
  .tool-copy {
    flex-direction: column;
    gap: 3px;
  }
  .tool-copy code {
    max-width: 100%;
  }
}
@media (prefers-reduced-motion: reduce) {
  *,
  *:before,
  *:after {
    animation: none !important;
    transition: none !important;
  }
  .activity-track span:not(.determinate) {
    width: 100%;
    opacity: 0.3;
  }
}
</style>
