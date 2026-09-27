<script setup lang="ts">
import { computed, ref } from "vue";
import type { AgentToolView, Diagnostic } from "@/lib/agent-types";
const props = defineProps<{ tool: AgentToolView; running: boolean }>();
const expanded = ref(false),
  mounted = ref(false),
  tab = ref("output");
const detail = computed(() =>
  String(
    props.tool.args?.path ||
      props.tool.args?.query ||
      props.tool.args?.url ||
      props.tool.args?.language ||
      "",
  ),
);
const output = computed(() => props.tool.done?.output || props.tool.progress);
const status = computed(() =>
  props.tool.done
    ? props.tool.done.error
      ? "未完成"
      : props.tool.done.durationMs != null
        ? props.tool.done.durationMs < 100
          ? "<0.1s"
          : `${(props.tool.done.durationMs / 1000).toFixed(1)}s`
        : "完成"
    : props.running
      ? "处理中"
      : "已中断",
);
function display(value?: Diagnostic) {
  if (!value) return "尚无输出";
  try {
    const parsed = JSON.parse(value.text);
    if (Array.isArray(parsed?.content))
      return parsed.content
        .map((c: any) => {
          if (c.type !== "text") return c.notice || `[${c.type}]`;
          try {
            return JSON.stringify(JSON.parse(c.text), null, 2);
          } catch {
            return c.text;
          }
        })
        .join("\n");
    return JSON.stringify(parsed, null, 2);
  } catch {
    return value.text;
  }
}
</script>
<template>
  <div
    :class="[
      'tool-record',
      { working: !tool.done && running, failed: tool.done?.error, expanded },
    ]"
  >
    <button
      class="tool-row"
      :aria-expanded="expanded"
      :aria-controls="`tool-detail-${tool.id}`"
      @click="
        mounted = true;
        expanded = !expanded;
      "
    >
      <span class="tool-symbol"
        ><Icon
          :name="
            tool.done
              ? tool.done.error
                ? 'CircleAlert'
                : 'Check'
              : running
                ? 'LoaderCircle'
                : 'Pause'
          "
          :size="13"
      /></span>
      <span class="tool-copy"
        ><b>{{ tool.label }}</b
        ><code v-if="detail">{{ detail }}</code></span
      >
      <span class="tool-state">{{ status }}</span
      ><Icon name="ChevronRight" :size="12" class="tool-chevron" />
    </button>
    <div
      :id="`tool-detail-${tool.id}`"
      class="tool-detail-collapse"
      :inert="!expanded"
    >
      <div class="tool-detail-inner">
        <div v-if="mounted" class="tool-detail">
          <div
            class="tool-tabs"
            role="tablist"
            :aria-label="`${tool.label}详情`"
          >
            <button
              v-for="item in [
                ['output', tool.done ? '执行结果' : '实时输出'],
                ['input', '输入参数'],
                ...(tool.changes?.length
                  ? [['changes', `文件变更 ${tool.changes.length}`]]
                  : []),
              ]"
              :key="item[0]"
              role="tab"
              :aria-selected="tab === item[0]"
              :class="{ selected: tab === item[0] }"
              @click="tab = item[0]!"
            >
              {{ item[1] }}
            </button>
          </div>
          <div v-if="tab === 'changes'" class="diff-list" role="tabpanel">
            <article
              v-for="(change, index) in tool.changes"
              :key="index"
              class="file-diff"
            >
              <header>
                <b>{{ change.path }}</b
                ><span
                  >{{
                    change.kind === "created"
                      ? "新建"
                      : change.kind === "deleted"
                        ? "删除"
                        : "修改"
                  }}
                  · {{ change.beforeBytes }} → {{ change.afterBytes }} B</span
                >
              </header>
              <p v-if="change.binary" class="detail-notice">
                二进制或较大的文件，显示大小变化；可在成果中预览。
              </p>
              <div v-else class="diff-lines">
                <code class="diff-location"
                  >原文件 {{ change.oldStart }} 行 · 新文件
                  {{ change.newStart }} 行起</code
                ><code
                  v-for="(line, n) in change.lines"
                  :key="n"
                  :class="`diff-${line.kind}`"
                  ><span aria-hidden="true">{{
                    line.kind === "add"
                      ? "+"
                      : line.kind === "remove"
                        ? "−"
                        : " "
                  }}</span
                  >{{ line.text }}</code
                >
              </div>
              <p v-if="change.truncated" class="detail-notice">
                差异较长，已截取前 250 行；完整内容请查看成果文件。
              </p>
            </article>
          </div>
          <div v-else role="tabpanel">
            <pre class="tool-output">{{
              display(
                tab === "input"
                  ? tool.input || {
                      text: JSON.stringify(tool.args || {}, null, 2),
                    }
                  : output,
              )
            }}</pre>
            <p
              v-if="(tab === 'input' ? tool.input : output)?.truncated"
              class="detail-notice"
            >
              内容较长，当前显示截取的日志。
            </p>
            <p
              v-if="!tool.done && !tool.progress && tab === 'output'"
              class="detail-notice"
            >
              工具运行中；支持流式日志的工具将在这里实时更新。
            </p>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
