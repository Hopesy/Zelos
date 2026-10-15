<script setup lang="ts">
import { computed, inject } from 'vue';
import MarkdownText from './MarkdownText.vue';
import MessageBlocks from './MessageBlocks.vue';
import ToolGroup from './ToolGroup.vue';
import { activitySegments } from '@/lib/reply-content';
import ToolExecutionRow from './ToolExecutionRow.vue';
import ResponseProgress from './ResponseProgress.vue';
import { extensionDisplayKey } from '@/lib/extension-presentation';
import type { TimelineEntry } from '@/lib/message-frames';
import type { AgentToolView } from '@/lib/agent-types';
const props = defineProps<{ parts: TimelineEntry[]; tools: Map<string, AgentToolView>; running?: boolean; live?: boolean; label?: string; icon?: string; detailed?: boolean; attentionOnly?: boolean; excludeAttention?: boolean }>();
const segments = computed(() => activitySegments(props.parts, props.tools, { attentionOnly: props.attentionOnly, excludeAttention: props.excludeAttention }));
const display = inject(extensionDisplayKey, undefined);
const liveActivity = computed(() => !!props.live && display?.value.workingVisible !== false);
</script>
<template>
  <div class="reply-content">
    <div v-for="(segment, index) in segments" :key="segment.key" :data-reply-item="segment.key">
      <template v-if="attentionOnly && segment.tools"><ToolExecutionRow v-for="tool in segment.tools" :key="tool.id" :tool="tool" :running="!!running" /></template>
      <ToolGroup v-else-if="segment.activity" :group-id="segment.key" :tools="segment.tools || []" :items="segment.items" :reasoning="segment.reasoning" :tool-map="tools" :detailed="detailed" :running="!!running" :active="liveActivity && index === segments.length - 1" :label="label" :icon="icon" />
      <aside v-else-if="segment.custom" class="reply-notice"><small>{{ segment.custom }}</small>
        <template v-if="segment.frame?.card"><pre class="portable-card">{{ segment.frame.card.text }}</pre><details v-if="segment.frame.card.expanded && segment.frame.card.expanded !== segment.frame.card.text"><summary>展开详情</summary><pre class="portable-card">{{segment.frame.card.expanded}}</pre></details></template>
        <MessageBlocks v-if="segment.frame" :frame="segment.frame.card?{...segment.frame,blocks:segment.frame.blocks.filter(block=>block.type==='image')}:segment.frame" :running="running" :tools="tools" :show-notice="false" :show-pending="false" />
      </aside>
      <MessageBlocks v-else-if="segment.frame" :frame="segment.frame" :running="running" :tools="tools" :show-notice="!!segment.notice" :show-pending="false" />
      <MarkdownText v-else :text="segment.text || ''" />
    </div>
    <div v-if="liveActivity && !attentionOnly && !segments.at(-1)?.activity" class="reply-current-activity"><ResponseProgress running :label="label || '正在思考'" :icon="icon || 'Brain'" /></div>
  </div>
</template>
<style scoped>
.reply-notice { margin: 10px 0; padding: 10px 12px; border-radius: 8px; background: var(--wb-hover); font-size: 12px; color: var(--wb-secondary); }
.reply-notice > small { display: block; margin-bottom: 4px; color: var(--wb-tertiary); }
.portable-card{white-space:pre-wrap;overflow-wrap:anywhere;margin:0;font:12px/1.7 var(--font-mono,monospace)}
.reply-current-activity { display:flex; align-items:center; gap:7px; margin:8px 0 12px; min-height:30px; color:var(--wb-secondary); font-size:12px; }
</style>
