<script setup lang="ts">
import { computed, inject } from "vue";
import {extensionDisplayKey} from '@/lib/extension-presentation';
import MarkdownText from "@/components/MarkdownText.vue";
import ToolExecutionRow from "@/components/ToolExecutionRow.vue";
import { activeFrameBlock, frameTool, type MessageFrame } from "@/lib/message-frames";
import type { AgentToolView } from "@/lib/agent-types";
import { useReplyPreference } from '@/lib/reply-disclosure';
const props = defineProps<{
  frame: MessageFrame;
  running?: boolean;
  tools: Map<string, AgentToolView>;
  showNotice?: boolean;
}>();
const activeBlock = computed(() =>
  !props.frame.final && props.running
    ? activeFrameBlock(props.frame)
    : undefined,
);
const display=inject(extensionDisplayKey,undefined);
const reasoningPreference = useReplyPreference<number[]>(() => 'reasoning:' + props.frame.id + ':' + props.frame.blocks[0]?.index, []);
const expandedReasoning = computed(() => new Set(reasoningPreference.value));
function toggleReasoning(index: number, event: Event) {
  const next = new Set(reasoningPreference.value);
  if ((event.currentTarget as HTMLDetailsElement).open) next.add(index);
  else next.delete(index);
  reasoningPreference.value = [...next];
}
</script>
<template>
  <div class="message-blocks" :aria-busy="!frame.final && running">
    <p v-if="['omitted','replaced'].includes(frame.contextStatus||'')" class="block-notice">历史内容 · {{ frame.contextStatus==='replaced'?'已替换':'已移出当前上下文' }}</p>
    <p
      v-if="!frame.blocks.length && !frame.final && running"
      class="block-notice"
    >
      正在组织回复…
    </p>
    <template v-for="block in frame.blocks" :key="block.index">
      <MarkdownText
        v-if="block.type === 'text'"
        :text="block.text || ''"
        :streaming="activeBlock === block.index"
      />
      <details
        v-else-if="block.type === 'thinking'"
        class="reasoning-block"
        :open="expandedReasoning.has(block.index)"
        @toggle="toggleReasoning(block.index, $event)"
        :class="{
          'is-thinking': activeBlock === block.index && !block.unavailable,
        }"
      >
        <summary>
          <Icon
            name="Sparkles"
            :size="14"
            class="reasoning-icon"
            aria-hidden="true"
          />
          <span class="reasoning-label">{{
            block.unavailable
              ? display?.hiddenThinkingLabel || "模型未提供可展示的推理内容"
              : activeBlock === block.index
                ? "思考中"
                : "模型思考"
          }}</span>
          <Icon
            name="ChevronRight"
            :size="12"
            class="reasoning-chevron"
            aria-hidden="true"
          />
        </summary>
        <div v-if="expandedReasoning.has(block.index) && (block.text || block.truncated)" class="reasoning-content">
          <MarkdownText
            v-if="block.text"
            :text="block.text"
            :streaming="activeBlock === block.index"
          />
          <p v-if="block.truncated" class="block-notice">展示内容已截断。</p>
        </div>
      </details>
      <ToolExecutionRow
        v-else-if="block.type === 'toolCall'"
        class="message-tool-call"
        :tool="frameTool(frame, block, tools)"
        :running="!!running"
      />
      <figure v-else-if="block.type==='image'" class="message-image">
        <a v-if="block.fileId" :href="`/api/files/${encodeURIComponent(block.fileId)}/download`" target="_blank" rel="noopener"><img :src="`/api/files/${encodeURIComponent(block.fileId)}/download`" alt="消息图片" loading="lazy" /></a>
        <figcaption v-else>{{block.error || '正在保存图片…'}}</figcaption>
      </figure>
    </template>
    <p v-if="showNotice !== false && frame.recovering" class="block-notice" role="status">正在同步最新回复，已有内容已保留…</p>
    <p v-if="showNotice !== false && frame.incomplete" class="block-notice">
      {{
        frame.retryStatus
          ? frame.retryStatus === 'completed' ? '这是重试前收到的部分内容，后续回复已恢复。' : '这是重试前收到的部分内容。'
          : frame.stopReason === "length"
          ? "模型接口截断了这次答复，已保留收到的内容。"
          : frame.stopReason === "aborted"
            ? "本次回答已停止，保留已收到的内容。"
            : "本次回答未正常结束。"
      }}
    </p>
    <p v-else-if="showNotice !== false && !frame.final && !running" class="block-notice">
      连接结束前未收到最终消息，以下内容尚未确认完整。
    </p>
    <p v-if="showNotice !== false && frame.truncated" class="block-notice">
      展示内容达到上限，原生会话仍保留原始记录。
    </p>
  </div>
