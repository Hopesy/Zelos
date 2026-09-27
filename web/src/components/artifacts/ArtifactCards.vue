<script setup lang="ts">
import type { StoredFile } from "@/stores/zelos";
import { artifactIcon } from "@/lib/artifact-actions";
import { fileSize, fileFormat } from "@/lib/files";
defineProps<{ files: StoredFile[]; changes: number }>();
defineEmits<{
  open: [file: StoredFile];
  share: [file: StoredFile];
  overview: [];
  changes: [];
}>();
</script>
<template>
  <div class="artifact-delivery" v-if="files.length || changes">
    <div class="artifact-card-grid" :class="{ single: files.length === 1 }">
      <div v-for="file in files" :key="file.id" class="artifact-card">
        <button
          class="artifact-card-main"
          :title="file.relative_path || file.name"
          @click="$emit('open', file)"
        >
          <span
            class="artifact-file-symbol"
            :data-format="fileFormat(file.name)"
            ><Icon :name="artifactIcon(file.name)" :size="22"
          /></span>
          <span class="artifact-card-copy"
            ><b>{{ file.name }}</b
            ><small
              >{{ fileSize(file.size)
              }}<template v-if="(file.version || 1) > 1">
                · 版本 {{ file.version }}</template
              ></small
            ></span
          >
        </button>
        <button
          class="icon-button"
          :aria-label="'分享 ' + file.name"
          title="分享"
          @click="$emit('share', file)"
        >
          <Icon name="Share2" :size="15" />
        </button>
      </div>
    </div>
    <div class="artifact-delivery-links">
      <button v-if="files.length" @click="$emit('overview')">
        <Icon name="Files" :size="14" />查看所有产物
        <span>{{ files.length }}</span
        ><Icon name="ChevronRight" :size="13" /></button
      ><button v-if="changes" @click="$emit('changes')">
        <Icon name="GitBranch" :size="14" />查看所有变更
        <span>{{ changes }}</span
        ><Icon name="ChevronRight" :size="13" />
      </button>
    </div>
  </div>
</template>
