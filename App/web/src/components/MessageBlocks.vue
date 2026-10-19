<script setup lang="ts">
import { computed } from "vue";
import MarkdownText from "@/components/MarkdownText.vue";
import ToolExecutionRow from "@/components/ToolExecutionRow.vue";
import { activeFrameBlock, frameTool, type MessageFrame } from "@/lib/message-frames";
import type { AgentToolView } from "@/lib/agent-types";
import ReasoningBlock from './ReasoningBlock.vue';
const props = defineProps<{
  frame: MessageFrame;
  running?: boolean;
  tools: Map<string, AgentToolView>;
  showNotice?: boolean;
  showPending?: boolean;
}>();
const activeBlock = computed(() =>
  !props.frame.final && props.running
    ? activeFrameBlock(props.frame)
    : undefined,
);
</script>
<template>
  <div class="message-blocks" :aria-busy="!frame.final && running">
    <p v-if="['omitted','replaced'].includes(frame.contextStatus||'')" class="block-notice">历史内容 · {{ frame.contextStatus==='replaced'?'已替换':'已移出当前上下文' }}</p>
    <p
      v-if="showPending !== false && !frame.blocks.length && !frame.final && running"
      class="block-notice"
    >
      正在生成回复
    </p>
    <template v-for="block in frame.blocks" :key="block.index">
      <MarkdownText
        v-if="block.type === 'text'"
        :text="block.text || ''"
        :streaming="activeBlock === block.index"
      />
      <ReasoningBlock
        v-else-if="block.type === 'thinking'"
        :block="block"
        :frame-id="frame.id"
        :active="activeBlock === block.index"
      />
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
    <p v-if="showNotice !== false && frame.recovering && frame.retryStatus !== 'completed'" class="block-notice" role="status">正在同步最新回复，已有内容已保留…</p>
    <p v-if="showNotice !== false && frame.incomplete && frame.retryStatus !== 'completed'" class="block-notice">
      {{
        frame.retryStatus
          ? '这是重试前收到的部分内容。'
          : frame.stopReason === "length"
          ? "模型接口截断了这次答复，已保留收到的内容。"
          : frame.stopReason === "aborted"
            ? "本次回答已停止，保留已收到的内容。"
            : "本次回答未正常结束。"
      }}
    </p>
    <p v-else-if="showNotice !== false && !frame.final && !running && frame.retryStatus !== 'completed'" class="block-notice">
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
.block-notice {
  font-size: 11px;
  line-height: 1.7;
  color: var(--wb-tertiary);
  margin: 10px 0;
}
</style>