</template>
<style scoped>
.message-image{margin:10px 0}.message-image img{max-width:100%;max-height:480px;object-fit:contain;border-radius:8px}.message-image figcaption{font-size:12px;color:var(--wb-tertiary)}
.message-tool-call {
  margin: 6px 0;
}
.reasoning-block {
  margin: 4px 0 8px;
  color: var(--wb-secondary);
}
.reasoning-block summary {
  display: flex;
  align-items: center;
  gap: 7px;
  width: fit-content;
  max-width: 100%;
  min-height: 28px;
  border-radius: 4px;
  list-style: none;
  cursor: pointer;
  font-size: 12px;
  line-height: 20px;
  color: var(--wb-secondary);
}
.reasoning-block summary::-webkit-details-marker {
  display: none;
}
.reasoning-block summary:focus-visible {
  outline: 2px solid var(--wb-tertiary);
  outline-offset: 4px;
}
.reasoning-icon {
  flex-shrink: 0;
  color: var(--wb-tertiary);
}
.reasoning-chevron {
  flex-shrink: 0;
  opacity: 0;
  color: var(--wb-tertiary);
  transition:
    opacity 140ms ease,
    transform 180ms ease,
    color 180ms ease;
}
.reasoning-block summary:hover .reasoning-chevron,
.reasoning-block summary:focus-visible .reasoning-chevron {
  opacity: 1;
  color: var(--wb-text);
}
.reasoning-block[open] .reasoning-chevron {
  transform: rotate(90deg);
}
.reasoning-content {
  margin-top: 6px;
  border-left: 2px solid var(--wb-line);
  padding: 0 0 2px 13px;
}
.reasoning-content :deep(.markdown-body) {
  font-size: 12px;
}
.reasoning-content :deep(.markdown-body > :first-child) {
  margin-top: 0;
}
.reasoning-content :deep(.markdown-body > :last-child) {
  margin-bottom: 0;
}
.is-thinking .reasoning-label {
  background: linear-gradient(
    100deg,
    var(--wb-tertiary) 30%,
    var(--wb-text) 48%,
    var(--wb-tertiary) 66%
  );
  background-size: 260% 100%;
  background-clip: text;
  -webkit-text-fill-color: transparent;
  animation: reasoning-shimmer 2.4s linear infinite;
}
.is-thinking .reasoning-icon {
  animation: reasoning-glow 2.4s ease-in-out infinite;
}
.block-notice {
  font-size: 11px;
  line-height: 1.7;
  color: var(--wb-tertiary);
  margin: 10px 0;
}
@keyframes reasoning-shimmer {
  from {
    background-position: 150% 0;
  }
  to {
    background-position: -100% 0;
  }
}
@keyframes reasoning-glow {
  0%,
  100% {
    opacity: 0.55;
  }
  50% {
    opacity: 1;
  }
}
@media (prefers-reduced-motion: reduce) {
  .is-thinking .reasoning-label {
    animation: none;
    background: none;
    -webkit-text-fill-color: var(--wb-secondary);
  }
  .is-thinking .reasoning-icon {
    animation: none;
  }
  .reasoning-chevron {
    transition: none;
  }
}
</style>
