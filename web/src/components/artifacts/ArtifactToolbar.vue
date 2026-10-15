<script setup lang="ts">
import type { StoredFile } from "@/stores/zelos";
import { useZelos } from "@/stores/zelos";
import { fileAction } from "@/lib/artifact-actions";
import { ref } from "vue";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
const props = defineProps<{
  file: StoredFile;
  sourceTitle?: string;
  readOnly?: boolean;
  versions: StoredFile[];
}>();
defineEmits<{ share: []; attach: []; version: [file: StoredFile] }>();
const zelos = useZelos(),
  busy = ref(false),
  desktop = window.zelosDesktop;
async function action(kind: "open" | "reveal" | "save") {
  if (busy.value) return;
  busy.value = true;
  try {
    await fileAction(props.file, kind);
  } catch (e) {
    zelos.fail(e);
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <div class="artifact-toolbar">
    <div class="artifact-toolbar-name" :title="file.relative_path || file.name">
      <b>{{ file.name }}</b
      ><small v-if="sourceTitle">来自 {{ sourceTitle }}</small><small v-if="file.relative_path && file.relative_path !== file.name">{{
        file.relative_path
      }}</small>
    </div>
    <DropdownMenu v-if="versions.length > 1"
      ><DropdownMenuTrigger as-child
        ><button class="artifact-version">
          v{{ file.version || 1
          }}<Icon name="ChevronDown" :size="12" /></button></DropdownMenuTrigger
      ><DropdownMenuContent align="end"
        ><DropdownMenuItem
          v-for="version in versions"
          :key="version.id"
          @select="$emit('version', version)"
          >版本 {{ version.version || 1 }} ·
          {{
            new Date(version.created).toLocaleString("zh-CN")
          }}</DropdownMenuItem
        ></DropdownMenuContent
      ></DropdownMenu
    ><button
      class="icon-button"
      title="分享"
      aria-label="分享当前成果"
      @click="$emit('share')"
    >
      <Icon name="Share2" :size="16" /></button
    ><button
      class="icon-button"
      :disabled="busy"
      title="另存为"
      aria-label="另存为"
      @click="action('save')"
    >
      <Icon name="Download" :size="16" /></button
    ><button
      v-if="desktop"
      class="icon-button"
      :disabled="busy"
      :title="desktop.local ? '打开文件位置' : '下载并定位'"
      :aria-label="desktop.local ? '打开文件位置' : '下载并定位'"
      @click="action('reveal')"
    >
      <Icon name="Folder" :size="17" /></button
    ><DropdownMenu
      ><DropdownMenuTrigger as-child
        ><button class="icon-button" aria-label="更多文件操作">
          <Icon name="Ellipsis" :size="16" /></button></DropdownMenuTrigger
      ><DropdownMenuContent align="end"
        ><DropdownMenuItem
          v-if="desktop"
          :disabled="busy"
          @select="action('open')"
          ><Icon name="ExternalLink" :size="14" />本地打开</DropdownMenuItem
        ><DropdownMenuItem :disabled="readOnly" @select="$emit('attach')"
          ><Icon name="Paperclip" :size="14" />添加到对话框</DropdownMenuItem
        ><DropdownMenuItem :disabled="busy" @select="action('save')"
          ><Icon name="Download" :size="14" />下载原文件</DropdownMenuItem
        ></DropdownMenuContent
      ></DropdownMenu
    >
  </div>
</template>
