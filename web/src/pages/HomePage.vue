<script setup lang="ts">
import { computed, ref, watch, nextTick, onMounted, onBeforeUnmount } from "vue";
import { useRoute, useRouter } from 'vue-router';
import { useZelos } from "@/stores/zelos";
import { api } from "@/lib/api";
import Composer from "@/components/Composer.vue";
import SceneSuggestions from "@/components/composer/SceneSuggestions.vue";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { skillCatalog } from "@/catalog/plugins";
import type { TaskScene, SceneTemplate, SceneMode } from "@/lib/task-scenes";
const zelos = useZelos(),
  composer = ref<InstanceType<typeof Composer> | null>(null);
const route = useRoute(), router = useRouter();
const catalog = ref<TaskScene[]>([]),
  loading = ref(true),
  error = ref(""),
  preview = ref(""),
  busy = ref(false);
const selected = ref<Record<string, string>>({}),
  templates = ref<Record<string, string>>({}),
  drafts: Record<string, string> = {};
const related = ref<Record<string, string[]>>({}),
  relatedError = ref(""),
  relatedLoading = ref(false);
const modes: { id: SceneMode; icon: string; name: string }[] = [
  { id: "office", icon: "Coffee", name: "日常办公" },
  { id: "code", icon: "Code2", name: "代码开发" },
  { id: "design", icon: "Palette", name: "设计创意" },
];
const mode = computed<SceneMode>(
  () => modes.find((item) => item.id === zelos.settings.scene)?.id || "office",
);
const categories = computed(() =>
  catalog.value.filter((item) => item.mode === mode.value),
);
const current = computed(() =>
  categories.value.find((item) => item.id === selected.value[mode.value]),
);
const selection = computed(() =>
  current.value
    ? {
        id: current.value.id,
        ...(templates.value[current.value.id]
          ? { templateId: templates.value[current.value.id] }
          : {}),
      }
    : undefined,
);
const available = computed(() =>
  current.value ? related.value[current.value.id] || [] : [],
);
let alive = true,
  relatedRequest = 0;
