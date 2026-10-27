<script setup lang="ts">
import { computed, ref, inject, watch } from "vue";
import {extensionDisplayKey} from '@/lib/extension-presentation';
import AgentQuestion from './AgentQuestion.vue';
import ToolResult from './ToolResult.vue';
import { toolApprovalContext } from '@/lib/tool-approval';
import type { AgentToolView, Diagnostic } from "@/lib/agent-types";
import { toolIcon, toolStatus } from '@/lib/agent-tools';
import { toolActivitySummary } from '@/lib/tool-activity';
import { toolChanges } from '@/lib/tool-changes';
import ToolFileChanges from './ToolFileChanges.vue';
import { plainActivityText } from '@/lib/activity-text';
import { hasCompactToolDetail, isCommandTool, toolRequestArgs, toolRequestHint } from '@/lib/tool-detail';
import { useReplyPreference } from '@/lib/reply-disclosure';
import { replyFilesKey } from '@/lib/reply-files';
import { copyText } from '@/lib/clipboard';
import ActivityLabel from './ActivityLabel.vue';
import CompactToolDetails from './CompactToolDetails.vue';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
const props = defineProps<{ tool: AgentToolView; running: boolean; active?: boolean; activityLabel?: string; activityIcon?: string; hideChildren?: boolean }>();
const approvalContext = inject(toolApprovalContext, undefined);
const files = inject(replyFilesKey, undefined);
const expanded = useReplyPreference(() => 'tool:' + props.tool.id, false);
const tab = useReplyPreference(() => 'tool-view:' + props.tool.id, '');
const technicalOpen = ref(false);
const orchestration = computed(() => props.tool.name === 'codemode');
// Keep descendants in one list. Their provenance is a label, not another
// disclosure gate or an ever-increasing indentation level.
const descendants = computed(() => {
  const rows: { tool: AgentToolView; parent: string; parentId: string }[] = [];
  const seen = new Set([props.tool.id]);
  function visit(parent: AgentToolView) {
    for (const child of parent.children || []) {
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      rows.push({ tool: child, parent: parent.name === 'codemode' ? '' : plainActivityText(parent.label), parentId: parent.id });
      visit(child);
    }
  }
  if (!props.hideChildren) visit(props.tool);
  return rows;
});
// The orchestration call is a transport record, not another visible step.
// Keep its own diagnostics accessible without wrapping the real tool rows.
const orchestrationRecords = computed(() => [props.tool, ...descendants.value.map(row => row.tool)].filter(tool => tool.name === 'codemode'));
const orchestrationLabel = computed(() => props.tool.awaitingApproval ? '等待工具调用授权'
  : props.tool.done?.error ? '工具调度失败'
  : !props.tool.done && props.running ? '正在准备工具调用' : '未提供子工具调用记录');
