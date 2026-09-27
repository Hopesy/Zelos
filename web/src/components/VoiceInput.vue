<script setup lang="ts">
import { ref, onUnmounted, watch } from "vue";
import { useZelos } from "@/stores/zelos";
import { api, post } from "@/lib/api";
defineProps<{ disabled?: boolean }>();
const emit = defineEmits<{ text: [text: string] }>();
const zelos = useZelos(),
  recording = ref(false),
  busy = ref(false);
let recorder: MediaRecorder | undefined,
  stream: MediaStream | undefined,
  timer: ReturnType<typeof setTimeout> | undefined,
  version = 0,
  jobId = "";
function release() {
  clearTimeout(timer);
  stream?.getTracks().forEach((track) => track.stop());
  stream = undefined;
  recording.value = false;
}
function dispose() {
  version++;
  if (recorder) {
    recorder.onstop = null;
    if (recorder.state === "recording") recorder.stop();
  }
  release();
  if (jobId) void post("/jobs/" + jobId + "/cancel").catch(() => {});
  jobId = "";
}
onUnmounted(dispose);
watch(() => zelos.user?.id, dispose);
async function toggle() {
  if (recording.value) {
    recorder?.stop();
    return;
  }
  if (busy.value || !zelos.requireLogin()) return;
  busy.value = true;
  const token = ++version;
  try {
    const capabilities = await api<any>("/capabilities");
    if (token !== version) return;
    if (
      !capabilities.services.some(
        (s: any) => s.kind === "transcription" && s.configured,
      )
    ) {
      zelos.openSettings("services");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder)
      throw new Error("浏览器不支持录音，请通过 HTTPS 或 localhost 访问");
    const captured = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (token !== version) {
      captured.getTracks().forEach((t) => t.stop());
      return;
    }
    stream = captured;
    const chunks: BlobPart[] = [];
    recorder = new MediaRecorder(stream);
    let bytes = 0;
    recorder.ondataavailable = (event) => {
      bytes += event.data.size;
      if (bytes > 20 * 1024 * 1024) {
        recorder!.onstop = null;
        recorder!.stop();
        release();
        zelos.notify("录音超过 20 MB，请缩短后重试");
        return;
      }
      chunks.push(event.data);
    };
    recorder.onerror = () => {
      release();
      zelos.notify("录音失败，请检查麦克风权限");
    };
    recorder.onstop = async () => {
      const mime = recorder?.mimeType || "audio/webm";
      release();
      busy.value = true;
      try {
        const file = new File(
          chunks,
          "语音输入." + (mime.includes("mp4") ? "m4a" : "webm"),
          { type: mime },
        );
        const uploaded = await zelos.upload(file);
        if (token !== version) return;
        const job = await post("/jobs", {
          kind: "transcription",
          request: { fileId: uploaded.id },
        });
        jobId = job.id;
        for (let i = 0; i < 90; i++) {
          if (token !== version) return;
          const result = await api<any>("/jobs/" + job.id);
          if (result.status === "completed") {
            emit("text", result.result.text);
            zelos.notify("转写已放入输入框，请确认后发送");
            jobId = "";
            return;
          }
          if (["failed", "cancelled", "interrupted"].includes(result.status))
            throw new Error(result.error || "转写失败");
          await new Promise((resolve) => setTimeout(resolve, 2000));
        }
        throw new Error("转写仍在执行，可在工具工作台查看");
      } catch (e) {
        if (token === version) zelos.fail(e);
      } finally {
        if (token === version) busy.value = false;
      }
    };
    recorder.start(1000);
    recording.value = true;
    timer = setTimeout(
      () => recorder?.state === "recording" && recorder.stop(),
      120000,
    );
  } catch (e) {
    if (token === version) {
      release();
      zelos.fail(e);
    }
  } finally {
    if (token === version) busy.value = false;
  }
}
</script>
<template>
  <button
    type="button"
    :class="['icon-button', 'mic', { 'media-recording': recording }]"
    :disabled="disabled || busy"
    :aria-label="recording ? '停止录音' : busy ? '正在转写' : '语音输入'"
    :title="
      recording ? '点击停止，最多录制 2 分钟' : busy ? '正在转写…' : '语音输入'
    "
    @click="toggle"
  >
    <Icon
      :name="recording ? 'Square' : busy ? 'LoaderCircle' : 'Mic'"
      :size="16"
      :class="{ 'animate-spin': busy }"
    />
  </button>
</template>
