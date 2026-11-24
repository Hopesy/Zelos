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
const modeDescription: Record<SceneMode, string> = {
  office: '整理资料、分析数据，让日常工作更轻松。',
  code: '描述需求、构建应用，把想法变成可运行的作品。',
  design: '探索灵感、打磨设计，让创意有形可见。',
};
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
  "extract-terminal-strip-drawings": "端子排识别",
  "digitize-drawing": "图纸数字化",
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
    <div class="home-atmosphere" aria-hidden="true">
      <div class="home-linen-weave" />
    </div>
    <button class="reward-pill" @click="zelos.openSettings('models')">
      <Icon name="CheckSquare" :size="14" />{{
        zelos.modelConfig.configured
          ? "模型已就绪，开始你的工作"
          : "配置模型，开启你的 AI 工作"
      }}<Icon name="ChevronRight" :size="11" />
    </button>
    <div class="home-container">
      <div class="home-main">
        <header class="home-heading">
          <div class="home-brand"><span class="home-brand-mark"><BrandMark :size="24" /></span><span>Zelos</span></div>
          <h1>今天想完成什么？</h1>
          <div class="home-description">
            <Transition name="home-description" mode="out-in">
              <p :key="mode">{{ modeDescription[mode] }}</p>
            </Transition>
          </div>
        </header>
        <div
          class="scene-track"
          :style="{ '--scene-index': modes.findIndex(item => item.id === mode) }"
          role="tablist"
          aria-label="工作场景"
          @keydown="tabs"
        >
          <span class="scene-indicator" aria-hidden="true" />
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
                <p v-if="current.requiredSkills?.length">默认技能：{{ current.requiredSkills.map(skillName).join('、') }}</p>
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
                  本次调用以输入框中的标签为准，可移除或通过 $、@ 添加。
                </p>
              </PopoverContent></Popover
            >
            <span>{{
              current.requiredSkills?.length
                ? '已在输入框选择'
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
.home-page {
  --home-linen-ink: #646872;
  isolation: isolate;
}
:global(.dark) .home-page {
  --home-linen-ink: #9aa0ad;
}
.home-atmosphere {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 460px;
  overflow: hidden;
  z-index: 0;
  pointer-events: none;
  user-select: none;
  mask-image: linear-gradient(#000 20%, transparent 100%);
}
.home-linen-weave {
  position: absolute;
  inset: 0;
  background:
    repeating-linear-gradient(0deg, transparent 0 3px, color-mix(in srgb, var(--home-linen-ink) 5.5%, transparent) 3px 4px),
    repeating-linear-gradient(90deg, transparent 0 4px, color-mix(in srgb, var(--home-linen-ink) 4%, transparent) 4px 5px);
  mask-image: radial-gradient(ellipse at 50% -15%, #000, transparent 72%);
}
.home-page > .reward-pill {
  z-index: 2;
  right: 18px;
  background: color-mix(in srgb, var(--wb-surface) 88%, transparent);
  border-color: var(--wb-line);
  color: var(--wb-secondary);
  box-shadow: 0 1px 4px rgba(15, 17, 21, 0.04);
  transition: background 160ms ease, border-color 160ms ease, color 160ms ease;
}
.home-page > .reward-pill :deep(svg) { color: currentColor; }
.home-page > .reward-pill:hover { background: var(--wb-surface); border-color: var(--z-border-strong); color: var(--wb-text); }
.home-heading {
  width: 100%;
  text-align: center;
  margin-bottom: 24px;
  animation: home-arrive 520ms cubic-bezier(.22, 1, .36, 1) both;
}
.home-brand {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  margin-bottom: 18px;
  font-size: 17px;
  font-weight: 600;
  letter-spacing: -0.025em;
  color: var(--wb-text);
}
.home-brand-mark {
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  border: 1px solid var(--z-border-strong);
  border-radius: 11px;
  background: var(--wb-surface);
  box-shadow:
    0 3px 10px -2px rgba(15, 17, 21, 0.06),
    var(--z-surface-highlight);
}
.home-main .home-heading h1 {
  margin: 0 0 8px;
  font-size: clamp(27px, 2.8vw, 34px);
  line-height: 1.35;
  font-weight: 600;
  letter-spacing: -0.03em;
  white-space: normal;
  text-wrap: balance;
}
.home-description { min-height: 24px; }
.home-description p { margin: 0; font-size: 13px; line-height: 24px; color: var(--wb-secondary); text-wrap: balance; }
.home-description-enter-active { transition: opacity 200ms ease, transform 200ms ease; }
.home-description-leave-active { transition: opacity 100ms ease, transform 100ms ease; }
.home-description-enter-from { opacity: 0; transform: translateY(5px); }
.home-description-leave-to { opacity: 0; transform: translateY(-4px); }
.scene-track {
  position: relative;
  isolation: isolate;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0;
  width: 344px;
  max-width: 100%;
  height: 42px;
  padding: 4px;
  border-radius: 999px;
  background: var(--wb-panel);
  box-shadow:
    inset 0 0 0 1px var(--wb-line),
    0 2px 6px rgba(15, 17, 21, 0.03);
}
.home-main .scene-track { margin-bottom: 28px; animation: home-arrive 520ms 60ms cubic-bezier(.22, 1, .36, 1) both; }
.scene-indicator {
  position: absolute;
  top: 4px;
  bottom: 4px;
  left: 4px;
  width: calc((100% - 8px) / 3);
  border-radius: 999px;
  background: var(--wb-primary);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.16),
    0 2px 6px rgba(15, 17, 21, 0.18);
  transform: translateX(calc(var(--scene-index) * 100%));
  transition: transform 300ms cubic-bezier(.22, 1, .36, 1), background 160ms ease;
  pointer-events: none;
}
.scene-track > button {
  position: relative;
  z-index: 1;
  justify-content: center;
  min-width: 0;
  height: 34px;
  gap: 6px;
  padding: 0 10px;
  font-size: 13px;
  font-weight: 500;
  color: var(--wb-secondary);
  transition: background 160ms ease, color 180ms ease, transform 140ms ease;
}
.scene-track > button.active {
  background: transparent;
  color: var(--wb-on-primary);
  font-weight: 500;
}
.scene-track > button :deep(svg) {
  transition: transform 180ms cubic-bezier(.22, 1, .36, 1);
}
@media (hover: hover) {
  .scene-track > button:not(.active):not(:disabled):hover {
    background: var(--wb-hover);
    color: var(--wb-text);
  }
  .scene-track > button:not(:disabled):hover :deep(svg) {
    transform: translateY(-0.5px) scale(1.05);
  }
  .scene-track > button.active:not(:disabled):hover {
    background: transparent;
  }
}
.scene-track > button:not(:disabled):active { transform: scale(.97); }
.scene-track > button:focus-visible {
  outline: 2px solid var(--z-focus-line);
  outline-offset: 3px;
}
.scene-track > button:disabled { cursor: default; opacity: .6; }
.home-input-area :deep(.scene-suggestions) { margin-bottom: 12px; }
.home-input-area :deep(.suggestion-chip) {
  background: var(--wb-surface);
  border-color: var(--wb-line);
  height: 32px;
  font-size: 12px;
  gap: 6px;
  box-shadow: 0 1px 3px rgba(15, 17, 21, 0.03);
  transition: background 150ms ease, border-color 150ms ease, color 150ms ease, transform 150ms ease, box-shadow 150ms ease;
}
@media (hover: hover) {
  .home-input-area :deep(.suggestion-chip:not(:disabled):hover) {
    transform: translateY(-1.5px);
    border-color: var(--z-border-strong);
    background: var(--wb-surface);
    color: var(--wb-text);
    box-shadow: 0 4px 10px -2px rgba(15, 17, 21, 0.07);
  }
}
@keyframes home-arrive { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }
@media (prefers-reduced-motion: reduce) {
  .home-heading, .home-main .scene-track { animation: none; }
  .home-description-enter-active, .home-description-leave-active, .home-input-area :deep(.suggestion-chip), .home-page > .reward-pill { transition: none; }
  .home-input-area :deep(.suggestion-chip:not(:disabled):hover) { transform: none; }
  .scene-indicator, .scene-track > button, .scene-track > button :deep(svg) { transition: none; }
  .scene-track > button:not(:disabled):hover :deep(svg), .scene-track > button:not(:disabled):active { transform: none; }
}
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
  position: relative;
  z-index: 1;
  height: auto;
  min-height: 100%;
}
.home-main {
  justify-content: flex-start;
  padding-top: clamp(76px, 11vh, 120px);
  padding-bottom: 72px;
  height: auto;
  min-height: 100%;
}
@media (max-height: 800px) {
  .home-main {
    padding-top: 64px;
    padding-bottom: 48px;
  }
}
@media (max-width: 540px) {
  .home-container {
    min-height: 100%;
  }
  .home-main {
    padding-top: 72px;
    padding-bottom: 45px;
  }
  .home-main .scene-track {
    margin-bottom: 24px;
  }
  .home-heading { margin-bottom: 22px; }
  .home-brand { margin-bottom: 16px; }
  .home-description { min-height: 48px; padding-inline: 8px; }
  .home-atmosphere { height: 380px; }
  .home-page > .reward-pill { right: 12px; }
}
</style>
