<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { useZelos } from "@/stores/zelos";
import {api} from '@/lib/api';
import {browseTaskScenes, type TaskScene} from '@/lib/task-scenes';
import SceneFavoriteButton from '@/components/composer/SceneFavoriteButton.vue';
type WorkScene={id:string;name:string;icon:string;color:string;description:string;deliverables:string[];artwork:string};
const catalog=ref<TaskScene[]>([]);
async function loadScenes(){const current=epoch;try{const values=await api<TaskScene[]>('/task-scenes');if(current!==epoch)return;catalog.value=values;}catch(e){if(current===epoch)error.value=(e as Error).message;}}
import SceneArtwork from "./SceneArtwork.vue";
const zelos = useZelos(),
  router = useRouter();
const search = ref(""),
  onlyFavorites = ref(false),
  error = ref("");
const scenes = computed<WorkScene[]>(() => browseTaskScenes(catalog.value, zelos.sceneFavorites, {
  query: search.value,
  onlyFavorites: onlyFavorites.value,
}).map(s => ({
  id: s.id, name: s.name, icon: s.icon,
  color: ({office:'#3b3f47',code:'#1f2126',design:'#525762'})[s.mode],
  description: s.guidance,
  deliverables: s.templates.slice(0,3).map(t => t.title),
  artwork: ({drawings:'drawings',data:'analysis',finance:'analysis',research:'research',slides:'presentation'} as Record<string,string>)[s.id]
    || (s.mode === 'code' ? 'development' : s.mode === 'design' ? 'product' : 'writing'),
})));
let epoch = 0;
watch(
  () => zelos.user?.id,
  () => {
    epoch++;
    onlyFavorites.value = false;
    error.value = "";void loadScenes();
  },
  {immediate:true},
);
onBeforeUnmount(() => epoch++);
function open(scene: WorkScene) {
  void router.push({ path: '/', query: { scene: scene.id } });
}
</script>
<template>
  <div class="plugin-section-heading">
    <div>
      <h2>从一个场景开始</h2>
      <p>选择你要完成的工作，再告诉 Zelos 具体目标。</p>
    </div>
    <SearchBox v-model="search" placeholder="搜索场景或成果" />
  </div>
  <div class="scene-list-filter"><button type="button" :aria-pressed="!onlyFavorites" @click="onlyFavorites = false">浏览场景</button><button type="button" :aria-pressed="onlyFavorites" @click="onlyFavorites = true"><Icon name="Star" :size="13" />我的收藏<span v-if="zelos.sceneFavorites.length">{{ zelos.sceneFavorites.length }}</span></button></div>
  <p v-if="error" class="form-error" role="alert">{{error}}</p>
  <div class="plugin-card-grid scene-grid">
    <article v-for="scene in scenes" :key="scene.id" class="scene-card-container">
    <button
      class="expert-scene-card"
      type="button"
      :style="{ '--scene-accent': scene.color }"
      :aria-labelledby="'scene-title-' + scene.id"
      :aria-describedby="'scene-description-' + scene.id"
      @click="open(scene)"
    >
      <SceneArtwork :scene="scene.artwork" />
      <span class="expert-scene-body">
        <span class="expert-scene-title"
          ><span class="expert-scene-symbol"
            ><Icon :name="scene.icon" :size="18" /></span
          ><span :id="'scene-title-' + scene.id" class="expert-scene-name">{{
            scene.name
          }}</span></span
        >
        <span
          :id="'scene-description-' + scene.id"
          class="expert-scene-description"
          >{{ scene.description }}</span
        >
        <span class="expert-scene-deliverables" aria-label="可产出的成果"
          ><span v-for="item in scene.deliverables" :key="item">{{
            item
          }}</span></span
        >
        <span class="expert-scene-action"
          ><span>开始使用</span
          ><span class="expert-scene-arrow"
            ><Icon name="ArrowUpRight" :size="16" /></span
        ></span>
      </span>
    </button>
    <SceneFavoriteButton :scene="scene" class="card-favorite" />
    </article>
  </div>
  <EmptyState
    v-if="!scenes.length"
    :icon="onlyFavorites && !search.trim() ? 'Star' : 'Search'"
    :title="onlyFavorites && !search.trim() ? '还没有收藏场景' : '没有找到相关场景'"
    :description="onlyFavorites && !search.trim() ? '点击场景卡片右上角的星标，将常用场景收在这里。' : '试试其他关键词'"
  />
