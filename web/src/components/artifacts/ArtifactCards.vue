<script setup lang="ts">
import type { StoredFile } from "@/stores/zelos";
import { artifactIcon } from "@/lib/artifact-actions";
import { fileSize, fileFormat } from "@/lib/files";
import { computed } from 'vue';
const props = defineProps<{ files: StoredFile[]; changes: number; projectPreview?: boolean }>();
const primary = computed(() => {
  const featured = props.files.filter(file => /\.(html?|pdf|docx|xlsx|pptx|png|jpe?g|svg|mp4|webm)$/i.test(file.name) && !(props.projectPreview && /\.html?$/i.test(file.name)));
  return featured.length || props.projectPreview ? featured : props.files.slice(0, 1);
});
const supporting = computed(() => props.files.filter(file => !primary.value.some(value => value.id === file.id)));
defineEmits<{
  open: [file: StoredFile];
  share: [file: StoredFile];
  overview: [];
  changes: [];
  project: [];
}>();
</script>
<template>
  <div class="artifact-delivery" v-if="files.length || changes || projectPreview">
    <div class="artifact-card-grid" :class="{ single: primary.length + Number(!!projectPreview) === 1 }">
      <div v-if="projectPreview" class="artifact-card">
        <button class="artifact-card-main" @click="$emit('project')">
          <span class="artifact-file-symbol" data-format="HTML"><Icon name="PanelsTopLeft" :size="22" /></span>
          <span class="artifact-card-copy"><b>网站预览</b><small>点击查看当前版本</small></span>
          <Icon name="ArrowUpRight" :size="16" />
        </button>
      </div>
      <div v-for="file in primary" :key="file.id" class="artifact-card">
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
              >{{ /\.html?$/i.test(file.name) ? '网站 · 点击预览 · ' : '' }}{{ fileSize(file.size)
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
    <details v-if="supporting.length" class="supporting-files">
      <summary><Icon name="Files" :size="14" />{{ supporting.length }} 个附属文件<Icon name="ChevronRight" :size="12" /></summary>
      <button v-for="file in supporting" :key="file.id" @click="$emit('open', file)"><Icon :name="artifactIcon(file.name)" :size="14" /><span>{{ file.relative_path || file.name }}</span><small>{{ fileSize(file.size) }}</small></button>
    </details>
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
<style scoped>
.supporting-files { margin: 10px 0; color: var(--wb-secondary); font-size: 12px; }
.supporting-files summary { display: flex; align-items: center; gap: 7px; list-style: none; cursor: pointer; width: fit-content; }
.supporting-files summary::-webkit-details-marker { display: none; }
.supporting-files[open] summary > svg:last-child { transform: rotate(90deg); }
.supporting-files > button { display: flex; align-items: center; gap: 8px; width: 100%; padding: 8px; text-align: left; border-radius: 6px; }
.supporting-files > button:hover { background: var(--wb-hover); }
.supporting-files > button > span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
