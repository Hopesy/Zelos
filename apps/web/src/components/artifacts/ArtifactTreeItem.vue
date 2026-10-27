<script setup lang="ts">
import {
  ContextMenuRoot,
  ContextMenuTrigger,
  ContextMenuPortal,
  ContextMenuContent,
  ContextMenuItem,
} from "reka-ui";
import { artifactIcon } from "@/lib/artifact-actions";
defineProps<{
  entry: { path: string; name: string; directory: boolean };
  depth: number;
  expanded: boolean;
  disabled?: boolean;
}>();
defineEmits<{ open: []; action: [action: "reveal" | "save" | "attach"] }>();
const desktop = Boolean(window.zelosDesktop);
</script>
<template>
  <ContextMenuRoot
    ><ContextMenuTrigger :disabled="entry.directory || disabled" as-child
      ><button
        class="artifact-tree-row"
        :style="{ paddingLeft: 8 + depth * 14 + 'px' }"
        :title="entry.path"
        :disabled="disabled"
        :aria-expanded="entry.directory ? expanded : undefined"
        @click="$emit('open')"
      >
        <Icon
          v-if="entry.directory"
          :name="expanded ? 'ChevronDown' : 'ChevronRight'"
          :size="12"
        /><span v-else class="artifact-tree-spacer" /><Icon
          :name="entry.directory ? 'Folder' : artifactIcon(entry.name)"
          :size="15"
        /><span>{{ entry.name }}</span>
      </button></ContextMenuTrigger
    ><ContextMenuPortal
      ><ContextMenuContent class="artifact-context-menu" :side-offset="4"
        ><ContextMenuItem @select="$emit('open')"
          ><Icon name="FileText" :size="14" />打开</ContextMenuItem
        ><ContextMenuItem v-if="desktop" @select="$emit('action', 'reveal')"
          ><Icon name="Folder" :size="14" />打开文件位置</ContextMenuItem
        ><ContextMenuItem @select="$emit('action', 'save')"
          ><Icon name="Download" :size="14" />另存为</ContextMenuItem
        ><ContextMenuItem @select="$emit('action', 'attach')"
          ><Icon name="Paperclip" :size="14" />添加到对话框</ContextMenuItem
        ></ContextMenuContent
      ></ContextMenuPortal
    ></ContextMenuRoot
  >
</template>
