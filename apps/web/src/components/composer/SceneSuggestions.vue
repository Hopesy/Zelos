<script setup lang="ts">
import {
  computed,
  nextTick,
  onMounted,
  onBeforeUnmount,
  ref,
  watch,
} from "vue";
import { useResizeObserver } from "@vueuse/core";
import { browseTaskScenes, type TaskScene, type SceneTemplate } from "@/lib/task-scenes";
import { useZelos } from '@/stores/zelos';
import SceneFavoriteButton from './SceneFavoriteButton.vue';
const zelos = useZelos(), onlyFavorites = ref(false);
const props = defineProps<{
  scenes: TaskScene[];
  selected?: TaskScene;
  disabled?: boolean;
}>();
const emit = defineEmits<{
  select: [scene: TaskScene | undefined];
  preview: [text: string];
  apply: [template: SceneTemplate];
}>();
const visibleScenes = computed(() => browseTaskScenes(props.scenes, zelos.sceneFavorites, { onlyFavorites: onlyFavorites.value }));
watch(() => zelos.accountEpoch, () => { onlyFavorites.value = false; });
const track = ref<HTMLElement | null>(null),
  left = ref(false),
  right = ref(false);
const contentKey = computed(
  () => props.selected?.id || props.scenes[0]?.mode || "empty",
);
function measure() {
  const el = track.value;
  left.value = !!el && el.scrollLeft > 1;
  right.value = !!el && el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
}
function scroll(direction: number) {
  track.value?.scrollBy({
    left: direction * Math.max(180, track.value.clientWidth * 0.75),
    behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
      ? "instant"
      : "smooth",
  });
}
function wheel(event: WheelEvent) {
  const el = track.value;
  if (!el || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
  if ((event.deltaY > 0 && right.value) || (event.deltaY < 0 && left.value)) {
    event.preventDefault();
    el.scrollLeft += event.deltaY;
  }
}
function keys(event: KeyboardEvent) {
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  const buttons = Array.from(
    track.value?.querySelectorAll<HTMLButtonElement>("button") || [],
  );
  const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
  if (index < 0) return;
  event.preventDefault();
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? buttons.length - 1
        : Math.min(
            buttons.length - 1,
            Math.max(0, index + (event.key === "ArrowRight" ? 1 : -1)),
          );
  buttons[next]?.focus();
  buttons[next]?.scrollIntoView({ block: "nearest", inline: "nearest" });
}
watch(contentKey, async () => {
  emit("preview", "");
  await nextTick();
  if (track.value) track.value.scrollLeft = 0;
  measure();
});
watch(
  visibleScenes,
  async () => {
    await nextTick();
    measure();
  },
);
let measureFrame: number | undefined;
useResizeObserver(track, () => {
  if (measureFrame !== undefined) cancelAnimationFrame(measureFrame);
  // Arrow visibility updates layout; measure after this ResizeObserver delivery.
  measureFrame = requestAnimationFrame(() => { measureFrame = undefined; measure(); });
});
onMounted(measure);
onBeforeUnmount(() => { if (measureFrame !== undefined) cancelAnimationFrame(measureFrame); emit("preview", ""); });
</script>
<template>
  <div class="scene-suggestions">
    <div v-if="selected" class="scene-suggestions-heading">
      <button
        type="button"
        :disabled="disabled"
        @click="emit('select', undefined)"
      >
        <Icon name="ArrowLeft" :size="13" />{{ onlyFavorites ? '我的收藏' : '全部场景' }}</button
      ><span>选择任务模板，或直接描述你的需求</span>
      <SceneFavoriteButton :scene="selected" :disabled="disabled" class="selected-favorite" />
    </div>
    <div class="scene-suggestions-bar">
    <div
      class="scene-scroll"
      :class="{
        'has-left': left,
        'has-right': right,
        'showing-templates': !!selected,
      }"
    >
      <button
        v-if="left"
        class="scene-scroll-arrow previous"
        type="button"
        aria-label="向左浏览"
        @click="scroll(-1)"
      >
        <Icon name="ChevronLeft" :size="16" />
      </button>
      <div
        ref="track"
        class="scene-scroll-track"
        :aria-label="selected ? selected.name + '任务模板' : '快捷场景'"
        @scroll.passive="measure"
        @wheel="wheel"
        @keydown="keys"
        @mouseleave="emit('preview', '')"
      >
        <template v-if="selected">
          <button
            v-for="item in selected.templates"
            :key="item.id"
            class="scene-template-card"
            type="button"
            :disabled="disabled"
            @mouseenter="emit('preview', item.prompt)"
            @mouseleave="emit('preview', '')"
            @focus="emit('preview', item.prompt)"
            @blur="emit('preview', '')"
            @click="
              emit('preview', '');
              emit('apply', item);
            "
          >
            <span>{{ item.title }}</span
            ><Icon name="ArrowUpRight" :size="15" />
          </button>
        </template>
        <template v-else>
          <button
            v-for="scene in visibleScenes"
            :key="scene.id"
            class="suggestion-chip"
            type="button"
            :disabled="disabled"
            @click="emit('select', scene)"
          >
            <Icon :name="scene.icon" :size="16" />{{ scene.name }}<Icon v-if="zelos.sceneFavorites.includes(scene.id)" name="Star" :size="11" class="favorite-indicator" />
          </button>
          <p v-if="!visibleScenes.length" class="scene-favorites-empty">当前分类暂无收藏，选择场景后点击星标即可收藏。</p>
        </template>
      </div>
      <button
        v-if="right"
        class="scene-scroll-arrow next"
        type="button"
        aria-label="向右浏览"
        @click="scroll(1)"
      >
        <Icon name="ChevronRight" :size="16" />
      </button>
    </div>
    <div v-if="!selected" class="scene-favorites-filter">
      <button type="button" :aria-pressed="onlyFavorites" :disabled="disabled" @click="onlyFavorites = !onlyFavorites"><Icon name="Star" :size="13" />我的收藏</button>
    </div>
    </div>
  </div>
