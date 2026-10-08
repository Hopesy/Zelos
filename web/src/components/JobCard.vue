<script setup lang="ts">
import { computed, ref } from "vue";
import { post, statusLabel, formatDate, downloadUrl } from "@/lib/api";
import ArtifactPreview from "./artifacts/ArtifactPreview.vue";
const props = defineProps<{ job: any; expanded?: boolean }>();
const emit = defineEmits<{ changed: [] }>();
const busy = ref(false),
  error = ref(""),
  confirm = ref(false),
  preview = ref<any>(null);
const names: Record<string, string> = {
  ocr: "扫描识别",
  pdf: "生成 PDF",
  convert: "文档转换",
  code: "代码执行",
  browser: "浏览网页",
  image: "图片生成",
  speech: "语音合成",
  transcription: "语音转写",
  video: "视频生成",
};
const phases: Record<string, string> = {
  prepare: "准备执行",
  submit: "请求生成",
  retrieve: "获取生成结果",
  save: "保存成果",
  done: "成果已保存",
};
const active = computed(() => ["queued", "running"].includes(props.job.status));
async function act(command: string, allowResubmit = false) {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    await post(`/jobs/${props.job.id}/${command}`, { allowResubmit });
    confirm.value = false;
    emit("changed");
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <details class="job-card" :open="expanded || active || !!job.error">
    <summary>
      <b>{{ names[job.kind] || "后台作业" }}</b
      ><small>{{ formatDate(job.created) }}</small
      ><span :class="['job-status', job.status]">{{
        statusLabel(job.status)
      }}</span>
    </summary>
    <div class="job-content">
      <p class="settings-hint">
        {{ phases[job.phase] || "准备执行"
        }}<span v-if="job.request?.workspaceId"> · 本机执行</span><span v-if="job.attempts > 1"> · 第 {{ job.attempts }} 次处理</span>
      </p>
      <p v-if="active && job.result?.progress?.progress != null">
        生成进度 {{ job.result.progress.progress }}%
      </p>
      <p v-if="job.error" class="form-error" role="alert">{{ job.error }}</p>
      <p
        v-for="warning in job.result?.warnings"
        :key="warning"
        class="settings-hint"
      >
        {{ warning }}
      </p>
      <details v-if="job.result?.text">
        <summary>查看执行结果</summary>
        <pre>{{ job.result.text }}</pre>
        <p v-if="job.result.textTruncated" class="settings-hint">
          完整结果请下载文本文件。
        </p>
      </details>
      <div v-for="file in job.result?.files" :key="file.id" class="job-output">
        <img
          v-if="/\.(png|jpe?g|webp)$/i.test(file.name)"
          :src="`/api/files/${file.id}/preview`"
          :alt="file.name"
          loading="lazy"
        />
        <video
          v-else-if="/\.mp4$/i.test(file.name)"
          :src="`/api/files/${file.id}/preview`"
          controls
          preload="metadata"
        />
        <audio
          v-else-if="/\.(mp3|wav|ogg)$/i.test(file.name)"
          :src="`/api/files/${file.id}/preview`"
          controls
          preload="metadata"
        />
        <div class="extension-row">
          <b>{{ file.name }}</b
          ><Button variant="outline" @click="preview = file">预览</Button
          ><a class="brand" :href="downloadUrl(file.id)">下载</a>
        </div>
      </div>
      <p v-if="error" class="form-error" role="alert">{{ error }}</p>
      <div v-if="!job.readOnly" class="job-buttons">
        <Button
          v-if="active"
          :disabled="busy"
          variant="outline"
          @click="act('cancel')"
          >停止等待</Button
        >
        <Button
          v-if="job.retryMode"
          :disabled="busy"
          variant="outline"
          @click="job.retryMode === 'confirm' ? (confirm = true) : act('retry')"
          >{{
            job.retryMode === "resume"
              ? "继续获取成果"
              : job.retryMode === "confirm"
                ? "重新生成"
                : "重试此步骤"
          }}</Button
        >
        <Button v-if="job.canRegenerate && job.retryMode === 'resume'" :disabled="busy" variant="ghost" @click="confirm = true">重新生成</Button>
        <RouterLink
          v-if="job.task_id && !expanded"
          :to="`/task/${job.task_id}`"
          class="brand"
          >返回原对话</RouterLink
        >
      </div>
    </div>
  </details>
  <Modal
    :open="!!preview"
    :title="preview?.name || '成果预览'"
    class="job-preview-dialog"
    @update:open="!$event && (preview = null)"
  ><ArtifactPreview v-if="preview" :file="preview" /></Modal>
  <Modal
    v-model:open="confirm"
    title="重新请求生成"
    description="上次请求可能已被供应商接收，但目前无法取得成果。重新生成会发送一次新请求，可能再次计费。已有成果和其他步骤会保留。"
    ><div class="modal-actions">
      <Button variant="outline" @click="confirm = false">取消</Button
      ><Button :disabled="busy" @click="act('retry', true)"
        >确认重新生成</Button
      >
    </div></Modal
  >
</template>
<style scoped>
:global(.job-preview-dialog) { width: min(900px, calc(100vw - 24px)); max-width: min(900px, calc(100vw - 24px)) !important; max-height: calc(100dvh - 24px); overflow: auto; }
.job-output img,
.job-output video {
  display: block;
  max-width: 100%;
  max-height: 320px;
  object-fit: contain;
  border-radius: 8px;
  margin-top: 12px;
}
.job-output audio {
  width: 100%;
  margin-top: 12px;
}
.job-buttons {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 12px;
}
.job-card summary small {
  color: var(--wb-tertiary);
}
</style>
