<script setup lang="ts">
import MarkdownText from '@/components/MarkdownText.vue';
import type { MessageFrame } from '@/lib/message-frames';
defineProps<{ frame: MessageFrame; running?: boolean }>();
</script>
<template>
  <div class="message-blocks" :aria-busy="!frame.final && running">
    <p v-if="!frame.blocks.length && !frame.final && running" class="block-notice">正在组织回复…</p>
    <template v-for="block in frame.blocks" :key="block.index">
      <MarkdownText v-if="block.type === 'text'" :text="block.text || ''" />
      <details v-else-if="block.type === 'thinking'" class="reasoning-block"><summary><Icon name="Sparkles" :size="13" /><span>{{ block.unavailable ? '模型未提供可展示的推理内容' : !frame.final && running ? '思考中' : '模型思考' }}</span><span v-if="!frame.final && running" class="reasoning-dot" /></summary><MarkdownText v-if="block.text" :text="block.text" /><p v-if="block.truncated" class="block-notice">展示内容已截断。</p></details>
      <p v-else-if="block.type === 'toolCall'" class="message-tool-reference"><Icon name="Blocks" :size="12" /><span>{{ !frame.final && running ? '准备调用' : frame.incomplete ? '调用参数未完整结束' : '请求调用' }} {{ block.name || '工具' }}</span></p>
    </template>
    <p v-if="frame.incomplete" class="block-notice">{{ frame.stopReason === 'length' ? '回答达到输出上限，内容尚未完整。' : frame.stopReason === 'aborted' ? '本次回答已停止，保留已收到的内容。' : '本次回答未正常结束。' }}</p>
    <p v-else-if="!frame.final && !running" class="block-notice">连接结束前未收到最终消息，以下内容尚未确认完整。</p>
    <p v-if="frame.truncated" class="block-notice">展示内容达到上限，原生会话仍保留原始记录。</p>
  </div>
</template>
<style scoped>
.reasoning-block{border-left:2px solid var(--wb-line);padding:2px 0 2px 13px;margin:8px 0 16px;color:var(--wb-secondary)}.reasoning-block summary{display:flex;align-items:center;gap:7px;cursor:pointer;font-size:12px;color:var(--wb-tertiary);min-height:25px}.reasoning-block[open] summary{margin-bottom:8px}.reasoning-block :deep(.markdown-body){font-size:12px}.reasoning-dot{height:5px;width:5px;border-radius:50%;background:var(--wb-secondary);animation:reasoning-breathe 1.8s ease-in-out infinite}.message-tool-reference{display:flex;align-items:center;gap:7px;color:var(--wb-tertiary);font-size:11px;margin:12px 0;overflow-wrap:anywhere}.block-notice{font-size:11px;line-height:1.7;color:var(--wb-tertiary);margin:10px 0}@keyframes reasoning-breathe{50%{opacity:.3}}@media(prefers-reduced-motion:reduce){.reasoning-dot{animation:none}}
</style>
