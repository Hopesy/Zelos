<script setup lang="ts">
import type { InputAttachment } from '@/lib/input-attachments';
import { fileSize } from '@/lib/files';
defineProps<{ files?: InputAttachment[] }>();
</script>
<template>
  <div v-if="files?.length" class="message-attachments" aria-label="消息附件">
    <a v-for="file in files" :key="file.id" :href="`/api/files/${encodeURIComponent(file.id)}/download`" :download="file.name" :title="`下载 ${file.name}`">
      <Icon :name="/\.(png|jpe?g|webp)$/i.test(file.name) ? 'Image' : 'FileText'" :size="16" />
      <span>{{ file.name }}</span><small>{{ fileSize(file.size) }}</small>
    </a>
  </div>
</template>
<style scoped>
.message-attachments{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}.message-attachments a{display:flex;align-items:center;gap:7px;max-width:100%;padding:6px 10px;border:1px solid var(--wb-line);border-radius:8px;background:var(--wb-surface);font-size:12px;color:var(--wb-secondary);text-decoration:none;transition:background-color 120ms ease,border-color 120ms ease,color 120ms ease}.message-attachments a:hover{background:var(--wb-hover);border-color:var(--z-border-strong);color:var(--wb-text)}.message-attachments svg{flex-shrink:0}.message-attachments span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:240px;color:var(--wb-text)}.message-attachments small{flex-shrink:0;color:var(--wb-tertiary);font-size:10px;font-variant-numeric:tabular-nums}.message-attachments a:focus-visible{outline:2px solid var(--z-focus-line);outline-offset:2px}
</style>