<style scoped>
.tool-record {
  border-radius: 9px;
  overflow: hidden;
  transition: background var(--wb-motion-state);
}
.tool-record.working {
  background: color-mix(in srgb, var(--wb-brand) 5%, transparent);
}
.tool-record.expanded {
  background: var(--wb-panel);
}
.tool-row {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 10px;
  text-align: left;
  font-size: 11px;
}
.tool-row:focus-visible,
.tool-tabs button:focus-visible {
  outline: 2px solid var(--wb-brand);
  outline-offset: -2px;
}
.tool-symbol {
  color: var(--wb-brand);
  width: 17px;
  display: grid;
  place-items: center;
  flex-shrink: 0;
}
.working .tool-symbol svg {
  animation: tool-spin 1.3s linear infinite;
}
.tool-copy {
  display: flex;
  gap: 9px;
  align-items: baseline;
  flex: 1;
  min-width: 0;
}
.tool-copy b {
  font-weight: 500;
  white-space: nowrap;
}
.tool-copy code {
  font-size: 10px;
  color: var(--wb-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tool-state {
  font-size: 10px;
  color: var(--wb-tertiary);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.failed .tool-symbol,
.failed .tool-state {
  color: #bd6b46;
}
.tool-chevron {
  color: var(--wb-tertiary);
  transition: transform var(--wb-motion-state);
}
.expanded .tool-chevron {
  transform: rotate(90deg);
}
.tool-detail-collapse {
  display: grid;
  grid-template-rows: 0fr;
  transition: grid-template-rows var(--wb-motion-expand) var(--wb-ease-out);
}
.expanded .tool-detail-collapse {
  grid-template-rows: 1fr;
}
.tool-detail-inner {
  min-height: 0;
  overflow: hidden;
}
.tool-detail {
  padding: 0 10px 10px;
}
.tool-tabs {
  display: flex;
  gap: 12px;
  border-bottom: 1px solid var(--wb-line);
  margin-bottom: 8px;
}
.tool-tabs button {
  padding: 7px 0;
  color: var(--wb-tertiary);
  font-size: 10px;
  border-bottom: 2px solid transparent;
}
.tool-tabs .selected {
  color: var(--wb-brand);
  border-color: var(--wb-brand);
}
.tool-output {
  font:
    11px/1.7 ui-monospace,
    Consolas,
    monospace;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-height: 280px;
  overflow: auto;
  padding: 10px;
  background: var(--wb-surface);
  border-radius: 6px;
  tab-size: 2;
}
.detail-notice {
  font-size: 10px;
  color: var(--wb-tertiary);
  padding: 8px 2px;
  line-height: 1.6;
}
.file-diff header {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  justify-content: space-between;
  padding: 9px 0;
  font-size: 10px;
}
.file-diff header span {
  color: var(--wb-tertiary);
}
.diff-lines {
  max-height: 300px;
  overflow: auto;
  border: 1px solid var(--wb-line);
  border-radius: 6px;
  background: var(--wb-surface);
}
.diff-lines code {
  display: block;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font:
    11px/1.7 ui-monospace,
    Consolas,
    monospace;
  padding: 0 8px;
}
.diff-lines code span {
  display: inline-block;
  width: 18px;
  user-select: none;
}
.diff-add {
  background: color-mix(in srgb, #26a269 10%, transparent);
  color: var(--wb-text);
}
.diff-remove {
  background: color-mix(in srgb, #e35d6a 10%, transparent);
  color: var(--wb-text);
}
.diff-location {
  color: var(--wb-tertiary);
  padding: 5px 8px !important;
}
@keyframes tool-spin {
  to {
    transform: rotate(360deg);
  }
}
@media (max-width: 600px) {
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
}
</style>