</template>
<style scoped>
.scene-suggestions {
  min-width: 0;
  margin-bottom: 12px;
}
.scene-suggestions-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.scene-suggestions-heading .selected-favorite { margin-left: auto; }
.scene-favorites-filter { flex-shrink: 0; margin-left: auto; }
.scene-favorites-filter button { display: inline-flex; align-items: center; gap: 5px; padding: 5px 8px; border-radius: 999px; color: var(--wb-tertiary); font-size: 11.5px; }
.scene-favorites-filter button[aria-pressed="true"], .scene-favorites-filter button:hover { color: var(--wb-text); background: var(--wb-panel); }
.favorite-indicator { fill: currentColor; color: var(--wb-primary); }
.scene-favorites-empty { font-size: 12px; color: var(--wb-tertiary); padding: 8px 2px; }
.scene-suggestions-heading {
  display: flex;
  align-items: center;
  gap: 16px;
  font-size: 11px;
  color: var(--wb-tertiary);
  margin-bottom: 9px;
}
.scene-suggestions-heading button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--wb-secondary);
  flex-shrink: 0;
}
.scene-scroll {
  position: relative;
  flex: 1;
  min-width: 0;
}
.scene-scroll-track {
  display: flex;
  align-items: stretch;
  gap: 8px;
  overflow-x: auto;
  overscroll-behavior-x: contain;
  scrollbar-width: none;
  padding: 3px 2px;
}
.scene-scroll-track::-webkit-scrollbar {
  display: none;
}
.has-left .scene-scroll-track {
  padding-left: 30px;
}
.has-right .scene-scroll-track {
  padding-right: 30px;
}
.scene-template-card {
  flex: 0 0 186px;
  display: flex;
  justify-content: space-between;
  gap: 14px;
  text-align: left;
  align-items: center;
  padding: 16px 14px;
  min-height: 64px;
  border: 1px solid var(--wb-line);
  border-radius: 12px;
  color: var(--wb-secondary);
  background: var(--wb-surface);
  font-size: 12px;
  line-height: 1.5;
  transition:
    background 0.16s,
    border-color 0.16s;
}
.scene-template-card > svg {
  flex-shrink: 0;
  color: var(--wb-tertiary);
}
.scene-template-card:hover,
.scene-template-card:focus-visible {
  background: var(--wb-panel);
  border-color: var(--wb-tertiary);
}
.scene-scroll-arrow {
  position: absolute;
  z-index: 2;
  top: 50%;
  transform: translateY(-50%);
  display: grid;
  place-items: center;
  height: 28px;
  width: 28px;
  border: 1px solid var(--wb-line);
  border-radius: 50%;
  background: var(--wb-canvas);
  color: var(--wb-secondary);
}
.previous {
  left: 0;
  box-shadow: 6px 0 10px 5px var(--wb-canvas);
}
.next {
  right: 0;
  box-shadow: -6px 0 10px 5px var(--wb-canvas);
}
button:focus-visible {
  outline: 2px solid var(--wb-primary);
  outline-offset: -2px;
}
button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
@media (max-width: 540px) {
  .scene-template-card {
    flex-basis: 166px;
  }
  .scene-suggestions-heading {
    gap: 10px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .scene-template-card {
    transition: none;
  }
}
</style>
