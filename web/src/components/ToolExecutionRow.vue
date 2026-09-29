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
      props.tool.args?.tool ||
      props.tool.args?.command || props.tool.args?.pattern ||
      props.tool.args?.query ||
      props.tool.args?.url ||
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
const toolIcon = computed(
  () =>
    ({
      mcp_list: "Blocks", mcp_describe: "FileText", mcp_call: "Plug",
      read: "FileText", write: "FileText", edit: "FileText", ls: "Folder", find: "Search", grep: "Search", bash: "Terminal", powershell: "Terminal", publish_file: "FileText",
      read_file: "FileText",
      get_task_state: "FileText",
      write_file: "FileText",
      view_image: "Image",
      list_files: "Folder",
      search_file: "Search",
      search_web: "Globe",
      read_webpage: "Globe",
      run_code: "Terminal",
      workspace_exec: "Terminal",
      install_dependencies: "Package",
      import_repository: "GitBranch",
      start_preview: "PanelsTopLeft",
      stop_preview: "PanelsTopLeft",
      inspect_preview: "Monitor",
      render_artifact: "ScanText",
      create_document: "FileText",
      create_spreadsheet: "ChartNoAxesCombined",
      create_presentation: "Presentation",
      create_pdf: "FileText",
      ocr_file: "ScanText",
      browse_url: "Globe",
      ask_user: "MessageCircleQuestion",
    })[props.tool.name] || "Blocks",
);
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
  tab.value = tabs.value[next]![0]!;
  (event.currentTarget as HTMLElement).parentElement
    ?.querySelectorAll<HTMLButtonElement>("[role=tab]")
    [next]?.focus();
}
const status = computed(() =>
  props.tool.preparing ? (props.running ? '准备调用' : '未执行') : props.tool.awaitingApproval ? "等待许可" : props.tool.done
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
      { working: !tool.done && running && !tool.awaitingApproval, waiting: tool.awaitingApproval, failed: tool.done?.error, expanded },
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
      <span class="tool-symbol"><Icon :name="toolIcon" :size="16" /></span>
      <span class="tool-copy"
        ><b>{{ tool.label }}<small v-if="tool.executionTarget === 'desktop'" class="tool-device-label">本机</small></b
        ><code v-if="detail">{{ detail }}</code></span
      >
      <span
        v-if="changeStats.added || changeStats.removed"
        class="tool-change-count"
        ><span v-if="changeStats.added">+{{ changeStats.added }}</span
        ><span v-if="changeStats.removed"
          >−{{ changeStats.removed }}</span
        ></span
      >
      <span class="tool-state"
        ><Icon
          :name="
            tool.awaitingApproval ? 'ShieldCheck' : tool.done
              ? tool.done.error
                ? 'CircleAlert'
                : 'Check'
              : running
                ? 'LoaderCircle'
                : 'Pause'
          "
          :size="12"
        />{{ status }}</span
      ><Icon name="ChevronRight" :size="12" class="tool-chevron" />
    </button>
    <div
      :id="`tool-detail-${tool.id}`"
      class="tool-detail-collapse"
      :inert="!expanded"
      :aria-hidden="!expanded"
    >
      <div class="tool-detail-inner">
        <div v-if="mounted" class="tool-detail">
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
              :tabindex="tab === item[0] ? 0 : -1"
              :aria-selected="tab === item[0]"
              :class="{ selected: tab === item[0] }"
              @click="tab = item[0]!"
              @keydown="navigateTab($event, index)"
            >
              {{ item[1] }}
            </button>
          </div>
          <div
            v-if="tab === 'changes'"
            class="diff-list"
            role="tabpanel"
            :id="`tool-panel-${tool.id}`"
            :aria-labelledby="`tool-tab-${tool.id}-${tab}`"
            tabindex="0"
          >
            <article v-if="nativeDiff.length" class="file-diff">
              <header><b>{{ tool.args?.path }}</b><span>本机编辑差异</span></header>
              <div class="diff-lines">
                <code v-for="(line, n) in nativeDiff" :key="n" :class="line.startsWith('+') ? 'diff-add' : line.startsWith('-') ? 'diff-remove' : ''">{{ line }}</code>
              </div>
              <p v-if="nativeDiff.length === 500" class="detail-notice">差异显示前 500 行。</p>
            </article>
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
          <div
            v-else
            role="tabpanel"
            :id="`tool-panel-${tool.id}`"
            :aria-labelledby="`tool-tab-${tool.id}-${tab}`"
            tabindex="0"
          >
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
<style scoped src="./ToolExecutionRow.css"></style>
