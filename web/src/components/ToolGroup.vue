<script setup lang="ts">
import { computed, inject, watch } from 'vue';
import ToolExecutionRow from './ToolExecutionRow.vue';
import MessageBlocks from './MessageBlocks.vue';
import ActivityLabel from './ActivityLabel.vue';
import type { AgentToolView } from '@/lib/agent-types';
import type { MessageFrame } from '@/lib/message-frames';
import { toolIcon } from '@/lib/agent-tools';
import { useReplyPreference } from '@/lib/reply-disclosure';
import type { ReplySegment } from '@/lib/reply-content';
import { extensionDisplayKey } from '@/lib/extension-presentation';
const props = defineProps<{ tools: AgentToolView[]; running: boolean; active?: boolean; groupId?: string; items?: ReplySegment[]; reasoning?: MessageFrame[]; detailed?: boolean; label?: string; toolMap?: Map<string, AgentToolView> }>();
const expanded = useReplyPreference(() => 'group:' + (props.groupId || props.tools[0]?.id), false);
const display = inject(extensionDisplayKey, undefined);
watch(() => display?.value.toolsExpanded, value => { if (value !== undefined) expanded.value = value; }, { immediate: true });
const current = computed(() => {
  const latest = [...props.tools].reverse().find(tool => !['start_background_task'].includes(tool.name));
  return props.active && latest && !latest.done && !latest.awaitingApproval ? latest : undefined;
});
const single = computed(() => props.tools.length === 1 && !props.detailed && !props.active);
const fileOperation = (tool: AgentToolView) => ['write','write_file','edit'].includes(tool.name) || !!tool.changes?.length;
const summaryIcon = computed(() => {
  if (current.value) return toolIcon(current.value.name);
  if (!props.tools.length) return 'Sparkles';
  if (props.tools.every(fileOperation)) return 'FilePenLine';
  if (props.tools.every(tool => ['bash','powershell','workspace_exec','run_code'].includes(tool.name))) return 'Terminal';
  if (props.tools.every(tool => ['read','read_file','ls','find','grep','search_file'].includes(tool.name))) return 'FileSearch';
  return props.tools.length === 1 ? toolIcon(props.tools[0]!.name) : 'ListChecks';
});
const summary = computed(() => {
  const succeeded = props.tools.filter(tool => tool.done && !tool.done.error);
  const edits = succeeded.filter(fileOperation);
  const paths = new Set(edits.flatMap(tool => tool.changes?.length ? tool.changes.map(change => change.path) : tool.args?.path ? [String(tool.args.path)] : []).map(path => path.replaceAll('\\', '/')));
  const commands = succeeded.filter(tool => !edits.includes(tool) && ['bash','powershell','workspace_exec','run_code'].includes(tool.name)).length;
  const reads = succeeded.filter(tool => ['read','ls','find','grep'].includes(tool.name) && !edits.includes(tool)).length;
  const other = succeeded.length - edits.length - commands - reads;
  const labels = [paths.size ? `编辑了 ${paths.size} 个文件` : edits.length ? `执行了 ${edits.length} 次文件操作` : '', commands ? `运行了 ${commands} 条命令` : '', reads ? `读取或检索了 ${reads} 次` : '', other ? `完成了 ${other} 项操作` : ''].filter(Boolean);
  const failed = props.tools.filter(tool => tool.done?.error).length;
  const unfinished = props.tools.filter(tool => !tool.done).length;
  if (failed) labels.push(`${failed} 项失败`);
  if (unfinished) labels.push(`${unfinished} 项${props.running ? '待完成' : '未完成'}`);
  return labels.join('，') || '思考过程';
});
const title = computed(() => props.active ? display?.value.workingMessage || current.value?.label || (props.tools.some(tool => !tool.done && !tool.awaitingApproval) ? '正在等待工具结果' : props.label || '正在思考') : summary.value);
</script>
<template>
  <div class="tool-group" :data-activity-id="groupId">
    <ToolExecutionRow v-if="single" :tool="tools[0]!" :running="running" :active="active" :activity-label="title" :activity-icon="summaryIcon" />
    <template v-else>
      <button class="tool-group-summary" :aria-expanded="expanded" @click="expanded = !expanded">
        <Icon :name="summaryIcon" :size="15" />
        <ActivityLabel :text="title" :identity="current?.id || groupId" :active="active" />
        <Icon name="ChevronRight" :size="12" class="group-chevron" :class="{ rotated: expanded }" />
      </button>
      <div v-if="expanded" class="tool-group-details" tabindex="0" aria-label="步骤详情">
        <template v-for="item in items" :key="item.key">
          <MessageBlocks v-if="detailed && item.frame" :frame="item.frame" :running="false" :tools="toolMap || new Map()" :show-notice="false" />
          <ToolExecutionRow v-for="tool in item.tools" :key="tool.id" :tool="tool" :running="running" />
        </template>
        <p v-if="!detailed && !tools.length" class="reasoning-hint">思考内容可在详细模式中查看。</p>
        <template v-if="!items"><ToolExecutionRow v-for="tool in tools" :key="tool.id" :tool="tool" :running="running" /></template>
      </div>
    </template>
  </div>
</template>
<style scoped>
.tool-group { margin:8px 0 12px; min-width:0; }
.tool-group-summary { display:flex; align-items:center; gap:7px; max-width:100%; min-height:30px; padding:4px 0; color:var(--wb-secondary); font-size:12px; text-align:left; }
.tool-group-summary > svg { flex-shrink:0; }
.tool-group-summary:hover { color:var(--wb-text); }
.tool-group-summary:focus-visible { outline:2px solid var(--wb-tertiary); outline-offset:3px; border-radius:4px; }
.group-chevron { opacity:.55; transition:transform 180ms ease; }
.rotated { transform:rotate(90deg); }
.tool-group-details { max-height:min(480px,60vh); overflow:auto; overscroll-behavior:contain; scrollbar-gutter:stable; margin:4px 0 0 6px; padding:2px 8px 4px 12px; border-left:1px solid var(--wb-line); animation:activity-reveal 160ms ease-out; }
.reasoning-hint { font-size:12px; color:var(--wb-tertiary); padding:8px 0; }
@keyframes activity-reveal { from { opacity:0; transform:translateY(-3px); } to { opacity:1; transform:translateY(0); } }
@media(prefers-reduced-motion:reduce) { .group-chevron { transition:none; } .tool-group-details { animation:none; } }
</style>
