<script setup lang="ts">
import { computed, ref, inject, watch } from "vue";
import {extensionDisplayKey} from '@/lib/extension-presentation';
import AgentQuestion from './AgentQuestion.vue';
import ToolResult from './ToolResult.vue';
import { toolApprovalContext } from '@/lib/tool-approval';
import type { AgentToolView, Diagnostic } from "@/lib/agent-types";
import { toolIcon, toolStatus } from '@/lib/agent-tools';
import { toolNeedsAttention } from '@/lib/reply-content';
import { useReplyPreference } from '@/lib/reply-disclosure';
import { replyFilesKey } from '@/lib/reply-files';
import { copyText } from '@/lib/clipboard';
import ActivityLabel from './ActivityLabel.vue';
const props = defineProps<{ tool: AgentToolView; running: boolean; active?: boolean; activityLabel?: string; activityIcon?: string }>();
const approvalContext = inject(toolApprovalContext, undefined);
const files = inject(replyFilesKey, undefined);
const expanded = useReplyPreference(() => 'tool:' + props.tool.id, false);
const childrenExpanded = useReplyPreference(() => 'children:' + props.tool.id, false);
const tab = useReplyPreference(() => 'tab:' + props.tool.id, '');
const mounted = ref(expanded.value);
watch(expanded, value => { if (value) mounted.value = true; });
const filePath = computed(() => String(props.tool.args?.path || props.tool.changes?.[0]?.path || ''));
const command = computed(() => String(props.tool.args?.command || ''));
const copyState = ref('');
async function copyCommand() { try { await copyText(command.value); copyState.value = '已复制'; } catch { copyState.value = '复制失败'; } }
const extensionDisplay=inject(extensionDisplayKey,undefined);
watch(()=>extensionDisplay?.value.toolsExpanded,value=>{if(value!==undefined){expanded.value=value;if(value)mounted.value=true;}},{immediate:true});
const detail = computed(() =>
  String(
    props.tool.mcp?.server || props.tool.args?.path ||
      props.tool.args?.tool ||
      props.tool.args?.command || props.tool.args?.pattern ||
      props.tool.args?.query ||
      (Array.isArray(props.tool.args?.queries) ? props.tool.args.queries.join(' · ') : '') ||
      props.tool.args?.url ||
      (Array.isArray(props.tool.args?.urls) ? props.tool.args.urls.join(' · ') : '') || props.tool.args?.findText || props.tool.args?.responseId ||
      props.tool.args?.language ||
      "",
  ),
);
const output = computed(() => props.tool.done?.output || props.tool.progress);
const nativeDiff = computed(() => {
  if (props.tool.name !== "edit" || !output.value?.text) return [];
  try {
    const diff = JSON.parse(output.value.text).details?.diff;
    return typeof diff === "string" ? diff.split("\n").slice(0, 500) : [];
  } catch { return []; }
});
watch(() => !!(props.tool.changes?.length || nativeDiff.value.length), value => { if (!tab.value) tab.value = value ? 'changes' : props.tool.done ? 'output' : ''; }, { immediate: true });
const selectedTab = computed({ get: () => tab.value || 'output', set: value => { tab.value = value; } });
const numberedChanges = computed(() => props.tool.changes?.map(change => {
  let oldLine = change.oldStart || 1, newLine = change.newStart || 1;
  return { ...change, lines: change.lines.map(line => ({ ...line, oldLine: line.kind === 'add' ? '' : oldLine++, newLine: line.kind === 'remove' ? '' : newLine++ })) };
}));
const changeStats = computed(() => ({
  added:
    props.tool.changes?.reduce(
      (n, c) => n + c.lines.filter((l) => l.kind === "add").length,
      0,
    ) || 0,
  removed:
    props.tool.changes?.reduce(
      (n, c) => n + c.lines.filter((l) => l.kind === "remove").length,
      0,
    ) || 0,
}));
const tabs = computed(() => [
  ["output", props.tool.done ? "结果" : "实时输出"],
  ["input", "参数"],
  ...(props.tool.changes?.length || nativeDiff.value.length
    ? [["changes", `变更 ${props.tool.changes?.length || 1}`]]
    : []),
]);
function navigateTab(event: KeyboardEvent, index: number) {
  const next =
    event.key === "ArrowRight"
      ? (index + 1) % tabs.value.length
      : event.key === "ArrowLeft"
        ? (index + tabs.value.length - 1) % tabs.value.length
        : event.key === "Home"
          ? 0
          : event.key === "End"
            ? tabs.value.length - 1
            : -1;
  if (next < 0) return;
  event.preventDefault();
  selectedTab.value = tabs.value[next]![0]!;
  (event.currentTarget as HTMLElement).parentElement
    ?.querySelectorAll<HTMLButtonElement>("[role=tab]")
    [next]?.focus();
}
const status = computed(() => toolStatus(props.tool, props.running));
const resultSummary = computed(() => props.tool.awaitingApproval ? '' : props.tool.done?.summary || '');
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
      status.phase, { expanded },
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
      <span class="tool-symbol"><Icon :name="activityIcon || toolIcon(tool.name)" :size="16" /></span>
      <span class="tool-copy"
        ><b><ActivityLabel :text="activityLabel || tool.label" :active="active" :identity="tool.id" /></b
        ><code v-if="detail" :title="detail">{{ detail }}</code
        ><span v-if="resultSummary && expanded" class="tool-result-summary" :title="resultSummary">{{ resultSummary }}</span></span
      >
      <span
        v-if="changeStats.added || changeStats.removed"
        class="tool-change-count"
        ><span v-if="changeStats.added">+{{ changeStats.added }}</span
        ><span v-if="changeStats.removed"
          >−{{ changeStats.removed }}</span
        ></span
      >
      <span class="tool-state" :aria-label="status.label" :title="status.label"
        ><Icon v-if="status.icon && status.phase !== 'working'" :name="status.icon" :size="12" />{{ status.text }}</span
      ><Icon name="ChevronRight" :size="12" class="tool-chevron" />
    </button>
    <button v-if="filePath && files?.available(filePath)" class="tool-file-link" @click="files?.open(filePath)"><Icon name="FileCode" :size="12" />{{ filePath }}<Icon name="PanelRightOpen" :size="12" /></button>
    <pre v-if="(tool.done?.presentation||tool.presentation)?.text && !expanded" class="plugin-tool-card">{{(tool.done?.presentation||tool.presentation)!.text}}</pre>
    <AgentQuestion v-if="tool.approval && approvalContext" :task-id="approvalContext.taskId.value" :question="tool.approval" :read-only="approvalContext.readOnly.value" @answered="approvalContext.answered" />
    <button v-if="tool.name==='delegate_tasks' && approvalContext?.showSubtasks" type="button" class="subtasks-link" @click="approvalContext.showSubtasks"><Icon name="PanelRightOpen" :size="13" />查看子任务进度</button>
    <div
      :id="`tool-detail-${tool.id}`"
      class="tool-detail-collapse"
      :inert="!expanded"
      :aria-hidden="!expanded"
    >
      <div class="tool-detail-inner">
        <div v-if="mounted" class="tool-detail">
          <div v-if="command" class="tool-command"><code>{{ command }}</code><button @click="copyCommand" :aria-label="copyState || '复制命令'" :title="copyState || '复制命令'"><Icon :name="copyState === '已复制' ? 'Check' : 'Copy'" :size="13" /></button></div>
          <pre v-if="(tool.done?.presentation||tool.presentation)" class="plugin-tool-card" :class="{'self-framed':(tool.done?.presentation||tool.presentation)!.shell==='self'}">{{[(tool.done?.presentation||tool.presentation)!.title,(tool.done?.presentation||tool.presentation)!.expanded||(tool.done?.presentation||tool.presentation)!.text].filter(Boolean).join('\n')}}</pre>
          <p v-if="tool.approvalAnswer" class="tool-approval-record">许可记录 · {{ tool.approvalAnswer }}</p>
          <div
            class="tool-tabs"
            role="tablist"
            :aria-label="`${tool.label}详情`"
          >
            <button
              v-for="(item, index) in tabs"
              :key="item[0]"
              role="tab"
              :id="`tool-tab-${tool.id}-${item[0]}`"
              :aria-controls="`tool-panel-${tool.id}`"
              :tabindex="selectedTab === item[0] ? 0 : -1"
              :aria-selected="selectedTab === item[0]"
              :class="{ selected: selectedTab === item[0] }"
              @click="selectedTab = item[0]!"
              @keydown="navigateTab($event, index)"
            >
              {{ item[1] }}
            </button>
            <span v-if="tool.executionTarget" class="tool-location">执行位置 · {{ tool.executionTarget === 'desktop' ? '本地' : '云端' }}</span>
          </div>
          <div
            v-if="selectedTab === 'changes'"
            class="diff-list"
            role="tabpanel"
            :id="`tool-panel-${tool.id}`"
            :aria-labelledby="`tool-tab-${tool.id}-${selectedTab}`"
            tabindex="0"
          >
            <article v-if="nativeDiff.length" class="file-diff">
              <header><b>{{ tool.args?.path }}</b><span>文件变更</span></header>
              <div class="diff-lines">
                <code v-for="(line, n) in nativeDiff" :key="n" :class="line.startsWith('+') ? 'diff-add' : line.startsWith('-') ? 'diff-remove' : ''">{{ line }}</code>
              </div>
              <p v-if="nativeDiff.length === 500" class="detail-notice">差异显示前 500 行。</p>
            </article>
            <article
              v-for="(change, index) in numberedChanges"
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
                  ><span class="diff-line-number" aria-hidden="true">{{ line.oldLine }}</span><span class="diff-line-number" aria-hidden="true">{{ line.newLine }}</span><span aria-hidden="true">{{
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
          <div
            v-else
            role="tabpanel"
            :id="`tool-panel-${tool.id}`"
            :aria-labelledby="`tool-tab-${tool.id}-${selectedTab}`"
            tabindex="0"
          >
            <ToolResult v-if="selectedTab==='output' && tool.result" :url="tool.result.url" />
            <pre v-else class="tool-output">{{
              display(
                selectedTab === "input"
                  ? tool.input || {
                      text: JSON.stringify(tool.args || {}, null, 2),
                    }
                  : output,
              )
            }}</pre>
            <p
              v-if="(selectedTab === 'input' || !tool.result) && (selectedTab === 'input' ? tool.input : output)?.truncated"
              class="detail-notice"
            >
              {{ (selectedTab === 'input' ? tool.input : output)?.tail ? '内容较长，当前显示最新的日志片段。' : '内容较长，当前显示截取的日志。' }}
            </p>
            <p
              v-if="!tool.done && !tool.progress && selectedTab === 'output'"
              class="detail-notice"
            >
              工具运行中；支持流式日志的工具将在这里实时更新。
            </p>
          </div>
        </div>
      </div>
    </div>
    <div v-if="tool.children?.length" class="tool-children">
      <button type="button" class="tool-children-toggle" :aria-expanded="childrenExpanded" @click="childrenExpanded = !childrenExpanded">
        <Icon name="ChevronRight" :size="12" :class="{ rotated: childrenExpanded }" />
        <span>{{ tool.children.filter(child => child.done && !child.done.error).length }} / {{ tool.children.length }} 项已完成</span>
      </button>
      <ToolExecutionRow v-for="child in tool.children" :key="child.id"
        v-show="childrenExpanded || (!child.done && running) || toolNeedsAttention(child)"
        :tool="child" :running="running" />
    </div>
  </div>
</template>
<style scoped src="./ToolExecutionRow.css"></style>
<style scoped>
.subtasks-link { display:flex; align-items:center; gap:6px; padding:6px 12px 10px; font-size:11px; color:var(--wb-secondary); }.subtasks-link:hover { color:var(--wb-text); }
.plugin-tool-card{white-space:pre-wrap;overflow-wrap:anywhere;font:12px/1.6 var(--font-mono,monospace);padding:8px 12px;margin:0}.self-framed{padding:0}
.tool-children { margin: 0 10px 8px 22px; padding-left: 12px; border-left: 1px solid var(--wb-line); }
.tool-children-toggle { display: flex; align-items: center; gap: 6px; padding: 6px 0; color: var(--wb-secondary); font-size: 11px; }
.tool-children-toggle .rotated { transform: rotate(90deg); }
.tool-children-toggle:focus-visible { outline: 2px solid var(--wb-brand); outline-offset: 2px; }
</style>
