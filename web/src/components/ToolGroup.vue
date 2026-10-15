<script setup lang="ts">
import { computed, inject, watch } from 'vue';
import ToolExecutionRow from './ToolExecutionRow.vue';
import MessageBlocks from './MessageBlocks.vue';
import ActivityLabel from './ActivityLabel.vue';
import type { AgentToolView } from '@/lib/agent-types';
import type { MessageFrame } from '@/lib/message-frames';
import { toolIcon } from '@/lib/agent-tools';
import { useReplyPreference } from '@/lib/reply-disclosure';
import { isFileOperation, toolActivitySummary, type ReplySegment } from '@/lib/reply-content';
import { extensionDisplayKey } from '@/lib/extension-presentation';
import { plainActivityText } from '@/lib/activity-text';
const props = defineProps<{ tools: AgentToolView[]; running: boolean; active?: boolean; groupId?: string; items?: ReplySegment[]; reasoning?: MessageFrame[]; detailed?: boolean; label?: string; icon?: string; toolMap?: Map<string, AgentToolView> }>();
const expanded = useReplyPreference(() => 'group:' + (props.groupId || props.tools[0]?.id), false);
const display = inject(extensionDisplayKey, undefined);
watch(() => display?.value.toolsExpanded, value => { if (props.running && value !== undefined) expanded.value = value; });
watch(() => props.active, (value, previous) => { if (previous && !value) expanded.value = false; });
const current = computed(() => {
  const seen = new Set<string>();
  function find(tools: AgentToolView[]): AgentToolView | undefined {
    for (const tool of [...tools].reverse()) {
      if (seen.has(tool.id) || tool.done || tool.awaitingApproval) continue;
      seen.add(tool.id);
      const child = find(tool.children || []);
      if (child) return child;
      if (tool.name !== 'start_background_task') return tool;
    }
  }
  return props.active ? find(props.tools) : undefined;
});
const ungrouped = computed(() => props.detailed || (!props.tools.length && (props.reasoning?.length || 0) <= 1));
const single = computed(() => props.tools.length === 1 && !props.reasoning?.length);
const singleCall = computed(() => single.value && props.tools[0]?.name !== 'codemode' && (!props.active || !!current.value));
const summaryIcon = computed(() => {
  if (!props.tools.length) return 'Brain';
  if (props.tools.every(isFileOperation)) return 'FilePenLine';
  if (props.tools.every(tool => ['bash','powershell','workspace_exec','run_code'].includes(tool.name))) return 'Terminal';
  if (props.tools.every(tool => ['read','read_file','ls','find','grep','search_file'].includes(tool.name))) return 'FileSearch';
  return props.tools.length === 1 ? toolIcon(props.tools[0]!.name) : 'Layers';
});
const summary = computed(() => toolActivitySummary(props.tools, props.running) || '思考过程');
const heading = computed(() => {
  if (!props.active) return { text: summary.value, icon: summaryIcon.value };
  const custom = plainActivityText(display?.value.workingMessage || '');
  if (custom) return { text: custom, icon: 'Sparkles' };
  if (current.value) return { text: toolActivitySummary([{ ...current.value, children: undefined }], props.running), icon: toolIcon(current.value.name) };
  return { text: plainActivityText(props.label || '正在思考'), icon: props.icon || 'Brain' };
});
</script>
<template>
  <div class="tool-group" :data-activity-id="groupId">
    <template v-if="ungrouped">
      <template v-for="item in items" :key="item.key">
        <MessageBlocks v-if="item.frame" :frame="item.frame" :running="running && active" :tools="toolMap || new Map()" :show-notice="false" />
        <ToolExecutionRow v-for="tool in item.tools" :key="tool.id" :tool="tool" :running="running" :active="active && !tool.done && !tool.awaitingApproval" />
      </template>
      <template v-if="!items"><ToolExecutionRow v-for="tool in tools" :key="tool.id" :tool="tool" :running="running" :active="active && !tool.done && !tool.awaitingApproval" /></template>
      <div v-if="active && tools.length && !current && !items?.at(-1)?.frame" class="tool-group-status"><Icon :name="heading.icon" :size="14" /><ActivityLabel :text="heading.text" :identity="groupId" active /></div>
    </template>
    <ToolExecutionRow v-else-if="singleCall" :tool="tools[0]!" :running="running" :active="active && !tools[0]!.done" />
    <template v-else>
      <button class="tool-group-summary" :aria-expanded="expanded" @click="expanded = !expanded">
        <Icon :name="heading.icon" :size="15" />
        <ActivityLabel class="group-label" :class="{ settled: !active }" :text="heading.text" :title="heading.text" :identity="current?.id || groupId" :active="active" literal />
        <Icon name="ChevronRight" :size="12" class="group-chevron" :class="{ rotated: expanded }" />
      </button>
      <div v-if="expanded" class="tool-group-details">
        <template v-for="item in items" :key="item.key">
          <MessageBlocks v-if="item.frame" :frame="item.frame" :running="running && active" :tools="toolMap || new Map()" :show-notice="false" />
          <ToolExecutionRow v-for="tool in item.tools" :key="tool.id" :tool="tool" :running="running" :active="active && !tool.done && !tool.awaitingApproval" />
        </template>
        <template v-if="!items"><ToolExecutionRow v-for="tool in tools" :key="tool.id" :tool="tool" :running="running" /></template>
      </div>
    </template>
  </div>
</template>
<style scoped>
.tool-group { margin:8px 0 12px; min-width:0; }
.tool-group-summary { display:flex; align-items:center; gap:7px; max-width:100%; min-height:30px; padding:4px 0; color:var(--tool-summary); font-size:12px; text-align:left; background:transparent; }
.tool-group-summary > svg { flex-shrink:0; }
.group-label.settled :deep(span) { white-space:normal; overflow-wrap:anywhere; line-height:1.7; }
.tool-group-summary:hover { color:var(--tool-code-text); }
.tool-group-summary:focus-visible { outline:2px solid var(--wb-tertiary); outline-offset:3px; border-radius:4px; }
.group-chevron { opacity:0; transition:opacity 160ms ease,transform 180ms ease; }
.tool-group-summary:hover .group-chevron,.tool-group-summary:focus-visible .group-chevron { opacity:.65; }
.rotated { transform:rotate(90deg); }
.tool-group-details { margin:4px 0 0; padding:2px 0 4px; animation:activity-reveal 160ms ease-out; }
.tool-group-status { display:flex; align-items:center; gap:7px; min-height:28px; font-size:12px; color:var(--wb-secondary); }
@keyframes activity-reveal { from { opacity:0; transform:translateY(-3px); } to { opacity:1; transform:translateY(0); } }
@media(prefers-reduced-motion:reduce) { .group-chevron { transition:none; } .tool-group-details { animation:none; } }
</style>
