<script setup lang="ts">
import { computed } from 'vue';
import MarkdownText from './MarkdownText.vue';
import MessageBlocks from './MessageBlocks.vue';
import ToolGroup from './ToolGroup.vue';
import { replySegments } from '@/lib/reply-content';
import type { TimelineEntry } from '@/lib/message-frames';
import type { AgentToolView } from '@/lib/agent-types';
const props = defineProps<{ parts: TimelineEntry[]; tools: Map<string, AgentToolView>; running?: boolean; hideThinking?: boolean; attentionOnly?: boolean; excludeAttention?: boolean }>();
const segments = computed(() => replySegments(props.parts, props.tools, { hideThinking: props.hideThinking, attentionOnly: props.attentionOnly, excludeAttention: props.excludeAttention }));
</script>
<template>
  <div class="reply-content">
    <template v-for="segment in segments" :key="segment.key">
      <ToolGroup v-if="segment.tools" :tools="segment.tools" :running="!!running" />
      <aside v-else-if="segment.custom" class="reply-notice"><small>{{ segment.custom }}</small>
        <template v-if="segment.frame?.card"><pre class="portable-card">{{ segment.frame.card.text }}</pre><details v-if="segment.frame.card.expanded && segment.frame.card.expanded !== segment.frame.card.text"><summary>展开详情</summary><pre class="portable-card">{{segment.frame.card.expanded}}</pre></details></template>
        <MessageBlocks v-if="segment.frame" :frame="segment.frame.card?{...segment.frame,blocks:segment.frame.blocks.filter(block=>block.type==='image')}:segment.frame" :running="running" :tools="tools" :show-notice="false" />
      </aside>
      <MessageBlocks v-else-if="segment.frame" :frame="segment.frame" :running="running" :tools="tools" :show-notice="!!segment.notice" />
      <MarkdownText v-else :text="segment.text || ''" />
    </template>
  </div>
</template>
<style scoped>
.reply-notice { margin: 10px 0; padding: 10px 12px; border-radius: 8px; background: var(--wb-hover); font-size: 12px; color: var(--wb-secondary); }
.reply-notice > small { display: block; margin-bottom: 4px; color: var(--wb-tertiary); }
.portable-card{white-space:pre-wrap;overflow-wrap:anywhere;margin:0;font:12px/1.7 var(--font-mono,monospace)}
</style>
