<script setup lang="ts">
import { ref, computed, onUnmounted, watch } from "vue";
import { useRoute } from "vue-router";
import { useZelos } from "@/stores/zelos";
import { api, post } from "@/lib/api";
import JobCard from "@/components/JobCard.vue";
const zelos = useZelos(),
  route = useRoute(),
  kind = ref(String(route.query.kind || "ocr")),
  prompt = ref(""),
  title = ref("Zelos 文档"),
  fileId = ref(String(route.query.fileId || "")),
  language = ref("chi_sim"),
  format = ref("pdf"),
  url = ref(""),
  voice = ref("coral"),
  seconds = ref("4"),
  busy = ref(false),
  error = ref(""),
  jobs = ref<any[]>([]),
  capability = ref<any>(null);
const tools = [
  ["ocr", "ScanText", "扫描识别", "提取图片和扫描 PDF 中的文字"],
  ["pdf", "FileText", "生成 PDF", "中文排版、分页和页码"],
  ["convert", "Files", "文档转换", "使用 LibreOffice 转换格式"],
  ["code", "Terminal", "代码执行", "Python / JavaScript / Shell"],
  ["browser", "Globe", "浏览网页", "获取公开网页正文与截图"],
  ["image", "Image", "图片生成", "使用你配置的图像模型"],
  ["speech", "Volume2", "语音合成", "将文字转为 AI 语音"],
  ["transcription", "Mic", "语音转写", "提取音频中的文字"],
  ["video", "Video", "视频生成", "异步生成并下载视频"],
];
const selected = computed(
  () => tools.find((x) => x[0] === kind.value) || tools[0]!,
);
const needsFile = computed(() =>
  ["ocr", "convert", "transcription"].includes(kind.value),
);
const ready = computed(() =>
  !capability.value
    ? false
    : ["code", "browser", "convert"].includes(kind.value)
      ? capability.value.sandbox.available
      : ["ocr", "pdf"].includes(kind.value)
        ? true
        : capability.value.services.some(
            (s: any) => s.kind === kind.value && s.configured,
          ),
);
let submissionKey = crypto.randomUUID();
let version = 0,
  polling = false;