const mounted = ref(expanded.value);
watch(expanded, value => { if (value) mounted.value = true; });
const requestArgs = computed(() => toolRequestArgs(props.tool));
const filePath = computed(() => String(requestArgs.value.path || props.tool.changes?.[0]?.path || ''));
const command = computed(() => String(requestArgs.value.command || ''));
const shell = computed(() => isCommandTool(props.tool.name));
const compact = computed(() => hasCompactToolDetail(props.tool.name) && !hasChanges.value);
const requestPreview = computed(() => toolRequestHint(props.tool));
const rowLabel = computed(() => toolActivitySummary([{ ...props.tool, children: undefined }], props.running, { includeTargets: !requestPreview.value }));
const heading = computed(() => props.activityLabel ? plainActivityText(props.activityLabel) : rowLabel.value);
const extraArgs = computed(() => {
  const args = { ...requestArgs.value };
  if (shell.value) delete args.command;
  return args;
});
const copyState = ref('');
async function copyCommand() { try { await copyText(command.value); copyState.value = '已复制'; } catch { copyState.value = '复制失败'; } }
const extensionDisplay=inject(extensionDisplayKey,undefined);
watch(() => extensionDisplay?.value.toolsExpanded, value => { if (props.running && value !== undefined) expanded.value = value; });
watch(() => !!props.tool.done, (value, previous) => { if (value && !previous) expanded.value = false; });
watch(() => props.active, (value, previous) => { if (previous && !value) expanded.value = false; });
const output = computed(() => props.tool.done?.output || props.tool.progress);
const changes = computed(() => toolChanges(props.tool));
const hasChanges = computed(() => !!changes.value.length);
const selectedTab = computed({ get: () => hasChanges.value ? tab.value || 'changes' : 'output', set: value => { tab.value = value; } });
const changeStats = computed(() => changes.value.reduce((sum, change) => ({ added: sum.added + change.added, removed: sum.removed + change.removed }), { added: 0, removed: 0 }));
const status = computed(() => toolStatus(props.tool, props.running));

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
      orchestration ? 'tool-call-list' : 'tool-record',
      !orchestration && status.phase, { expanded: !orchestration && expanded, 'compact-tool': compact },
    ]"
  >
    <template v-if="orchestration">
      <div v-if="tool.done?.error || tool.awaitingApproval || !tool.children?.length" class="orchestration-notice" :class="{ failed: tool.done?.error }">
        <Icon v-if="tool.done?.error" name="CircleAlert" :size="13" />
        <ActivityLabel :text="orchestrationLabel" :active="active && !tool.done && !tool.awaitingApproval" :identity="tool.id" />
      </div>
      <AgentQuestion v-if="tool.approval && approvalContext" :task-id="approvalContext.taskId.value" :question="tool.approval" :tool="tool" :read-only="approvalContext.readOnly.value" @answered="approvalContext.answered" />
      <template v-for="row in descendants" :key="row.tool.id">
        <p v-if="row.parent" class="tool-child-source">来自 {{ row.parent }}</p>
        <ToolExecutionRow :tool="row.tool" :running="running" :active="active && !row.tool.done && !row.tool.awaitingApproval" hide-children />
      </template>
      <button v-if="!hideChildren || tool.done?.error || tool.awaitingApproval || !tool.children?.length" type="button" class="orchestration-records" @click="technicalOpen = true">查看执行记录<Icon name="Maximize2" :size="11" /></button>
    </template>
    <template v-else>
    <div class="tool-heading">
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
      <span class="tool-copy" :class="{ 'has-request': requestPreview }">
        <b :title="heading"><ActivityLabel :text="heading" :active="active" :identity="tool.id" literal /></b>
        <code v-if="requestPreview" class="tool-inline-request" :class="{ 'tool-inline-command': shell }" :title="requestPreview">{{ requestPreview }}</code>
      </span>
      <span
        v-if="changeStats.added || changeStats.removed"
        class="tool-change-count"
        :title="changes.some(change => change.truncated) ? '当前差异片段的增删行数' : '文件增删行数'"
        ><span v-if="changes.some(change => change.truncated)" class="partial-count">片段</span><span v-if="changeStats.added" class="added">+{{ changeStats.added }}</span
        ><span v-if="changeStats.removed" class="removed"
          >−{{ changeStats.removed }}</span
        ></span
      >
      <span class="tool-state" :aria-label="status.label" :title="status.label"
        ><Icon v-if="status.icon && status.phase !== 'working'" :name="status.icon" :size="12" />{{ status.text }}</span
      ><Icon name="ChevronRight" :size="12" class="tool-chevron" />
    </button>
    </div>
    <pre v-if="!compact && (tool.done?.presentation||tool.presentation)?.text && !expanded" class="plugin-tool-card">{{(tool.done?.presentation||tool.presentation)!.text}}</pre>
    <AgentQuestion v-if="tool.approval && approvalContext" :task-id="approvalContext.taskId.value" :question="tool.approval" :tool="tool" :read-only="approvalContext.readOnly.value" @answered="approvalContext.answered" />
    <button v-if="['delegate_tasks','spawn_agents'].includes(tool.name) && approvalContext?.showSubtasks" type="button" class="subtasks-link" @click="approvalContext.showSubtasks"><Icon name="PanelRightOpen" :size="13" />查看子任务进度</button>
    <div
      :id="`tool-detail-${tool.id}`"
      class="tool-detail-collapse"
      :inert="!expanded"
      :aria-hidden="!expanded"
    >
      <div class="tool-detail-inner">
        <div v-if="mounted" class="tool-detail">
          <CompactToolDetails v-if="compact" :tool="tool" :visible="expanded" @full="technicalOpen = true" />
          <div v-else class="tool-result-panel" :class="{ 'has-diff': selectedTab === 'changes' }">
            <div class="tool-view-actions">
              <template v-if="hasChanges">
                <button type="button" :aria-pressed="selectedTab === 'changes'" @click="selectedTab = 'changes'">文件变更</button>
                <button type="button" :aria-pressed="selectedTab === 'output'" @click="selectedTab = 'output'">执行结果</button>
              </template>
              <span v-else class="tool-view-label">{{ tool.done?.error ? '错误' : '输出' }}</span>
              <span v-if="!hasChanges && !tool.result && output?.truncated" class="tool-output-excerpt">{{ output.tail ? '末尾片段' : '部分结果' }}</span>
              <span v-if="tool.executionTarget" class="tool-location">{{ tool.executionTarget === 'desktop' ? '本地' : '云端' }}</span>
              <span class="tool-output-actions">
                <button v-if="shell && command" class="tool-command-copy" type="button" :aria-label="copyState || '复制命令'" :title="copyState || '复制命令'" @click="copyCommand"><Icon :name="copyState === '已复制' ? 'Check' : 'Copy'" :size="12" /></button>
                <button v-if="!hasChanges && filePath && files?.available(filePath)" class="tool-file-link" type="button" :aria-label="`打开文件 ${filePath}`" :title="`打开文件 ${filePath}`" @click="files?.open(filePath)"><Icon name="PanelRightOpen" :size="12" /></button>
                <button type="button" class="tool-technical-link" @click="technicalOpen = true">完整记录<Icon name="Maximize2" :size="11" /></button>
              </span>
            </div>
            <div class="tool-result-body">
              <pre v-if="(tool.done?.presentation||tool.presentation)" class="plugin-tool-card">{{[(tool.done?.presentation||tool.presentation)!.title,(tool.done?.presentation||tool.presentation)!.expanded||(tool.done?.presentation||tool.presentation)!.text].filter(Boolean).join('\n')}}</pre>
              <pre v-if="tool.approvalAnswer" class="tool-approval-record"><code>许可记录 · {{ tool.approvalAnswer }}</code></pre>
              <ToolFileChanges v-if="selectedTab === 'changes'" :changes="changes" :identity="tool.id" />
              <template v-else>
                <pre v-if="tool.done?.summary" class="tool-result-summary"><code>{{ plainActivityText(tool.done.summary) }}</code></pre>
                <ToolResult v-if="tool.result" :url="tool.result.url" />
                <pre v-else class="tool-output"><code>{{ display(output) }}</code></pre>
                <p v-if="!tool.done && !tool.progress" class="detail-notice">工具运行中；支持流式日志的工具将在这里实时更新。</p>
              </template>
            </div>
          </div>
        </div>
      </div>
    </div>
    <div v-if="descendants.length" class="tool-children">
      <p class="tool-children-label">{{ toolActivitySummary(descendants.map(row => row.tool), running) }}</p>
      <div v-for="row in descendants" :key="row.tool.id" class="tool-child">
        <p v-if="row.parent && row.parentId !== tool.id" class="tool-child-source">来自 {{ row.parent }}</p>
        <ToolExecutionRow :tool="row.tool" :running="running" :active="active && !row.tool.done && !row.tool.awaitingApproval" hide-children />
      </div>
    </div>
    </template>
    <Dialog v-model:open="technicalOpen">
      <DialogContent class="tool-technical-dialog">
        <template v-if="orchestration">
          <DialogTitle>执行记录</DialogTitle>
          <DialogDescription>工具调度的原始请求与返回数据</DialogDescription>
          <section v-for="(record, index) in orchestrationRecords" :key="record.id" class="technical-section">
            <h3 v-if="orchestrationRecords.length > 1">调度记录 {{ index + 1 }}</h3>
            <p v-if="record.approvalAnswer" class="tool-approval-record">许可记录 · {{ record.approvalAnswer }}</p>
            <h3>调用参数</h3><pre class="tool-output">{{ display(record.input || { text: JSON.stringify(record.args || {}, null, 2) }) }}</pre>
            <p v-if="record.input?.truncated" class="detail-notice">参数展示内容已截断。</p>
            <h3 class="orchestration-result-title">返回结果</h3>
            <ToolResult v-if="technicalOpen && record.result" :url="record.result.url" technical initial-view="text" /><pre v-else class="tool-output">{{ display(record.done?.output || record.progress) }}</pre>
          </section>
        </template>
        <template v-else>
        <DialogTitle>{{ rowLabel }} · {{ compact ? '完整记录' : '技术详情' }}</DialogTitle>
        <DialogDescription>{{ compact ? '完整请求与返回结果' : '调用参数与原始返回数据' }}</DialogDescription>
        <p v-if="tool.approvalAnswer" class="tool-approval-record">许可记录 · {{ tool.approvalAnswer }}</p>
        <pre v-if="compact && (tool.done?.presentation || tool.presentation)" class="plugin-tool-card">{{ [(tool.done?.presentation || tool.presentation)!.title, (tool.done?.presentation || tool.presentation)!.expanded || (tool.done?.presentation || tool.presentation)!.text].filter(Boolean).join('\n') }}</pre>
        <section v-if="shell && command" class="technical-section"><h3>完整命令</h3><div class="tool-command"><code>{{ command }}</code><button type="button" @click="copyCommand" :aria-label="copyState || '复制完整命令'"><Icon :name="copyState === '已复制' ? 'Check' : 'Copy'" :size="13" /></button></div></section>
        <section v-if="compact && Object.keys(extraArgs).length" class="technical-section"><h3>调用参数</h3><pre class="tool-output"><code>{{ JSON.stringify(extraArgs, null, 2) }}</code></pre></section>
        <p v-if="compact && tool.input?.truncated" class="detail-notice">原始调用参数已截断，当前显示保留的片段。</p>
        <section v-else-if="!compact" class="technical-section"><h3>调用参数</h3><pre class="tool-output">{{ display(tool.input || { text: JSON.stringify(tool.args || {}, null, 2) }) }}</pre><p v-if="tool.input?.truncated" class="detail-notice">参数展示内容已截断。</p></section>
        <section class="technical-section"><h3>{{ shell ? '命令输出' : '返回结果' }}</h3><ToolResult v-if="technicalOpen && tool.result" :url="tool.result.url" technical :prefer-log="shell" :initial-view="compact ? 'text' : 'json'" /><pre v-else class="tool-output"><code>{{ display(output) }}</code></pre></section>
        <section v-if="changes.length" class="technical-section"><h3>文件变更</h3><ToolFileChanges :changes="changes" :identity="tool.id" /></section>
        </template>
      </DialogContent>
    </Dialog>
  </div>