async function load() {
  loading.value = true;
  error.value = "";
  try {
    const value = await api<TaskScene[]>("/task-scenes");
    if (alive) catalog.value = value;
  } catch (e) {
    if (alive) error.value = (e as Error).message;
  } finally {
    if (alive) loading.value = false;
  }
}
async function loadRelated() {
  const request = ++relatedRequest;
  related.value = {};
  relatedError.value = "";
  if (!zelos.authenticated) {
    relatedLoading.value = false;
    return;
  }
  relatedLoading.value = true;
  try {
    const value = await api<Record<string, string[]>>("/task-scenes/skills" + (zelos.composerWorkspaceId ? '?workspaceId=' + encodeURIComponent(zelos.composerWorkspaceId) : ''));
    if (alive && request === relatedRequest) related.value = value;
  } catch {
    if (alive && request === relatedRequest)
      relatedError.value = "暂时无法确认当前空间的技能状态";
  } finally {
    if (alive && request === relatedRequest) relatedLoading.value = false;
  }
}
function select(scene?: TaskScene) {
  if (busy.value) return;
  preview.value = "";
  selected.value[mode.value] = scene?.id || "";
  if (scene?.requiredSkills?.length && !composer.value?.getPrompt().trim() && scene.templates[0]) apply(scene.templates[0]);
}
function adoptScene(scene: TaskScene) {
  zelos.settings.scene = scene.mode;
  selected.value[scene.mode] = scene.id;
  templates.value[scene.id] = scene.templates[0]?.id || '';
  preview.value = '';
}
watch([() => route.query.scene, catalog], async () => {
  const scene = catalog.value.find(item => item.id === route.query.scene);
  if (!scene || busy.value) return;
  adoptScene(scene);
  await nextTick();
  if (scene.templates[0]) apply(scene.templates[0]);
  const { scene: _scene, ...query } = route.query;
  await router.replace({ path: '/', query });
});
function apply(template: SceneTemplate) {
  if (!current.value || busy.value) return;
  preview.value = "";
  templates.value[current.value.id] = template.id;
  void composer.value?.applyTemplate(template.prompt);
}
function tabs(event: KeyboardEvent) {
  if (
    !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key) ||
    busy.value
  )
    return;
  event.preventDefault();
  const index = modes.findIndex((item) => item.id === mode.value);
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? modes.length - 1
        : (index + (event.key === "ArrowRight" ? 1 : -1) + modes.length) %
          modes.length;
  zelos.settings.scene = modes[next]!.id;
  (event.currentTarget as HTMLElement)
    .querySelectorAll<HTMLButtonElement>("button")
    [next]?.focus();
}
const labels: Record<string, string> = {
  "terminal-strip": "端子排识别",
  "financial-analysis": "金融分析",
  "investment-banking": "投资银行",
  "equity-research": "证券研究",
  "private-equity": "私募股权",
  "wealth-management": "财富规划",
  data: "数据分析",
  "deep-research": "深度研究",
  "product-management": "产品管理",
  "frontend-design": "前端设计",
  "agent-sdk-dev": "Agent 开发",
  "remotion-video-generator": "视频制作",
};
function skillName(key: string) {
  return (
    skillCatalog.find((item) => item.id === key)?.name || labels[key] || key
  );
}
watch(mode, (next, previous) => {
  drafts[previous] = composer.value?.getPrompt() || "";
  composer.value?.setPrompt(drafts[next] || "");
  preview.value = "";
});
watch(
  () => [zelos.accountEpoch, zelos.composerDraftKey],
  () => {
    selected.value = {};
    templates.value = {};
    for (const key of Object.keys(drafts)) delete drafts[key];
    composer.value?.setPrompt("");
    preview.value = "";
  },
  { flush: "sync" },
);
watch(
  () => [
    zelos.accountEpoch,
    zelos.userSkills.map((skill) => `${skill.name}:${skill.enabled}`).join("|"),
    zelos.settingsOpen,
    zelos.composerWorkspaceId,
  ],
  () => void loadRelated(),
  { immediate: true },
);
onMounted(() => void load());
onBeforeUnmount(() => {
  alive = false;
  relatedRequest++;
});
</script>
<template>
  <section class="home-page">
    <button class="reward-pill" @click="zelos.openSettings('models')">
      <Icon name="CheckSquare" :size="14" />{{
        zelos.modelConfig.configured
          ? "模型已就绪，开始你的工作"
          : "配置模型，开启你的 AI 工作"
      }}<Icon name="ChevronRight" :size="11" />
    </button>
    <div class="home-container">
      <div class="home-main">
        <h1>Zelos, 我帮你</h1>
        <div
          class="scene-track"
          role="tablist"
          aria-label="工作场景"
          @keydown="tabs"
        >
          <button
            v-for="item in modes"
            :key="item.id"
            :id="'scene-tab-' + item.id"
            role="tab"
            aria-controls="scene-panel"
            :tabindex="mode === item.id ? 0 : -1"
            :aria-selected="mode === item.id"
            :class="{ active: mode === item.id }"
            :disabled="busy"
            @click="zelos.settings.scene = item.id"
          >
            <Icon :name="item.icon" />{{ item.name }}
          </button>
        </div>
        <div
          id="scene-panel"
          class="home-input-area"
          role="tabpanel"
          :aria-labelledby="'scene-tab-' + mode"
        >
          <div
            v-if="loading"
            class="scene-loading"
            role="status"
            aria-label="正在加载场景"
          >
            <span v-for="i in 5" :key="i" />
          </div>
          <div v-else-if="error" class="scene-load-error" role="status">
            场景暂时无法加载，仍可直接输入任务。<button
              type="button"
              @click="load"
            >
              重试
            </button>
          </div>
          <SceneSuggestions
            v-else
            :scenes="categories"
            :selected="current"
            :disabled="busy"
            @select="select"
            @preview="preview = busy ? '' : $event"
            @apply="apply"
          />
          <Composer
            :key="zelos.composerDraftKey"
            ref="composer"
            home-templates
            :design="mode === 'design'"
            :scene="current"
            :scene-selection="selection"
            :template-preview="preview"
            @clear-scene="select()"
            @select-scene="adoptScene"
            @clear-preview="preview = ''"
            @busy-change="busy = $event"
          />
          <div v-if="current?.skills.length" class="scene-capabilities">
            <Popover
              ><PopoverTrigger as-child
                ><button type="button" aria-label="查看场景关联插件">
                  <Icon name="Blocks" :size="12" />场景能力<Icon
                    name="ChevronDown"
                    :size="11"
                  /></button
              ></PopoverTrigger>
              <PopoverContent side="bottom" align="start" class="scene-plugins"
                ><b>{{ current.name }} · 场景能力</b>
                <p v-if="current.requiredSkills?.length">自动加载：{{ current.requiredSkills.map(skillName).join('、') }} · 应用内置</p>
                <p v-if="current.skills.some(skill => !current?.requiredSkills?.includes(skill))">推荐技能：{{ current.skills.filter(skill => !current?.requiredSkills?.includes(skill)).map(skillName).join("、") }}</p>
                <p v-if="relatedLoading" role="status">正在读取已启用插件…</p>
                <p v-else-if="relatedError">
                  {{ relatedError }}
                  <button type="button" @click="loadRelated">重试</button>
                </p>
                <p v-else-if="available.length" class="scene-plugin-ready">
                  当前已发现：{{ available.map(skillName).join("、") }}
                </p>
                <p v-else>
                  {{
                    zelos.authenticated
                      ? "尚未启用相关专用插件，将使用当前空间已有工具。"
                      : "登录后可查看已启用的相关插件。"
                  }}
                </p>
                <p class="scene-plugins-note">
                  必需技能随场景自动加载，推荐技能按需使用。执行环境和文件在任务开始时检查。
                </p>
              </PopoverContent></Popover
            >
            <span>{{
              current.requiredSkills?.length
                ? '内置技能自动加载'
                : available.length
                ? `${available.length} 个已发现`
                : "使用当前空间可用能力"
            }}</span>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>