const timer = setInterval(() => void load(), 2500);
onUnmounted(() => {
  version++;
  clearInterval(timer);
});
watch(
  () => route.query,
  (query) => {
    if (query.kind && tools.some((item) => item[0] === query.kind))
      kind.value = String(query.kind);
    if (query.fileId) fileId.value = String(query.fileId);
  },
);
watch(
  () => zelos.user?.id,
  async (current, previous) => {
    version++;
    jobs.value = [];
    capability.value = null;
    if (previous && current !== previous) fileId.value = "";
    const token = version;
    if (zelos.authenticated) {
      await load();
      try {
        const result = await api("/capabilities");
        if (token === version) capability.value = result;
      } catch (e) {
        error.value = (e as Error).message;
      }
    }
  },
  { immediate: true },
);
watch(
  kind,
  () => {
    error.value = "";
    language.value = kind.value === "code" ? "python" : "chi_sim";
  },
  { immediate: true },
);
async function load() {
  if (!zelos.authenticated || polling) return;
  polling = true;
  const token = version;
  try {
    const value = await api<any[]>("/jobs");
    if (token === version) {
      const was = jobs.value.some(
        (j) => j.status === "running" || j.status === "queued",
      );
      jobs.value = value;
      if (was && value.some((j) => j.status === "completed"))
        void zelos.refresh();
    }
  } catch (e) {
    if (token === version) error.value = (e as Error).message;
  } finally {
    polling = false;
  }
}
async function submit() {
  if (!zelos.requireLogin() || busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    await post("/jobs", {
      kind: kind.value,
      request: {
        idempotencyKey: submissionKey,
        prompt: prompt.value,
        title: title.value,
        fileId: fileId.value || undefined,
        language: language.value,
        format: format.value,
        url: url.value || undefined,
        voice: voice.value,
        seconds: seconds.value,
      },
    });
    submissionKey = crypto.randomUUID();
    await load();
    zelos.notify("作业已提交，关闭页面仍会继续执行");
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
async function upload(event: Event) {
  const input = event.target as HTMLInputElement,
    file = input.files?.[0];
  if (!file || !zelos.requireLogin()) return;
  busy.value = true;
  try {
    const saved = await zelos.upload(file);
    fileId.value = saved.id;
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
    input.value = "";
  }
}
</script>
<template>
  <section class="tools-page">
    <header class="extension-heading">
      <div>
        <h1>工具工作台</h1>
        <p>从资料到成果，每一步都有记录</p>
      </div>
      <RouterLink to="/settings/services"
        ><Button variant="outline"
          ><Icon name="SlidersHorizontal" />配置服务</Button
        ></RouterLink
      >
    </header>
    <div class="tools-layout">
      <nav class="tools-nav">
        <button
          v-for="item in tools"
          :key="item[0]"
          :class="{ active: kind === item[0] }"
          @click="kind = item[0]!"
        >
          <Icon :name="item[1]!" /><span>{{ item[2] }}</span>
        </button>
      </nav>
      <div class="tools-body">
        <form class="tools-form extension-form" @submit.prevent="submit">
          <div class="extension-heading">
            <div>
              <h2>{{ selected[2] }}</h2>
              <p>{{ selected[3] }}</p>
            </div>
            <span :class="['capability-badge', { ready }]">{{
              !zelos.authenticated
                ? "请先登录"
                : !capability
                  ? "检查环境中…"
                  : ready
                    ? "服务就绪"
                    : "需要配置"
            }}</span>
          </div>
          <p v-if="!ready && capability" class="settings-hint">
            {{
              ["code", "browser", "convert"].includes(kind)
                ? capability?.sandbox.message
                : "请先在扩展服务中配置并启用对应供应商。"
            }}
          </p>
          <label v-if="needsFile || kind === 'code'"
            >{{ needsFile ? "选择资料" : "输入资料（可选）"
            }}<select v-model="fileId" :required="needsFile">
              <option value="">从资料库选择</option>
              <option
                v-for="file in zelos.files"
                :key="file.id"
                :value="file.id"
              >
                {{ file.name }}
              </option></select
            ><input
              type="file"
              aria-label="上传工具资料"
              :disabled="busy"
              @change="upload"
          /></label>
          <label v-if="kind === 'ocr'"
            >识别语言<select v-model="language">
              <option value="chi_sim">简体中文与英文</option>
              <option value="eng">英文</option>
            </select></label
          >
          <label v-if="kind === 'code'"
            >语言<select v-model="language">
              <option value="python">Python 3</option>
              <option value="javascript">JavaScript</option>
              <option value="shell">Shell</option>
            </select></label
          >
          <label v-if="kind === 'convert'"
            >输出格式<select v-model="format">
              <option value="pdf">PDF</option>
              <option value="docx">Word DOCX</option>
              <option value="xlsx">Excel XLSX</option>
              <option value="pptx">PowerPoint PPTX</option>
            </select></label
          >
          <label v-if="kind === 'pdf'"
            >文档标题<Input v-model="title" required maxlength="150"
          /></label>
          <label v-if="kind === 'browser'"
            >公开网页地址<Input
              v-model="url"
              type="url"
              required
              placeholder="https://example.com"
          /></label>
          <label
            v-if="['pdf', 'code', 'image', 'speech', 'video'].includes(kind)"
            >{{
              kind === "code"
                ? "代码"
                : kind === "pdf"
                  ? "正文"
                  : kind === "speech"
                    ? "朗读文字"
                    : "描述你的创作"
            }}<Textarea
              v-model="prompt"
              required
              maxlength="32000"
              :rows="7"
              :placeholder="kind === 'code' ? 'print(1 + 1)' : '输入内容…'"
          /></label>
          <label v-if="kind === 'speech'"
            >声音 ID<Input
              v-model="voice"
              required
              placeholder="coral" /></label
          ><label v-if="kind === 'video'"
            >时长<select v-model="seconds">
              <option value="4">4 秒</option>
              <option value="8">8 秒</option>
              <option value="12">12 秒</option>
            </select></label
          >
          <p class="settings-hint">
            {{
              kind === "ocr"
                ? "最多 10 页，识别结果需要人工核对。"
                : kind === "code"
                  ? "无网络容器 · 60 秒 · 768 MB，成果请保存到 /work。"
                  : kind === "browser"
                    ? "仅支持公开网页读取，不支持登录、提交表单或付费操作。"
                    : kind === "convert"
                      ? "复杂文档排版可能变化，请核对转换结果。"
                      : ["image", "speech", "video", "transcription"].includes(
                            kind,
                          )
                        ? "由你配置的供应商执行并计费。停止本地等待不保证撤销供应商任务。"
                        : ""
            }}
          </p>
          <p v-if="error" class="form-error" role="alert">{{ error }}</p>
          <Button :disabled="busy || !ready" type="submit"
            ><Icon :name="busy ? 'LoaderCircle' : 'Play'" />{{
              busy ? "提交中…" : "开始执行"
            }}</Button
          >
        </form>
        <div class="jobs-heading">
          <h2>执行记录</h2>
          <Button variant="ghost" @click="load">刷新</Button>
        </div>
        <p v-if="!jobs.length" class="extension-empty">还没有执行记录</p>
        <JobCard v-for="job in jobs" :key="job.id" :job="job" @changed="load" />
      </div>
    </div>
  </section>
</template>
