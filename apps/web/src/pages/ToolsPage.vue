<script setup lang="ts">
import { ref, computed, onUnmounted, watch, nextTick } from "vue";
import { useRoute } from "vue-router";
import { useZelos } from "@/stores/zelos";
import { api, post } from "@/lib/api";
import JobCard from "@/components/JobCard.vue";
import OfficeEngineSettings from "@/components/OfficeEngineSettings.vue";
import { canUseWorkspace, workspaceState, workspaceIssue, needsLocalFolder } from "@/lib/workspaces";
const zelos = useZelos(),
  route = useRoute(),
  kind = ref(String(route.query.kind || "ocr")),
  prompt = ref(""),
  title = ref("Zelos 文档"),
  fileId = ref(String(route.query.fileId || "")),
  workspaceId = ref(""),
  inputPath = ref(""),
  localCapability = ref<any>(null),
  localError = ref(""),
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
const supportsLocal = computed(() => ["ocr", "pdf", "convert", "code"].includes(kind.value));
const local = computed(() => supportsLocal.value && !!workspaceId.value);
const selectedWorkspace = computed(() => zelos.workspaces.find(space => space.id === workspaceId.value));
const localIssue = computed(() => workspaceIssue(selectedWorkspace.value, zelos.executionStatus));
const missingFolder = computed(() => needsLocalFolder(selectedWorkspace.value, zelos.executionStatus));
async function chooseFolder() { try { if (await zelos.chooseLocalWorkspace(workspaceId.value)) await checkLocal(); } catch (error) { zelos.fail(error); } }
const availableFiles = computed(() => zelos.files.filter(file => !file.device_id || (local.value && file.execution_workspace_id === workspaceId.value)));
const ready = computed(() =>
  local.value ? !localIssue.value && !!localCapability.value?.online && (kind.value !== "convert" || localCapability.value.office)
  : !capability.value
    ? false
    : ["code", "browser", "convert"].includes(kind.value)
      ? capability.value.sandbox.available
      : ["ocr", "pdf"].includes(kind.value)
        ? true
        : capability.value.services.some(
            (s: any) => s.kind === kind.value && s.configured,
          ),
);
let capabilityVersion = 0;
async function checkLocal() {
  const token = ++capabilityVersion;
  localCapability.value = null; localError.value = "";
  if (!local.value || !zelos.authenticated) return;
  if (localIssue.value) { localError.value = localIssue.value; return; }
  try {
    const value = await api(`/workspaces/${workspaceId.value}/capabilities`);
    if (token === capabilityVersion) localCapability.value = value;
  } catch (e) { if (token === capabilityVersion) localError.value = (e as Error).message; }
}
watch([workspaceId, supportsLocal, () => zelos.user?.id, localIssue], () => { void checkLocal(); });
watch(workspaceId, () => {
  const selected = zelos.files.find(file => file.id === fileId.value);
  if (selected?.device_id && selected.execution_workspace_id !== workspaceId.value) fileId.value = "";
  inputPath.value = "";
});
let handledJob = "";
watch([() => route.query.job, jobs], async ([id]) => {
  if (typeof id !== 'string' || !jobs.value.some(job => job.id === id) || handledJob === id) return;
  await nextTick();
  document.getElementById('job-' + id)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  handledJob = id;
}, { flush: 'post' });
let handledRouteFile = "";
watch(() => zelos.files.find(file => file.id === route.query.fileId), file => {
  if (!file || file.id === handledRouteFile) return;
  if (file.device_id && supportsLocal.value) workspaceId.value = file.execution_workspace_id || "";
  fileId.value = file.id; handledRouteFile = file.id;
}, { immediate: true });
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
        fileId: (needsFile.value || kind.value === "code") && !(local.value && inputPath.value.trim()) ? fileId.value || undefined : undefined,
        workspaceId: local.value ? workspaceId.value : undefined,
        inputPath: local.value && (needsFile.value || kind.value === "code") ? inputPath.value.trim() || undefined : undefined,
        language: language.value,
        format: format.value,
        url: url.value || undefined,
        voice: voice.value,
        seconds: seconds.value,
      },
    });
    submissionKey = crypto.randomUUID();
    await load();
    zelos.notify(local.value ? "作业已提交，请保持桌面端运行" : "作业已提交，关闭页面仍会继续执行");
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
        <h1>手动工具调试</h1>
        <p>从资料到成果，每一步都有记录</p>
      </div>
      <div class="tools-header-actions">
        <RouterLink to="/settings/mcp"><Button variant="outline"><Icon name="Network" />MCP 工具</Button></RouterLink>
        <RouterLink to="/settings/services"
          ><Button variant="outline"
            ><Icon name="Shapes" />配置服务</Button
          ></RouterLink
        >
      </div>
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
                : local ? (localIssue || localError ? "本地环境未就绪" : !localCapability ? "检查环境中…" : !localCapability.online ? "正在准备" : ready ? "本地就绪" : "需要文档引擎") : !capability
                  ? "检查环境中…"
                  : ready
                    ? "服务就绪"
                    : "需要配置"
            }}</span>
          </div>
          <label v-if="supportsLocal">执行位置
            <AppSelect
              v-model="workspaceId"
              :options="[
                { value: '', label: '云端工具环境' },
                ...zelos.workspaces
                  .filter(
                    (w) =>
                      w.execution_target === 'desktop' && (canUseWorkspace(w) || w.id === workspaceId),
                  )
                  .map((workspace) => ({
                    value: workspace.id,
                    label: (
                      String(workspace.name) +
                      ' · ' +
                      String(canUseWorkspace(workspace) ? '本机' : workspaceState(workspace))
                    ).trim(),
                    disabled: !canUseWorkspace(workspace),
                  })),
              ]"
            />
          </label>
          <p v-if="local" class="settings-hint">在本地文件夹中执行，成果保存到 Zelos成果 文件夹。<span v-if="needsFile || kind === 'code'">请选择资料或填写相对路径。</span><button type="button" class="brand" @click="checkLocal">刷新状态</button></p>
          <p v-if="local && !ready" class="settings-hint">{{ localIssue || localError || (localCapability?.online ? '请安装本地文档引擎后刷新。' : '本地执行环境正在准备，请稍后重试。') }} <button v-if="missingFolder" type="button" class="brand" @click="chooseFolder">选择本地文件夹</button></p>
          <OfficeEngineSettings v-if="local && !ready && !missingFolder && localCapability?.online" />
          <p v-if="!local && !ready && capability" class="settings-hint">
            {{
              ["code", "browser", "convert"].includes(kind)
                ? capability?.sandbox.message
                : "请先在服务中配置并启用对应供应商。"
            }}
          </p>
          <label v-if="needsFile || kind === 'code'"
            >{{ needsFile ? "选择资料" : "输入资料（可选）"
            }}<AppSelect
              v-model="fileId"
              :required="needsFile && !(local && inputPath.trim())"
              :disabled="local && !!inputPath.trim()"
              :options="[
                { value: '', label: '从资料库选择' },
                ...availableFiles.map((file) => ({ value: file.id, label: String(file.name).trim() })),
              ]"
            /><input
              type="file"
              aria-label="上传工具资料"
              :disabled="busy || (local && !!inputPath.trim())"
              @change="upload"
          /></label>
          <label v-if="local && (needsFile || kind === 'code')">本机相对路径{{ needsFile ? '（可替代资料选择）' : '（可选输入）' }}<Input v-model="inputPath" placeholder="例如：资料/报告.docx" maxlength="240" /></label>
          <p v-if="local && kind === 'code'" class="settings-hint">环境变量 ZELOS_INPUT 是输入文件相对路径；ZELOS_OUTPUT_DIR 是本次成果目录。</p>
          <label v-if="kind === 'ocr'"
            >识别语言<AppSelect
              v-model="language"
              :options="[
                { value: 'chi_sim', label: '简体中文与英文' },
                { value: 'eng', label: '英文' },
              ]"
            /></label
          >
          <label v-if="kind === 'code'"
            >语言<AppSelect
              v-model="language"
              :options="[
                { value: 'python', label: 'Python 3' },
                { value: 'javascript', label: 'JavaScript' },
                { value: 'shell', label: 'Shell' },
              ]"
            /></label
          >
          <label v-if="kind === 'convert'"
            >输出格式<AppSelect
              v-model="format"
              :options="[
                { value: 'pdf', label: 'PDF' },
                { value: 'docx', label: 'Word DOCX' },
                { value: 'xlsx', label: 'Excel XLSX' },
                { value: 'pptx', label: 'PowerPoint PPTX' },
              ]"
            /></label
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
            >时长<AppSelect
              v-model="seconds"
              :options="[
                { value: '4', label: '4 秒' },
                { value: '8', label: '8 秒' },
                { value: '12', label: '12 秒' },
              ]"
            /></label
          >
          <p class="settings-hint">
            {{
              kind === "ocr"
                ? "最多 10 页，识别结果需要人工核对。"
                : kind === "code"
                  ? local ? "本机权限执行；提交后开始执行，Python / Node.js 使用本机已安装环境。其他输出文件保留在工作空间，执行日志自动登记。" : "无网络容器 · 768 MB，成果请保存到 /work。"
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
        <div v-for="job in jobs" :id="'job-' + job.id" :key="job.id"><JobCard :job="job" :expanded="route.query.job === job.id" @changed="load" /></div>
      </div>
    </div>
  </section>
</template>