<style scoped>
.scene-track { max-width: 100%; height: auto; min-height: 36px; justify-content: center; }
.scene-loading {
  display: flex;
  gap: 8px;
  overflow: hidden;
  padding: 3px 0;
  margin-bottom: 12px;
}
.scene-loading span {
  flex: 0 0 104px;
  height: 32px;
  border-radius: 999px;
  background: var(--wb-panel);
}
.scene-load-error {
  font-size: 12px;
  color: var(--wb-tertiary);
  margin-bottom: 12px;
}
.scene-load-error button,
.scene-plugins button {
  text-decoration: underline;
  margin-left: 6px;
}
.scene-capabilities {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 10px 14px 0;
  color: var(--wb-tertiary);
  font-size: 11px;
}
.scene-capabilities button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.scene-capabilities button:hover {
  color: var(--wb-text);
}
.scene-plugins {
  width: min(360px, calc(100vw - 32px));
  font-size: 12px;
  padding: 16px;
}
.scene-plugins b {
  font-weight: 550;
}
.scene-plugins p {
  margin-top: 9px;
  line-height: 1.7;
  color: var(--wb-secondary);
}
.scene-plugins .scene-plugin-ready {
  color: var(--z-success);
}
.scene-plugins .scene-plugins-note {
  color: var(--wb-tertiary);
  font-size: 11px;
}
.home-container {
  min-height: 720px;
}
.home-main {
  justify-content: flex-start;
  padding-top: clamp(88px, 14vh, 150px);
  padding-bottom: 100px;
  height: auto;
  min-height: 100%;
}
@media (max-height: 800px) {
  .home-main {
    padding-top: 66px;
    padding-bottom: 60px;
  }
}
@media (max-width: 540px) {
  .home-container {
    min-height: 100%;
  }
  .home-main {
    padding-top: 80px;
    padding-bottom: 45px;
  }
  .scene-track {
    margin-bottom: 38px;
  }
}
</style>
