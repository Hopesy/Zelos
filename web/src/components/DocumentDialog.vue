<script setup lang="ts">
import { ref, watch, computed } from "vue";
import { useZelos, type StoredFile } from "@/stores/zelos";
import { api, post, patch, downloadUrl } from "@/lib/api";
import MarkdownText from "./MarkdownText.vue";
import DocumentPreview from "./DocumentPreview.vue";
import OfficePreview from "./OfficePreview.vue";
import type { DocumentContent } from "@/lib/files";
const props = defineProps<{
  open: boolean;
  file?: StoredFile | null;
  projectId?: string;
}>();
const emit = defineEmits<{ "update:open": [open: boolean] }>();
const zelos = useZelos(),
  title = ref(""),
  content = ref(""),
  editing = ref(false),
  busy = ref(false),
  error = ref(""),
  loaded = ref(false);
const document = ref<DocumentContent | null>(null);
const office = computed(() => /\.(docx|xlsx|pptx|odt|ods|odp)$/i.test(props.file?.name || ''));
const media = computed(() =>
  /\.(png|jpg|jpeg|gif|webp)$/i.test(props.file?.name || "")
    ? "image"
    : /\.(mp3|wav|ogg|webm|m4a)$/i.test(props.file?.name || "")
      ? "audio"
      : /\.mp4$/i.test(props.file?.name || "")
        ? "video"
        : "",
);
let version = 0;
watch(
  [() => props.open, () => props.file?.id],
  async () => {
    const current = ++version;
    if (!props.open) return;
    busy.value = false;
    error.value = "";
    content.value = "";
    document.value = null;
    title.value = props.file?.name || "未命名文档.md";
    editing.value = !props.file;
    loaded.value = !props.file;
    if (props.file && (media.value || office.value)) {
      loaded.value = true;
      return;
    }
    if (props.file) {
      busy.value = true;
      try {
        const data = await api<DocumentContent>(
          `/files/${props.file.id}/content`,
        );
        if (current === version) {
          content.value = data.content;
          document.value = data;
          loaded.value = true;
        }
      } catch (e) {
        if (current === version) error.value = (e as Error).message;
      } finally {
        if (current === version) busy.value = false;
      }
    }
  },
  { immediate: true },
);
async function save() {
  if (!zelos.requireLogin() || busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    const file = props.file
      ? await patch<StoredFile>(`/files/${props.file.id}`, {
          name: title.value,
          content: content.value,
        })
      : await post<StoredFile>("/documents", {
          name: title.value,
          content: content.value,
          projectId: props.projectId,
        });
    zelos.files = [file, ...zelos.files.filter((f) => f.id !== file.id)];
    emit("update:open", false);
    zelos.notify("文档已保存");
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <Modal
    :open="open"
    :title="file ? file.name : '新建文档'"
    class="document-modal"
    @update:open="emit('update:open', $event)"
    ><div class="document-actions">
      <a
        v-if="file && /\.pdf$/i.test(file.name)"
        :href="`/api/files/${file.id}/preview`"
        target="_blank"
        rel="noopener"
        >查看 PDF 原文</a
      >
      <Button
        v-if="!file || (file.kind === 'document' && loaded)"
        variant="outline"
        @click="editing = !editing"
        ><Icon name="Pencil" />{{ editing ? "预览" : "编辑" }}</Button
      ><a v-if="file" class="download-link" :href="downloadUrl(file.id)"
        ><Icon name="Download" :size="15" />下载原文件</a
      >
      <RouterLink
        v-if="file && /\.(pdf|png|jpe?g)$/i.test(file.name)"
        :to="{ path: '/tools', query: { kind: 'ocr', fileId: file.id } }"
        class="download-link"
        @click="emit('update:open', false)"
        >识别扫描文字</RouterLink
      >
      <RouterLink
        v-if="file && /\.(docx?|xlsx?|pptx?|odt|ods|odp|rtf)$/i.test(file.name)"
        :to="{ path: '/tools', query: { kind: 'convert', fileId: file.id } }"
        class="download-link"
        @click="emit('update:open', false)"
        >转换格式</RouterLink
      >
      <div class="flex-1" />
      <Button
        v-if="!file || (file.kind === 'document' && loaded)"
        :disabled="busy || !title.trim()"
        @click="save"
        >{{ busy ? "保存中…" : "保存" }}</Button
      >
    </div>
    <p v-if="error" class="form-error" role="alert">{{ error }}</p>
    <p v-else-if="busy && !loaded" class="document-processing" role="status">
      <Icon
        name="LoaderCircle"
        :size="18"
        class="animate-spin"
      />正在提取文档内容，首次读取可能需要几秒…
    </p>
    <div v-if="open && office && file" class="office-dialog-preview"><OfficePreview :base="`/files/${file.id}`" :name="file.name" /></div>
    <img
      v-else-if="media === 'image' && file"
      class="media-preview"
      :src="`/api/files/${file.id}/preview`"
      :alt="file.name" /><audio
      v-else-if="media === 'audio' && file"
      class="media-preview"
      controls
      :src="`/api/files/${file.id}/preview`" /><video
      v-else-if="media === 'video' && file"
      class="media-preview"
      controls
      :src="`/api/files/${file.id}/preview`" />
    <template v-else-if="loaded"
      ><label v-if="editing" class="field-label"
        >文档名称<Input v-model="title" maxlength="180" /></label
      ><Textarea
        v-if="editing"
        v-model="content"
        placeholder="开始记录内容，支持 Markdown"
        class="document-editor" /><DocumentPreview
        v-else-if="document && document.format !== 'markdown'"
        :document="document" /><MarkdownText
        v-else
        :text="content || '文档暂无内容'" /></template
  ></Modal>
</template>
<style scoped>
.office-dialog-preview{height: min(72vh, 900px);min-height:360px;border:1px solid var(--wb-line);border-radius:10px;overflow:hidden}
</style>