</template>

<style scoped>
.scene-list-filter { display: inline-flex; gap: 2px; padding: 3px; border-radius: 9px; background: var(--wb-panel); border: 1px solid var(--wb-line); margin: 0 0 18px; }
.scene-list-filter button { display: inline-flex; align-items: center; gap: 6px; height: 28px; border-radius: 6.5px; padding: 0 11px; font-size: 12.5px; color: var(--wb-secondary); transition: background-color 120ms ease, color 120ms ease, box-shadow 120ms ease; }
.scene-list-filter button[aria-pressed="true"] { background: var(--wb-surface); color: var(--wb-text); font-weight: 500; box-shadow: 0 1px 2.5px rgba(15, 17, 21, 0.06), 0 0 0 0.5px var(--wb-line); }
:global(.dark) .scene-list-filter button[aria-pressed="true"] { background: #282b32; }
.scene-list-filter button:focus-visible { outline: 2px solid var(--wb-primary); outline-offset: 2px; }
.scene-list-filter span { font-variant-numeric: tabular-nums; color: var(--wb-tertiary); }
.scene-card-container { position: relative; min-width: 0; }
.card-favorite { position: absolute; top: 10px; right: 10px; background: var(--wb-canvas); }
.expert-scene-card {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  min-width: 0;
  overflow: hidden;
  text-align: left;
  border: 1px solid var(--wb-line);
  border-radius: 16px;
  background: var(--wb-canvas);
  box-shadow: 0 2px 4px #00000002;
  transition:
    border-color 180ms ease,
    box-shadow 180ms ease;
}
.expert-scene-card:hover {
  border-color: color-mix(in srgb, var(--scene-accent) 38%, var(--wb-line));
  box-shadow: 0 8px 24px #00000008;
}
.expert-scene-card:focus-visible {
  outline: 2px solid var(--wb-primary);
  outline-offset: 3px;
}
.expert-scene-body {
  display: flex;
  flex: 1;
  flex-direction: column;
  padding: 20px 22px 15px;
}
.expert-scene-title {
  display: flex;
  align-items: center;
  gap: 9px;
}
.expert-scene-symbol {
  display: grid;
  place-items: center;
  color: color-mix(in srgb, var(--scene-accent) 80%, var(--wb-text));
}
.expert-scene-name {
  font-size: 17px;
  line-height: 26px;
  font-weight: 600;
  letter-spacing: -0.2px;
}
.expert-scene-description {
  margin-top: 10px;
  color: var(--wb-secondary);
  font-size: 12px;
  line-height: 1.8;
  min-height: 44px;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}
.expert-scene-deliverables {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 15px 0 20px;
}
.expert-scene-deliverables > span {
  padding: 3px 7px;
  border-radius: 5px;
  background: var(--wb-panel);
  color: var(--wb-secondary);
  font-size: 10px;
  line-height: 18px;
  white-space: nowrap;
}
.expert-scene-action {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--wb-line);
  margin-top: auto;
  font-size: 12px;
  font-weight: 500;
}
.expert-scene-arrow {
  display: grid;
  place-items: center;
  width: 27px;
  height: 27px;
  border: 1px solid var(--wb-line);
  border-radius: 50%;
  color: var(--wb-secondary);
  transition:
    background 180ms ease,
    color 180ms ease,
    border-color 180ms ease;
}
.expert-scene-card:hover .expert-scene-arrow,
.expert-scene-card:focus-visible .expert-scene-arrow {
  color: var(--wb-on-primary);
  background: var(--wb-primary);
  border-color: var(--wb-primary);
}
@media (max-width: 540px) {
  .expert-scene-body {
    padding: 18px 20px 14px;
  }
  .expert-scene-description {
    min-height: 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  .expert-scene-card,
  .expert-scene-arrow {
    transition: none;
  }
}
</style>
