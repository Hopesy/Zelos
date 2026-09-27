<script setup lang="ts">
import { ref } from "vue";
import { useZelos, type StoredFile } from "@/stores/zelos";
import { patch, post, remove, downloadUrl, formatDate } from "@/lib/api";
import DocumentDialog from "./DocumentDialog.vue";
import ArtifactShareDialog from "./artifacts/ArtifactShareDialog.vue";
import { fileAction } from "@/lib/artifact-actions";
import { fileFormat, fileSize } from "@/lib/files";
defineProps<{ files: StoredFile[] }>();
const zelos = useZelos(),
  selected = ref<StoredFile | null>(null),
  preview = ref(false),
  deleting = ref<StoredFile | null>(null),
  busy = ref(false);
const sharing = ref<StoredFile | null>(null), desktop = Boolean(window.zelosDesktop);
async function reveal(file: StoredFile) { try { await fileAction(file, "reveal"); } catch (e) { zelos.fail(e); } }
async function star(file: StoredFile) {
  try {
    const result = await patch<StoredFile>(`/files/${file.id}`, {
      starred: !file.starred,
    });
    zelos.files = zelos.files.map((f) => (f.id === file.id ? result : f));
  } catch (e) {
    zelos.fail(e);
  }
}
const indexLabels: Record<string,string> = { pending:'正文索引中', ready:'正文可检索', partial:'正文部分可检索', failed:'正文索引失败', empty:'无可检索文字', unsupported:'仅检索文件名' };
async function reindex(file: StoredFile) {
  try { const result = await post<StoredFile>(`/files/${file.id}/index`); zelos.files = zelos.files.map(f => f.id === file.id ? result : f); zelos.notify('已重新加入正文索引队列'); }
  catch(e) { zelos.fail(e); }
}
async function erase() {
  if (!deleting.value || busy.value) return;
  busy.value = true;
  try {
    await remove(`/files/${deleting.value.id}`);
    zelos.files = zelos.files.filter((f) => f.id !== deleting.value!.id);
    deleting.value = null;
    zelos.notify("文件已删除");
  } catch (e) {
    zelos.fail(e);
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <div class="real-file-table">
    <div class="real-file-row file-head">
      <span>名称</span><span>大小</span><span>创建时间</span><span>操作</span>
    </div>
    <div v-for="file in files" :key="file.id" class="real-file-row">
      <button
        class="file-name"
        @click="
          selected = file;
          preview = true;
        "
      >
        <span class="attachment-format">{{ fileFormat(file.name) }}</span
        ><span>{{ file.name }}<small class="file-index-label" :title="file.search_error || ''">{{ indexLabels[file.search_status || ''] }}</small></span></button
      ><span class="muted">{{ fileSize(file.size) }}</span
      ><span class="muted">{{ formatDate(file.created) }}</span>
      <div class="file-actions">
        <button :aria-label="'分享 ' + file.name" @click="sharing = file"><Icon name="Share2" :size="15" /></button>
        <button v-if="desktop" :aria-label="'打开位置 ' + file.name" @click="reveal(file)"><Icon name="Folder" :size="15" /></button>
        <button v-if="file.search_status === 'failed' || file.search_status === 'empty'" aria-label="重新索引正文" @click="reindex(file)"><Icon name="RefreshCw" :size="15" /></button>
        <button
          :aria-label="file.starred ? '取消收藏' : '收藏文件'"
          :class="{ brand: file.starred }"
          @click="star(file)"
        >
          <Icon
            name="Star"
            :size="15"
            :fill="file.starred ? 'currentColor' : 'none'"
          /></button
        ><a :href="downloadUrl(file.id)" :aria-label="'下载 ' + file.name"
          ><Icon name="Download" :size="15" /></a
        ><button :aria-label="'删除 ' + file.name" @click="deleting = file">
          <Icon name="Trash2" :size="15" />
        </button>
      </div>
    </div>
    <EmptyState
      v-if="!files.length"
      icon="Files"
      title="暂无文件"
      description="上传资料或通过任务生成文件"
    />
  </div>
  <ArtifactShareDialog :file="sharing" @close="sharing = null" /><DocumentDialog v-model:open="preview" :file="selected" /><Modal
    :open="!!deleting"
    title="删除文件"
    :description="'确定删除“' + (deleting?.name || '') + '”？'"
    @update:open="!$event && (deleting = null)"
    ><div class="modal-actions">
      <Button variant="outline" @click="deleting = null">取消</Button
      ><Button :disabled="busy" @click="erase">删除</Button>
    </div></Modal
  >
</template>
<style scoped>.file-index-label{display:block;font-size:10px;font-weight:400;line-height:1.6;color:var(--wb-tertiary);margin-top:3px}</style>