</template>
<style scoped src="./ToolExecutionRow.css"></style>
<style scoped>
.tool-call-list { min-width:0; }
.orchestration-notice { display:flex; align-items:center; gap:6px; padding:5px 0; color:var(--wb-tertiary); font-size:12px; }
.orchestration-notice.failed { color:var(--z-danger); }
.orchestration-records { display:flex; align-items:center; gap:4px; padding:3px 0; color:var(--wb-tertiary); font-size:11px; }
.orchestration-records:hover { color:var(--wb-text); }
.orchestration-records:focus-visible { outline:2px solid var(--wb-tertiary); outline-offset:2px; border-radius:3px; }
.technical-section .orchestration-result-title { margin-top:12px; }
.subtasks-link { display:flex; align-items:center; gap:6px; padding:6px 0 10px; font-size:11px; color:var(--wb-secondary); }.subtasks-link:hover { color:var(--wb-text); }
.plugin-tool-card{white-space:pre-wrap;overflow-wrap:anywhere;font:12px/1.7 var(--z-mono);padding:10px 12px;margin:0 0 10px;background:var(--tool-code-bg);color:var(--tool-code-text);border-radius:4px;max-height:360px;overflow:auto}
.tool-children { margin:0 0 8px; padding:0; }
.tool-children-label,.tool-child-source { padding:5px 0; color:var(--wb-tertiary); font-size:11px; }
.tool-child-source { padding-bottom:0; }
:global(.tool-technical-dialog) { width:min(880px,calc(100vw - 32px)); max-width:calc(100vw - 32px); max-height:85vh; overflow:auto; background:var(--wb-canvas); color:var(--wb-text); }
.technical-section { min-width:0; }
.technical-section h3 { margin:0 0 8px; font-size:12px; font-weight:500; color:var(--wb-secondary); }
.tool-result-summary { margin:0; padding:4px 12px 0; color:var(--tool-muted); font:11px/1.7 var(--z-mono); white-space:pre-wrap; overflow-wrap:anywhere; }
</style>
