<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { useZelos } from "@/stores/zelos";
import {api} from '@/lib/api';
import type {TaskScene} from '@/lib/task-scenes';
type WorkScene={id:string;name:string;icon:string;color:string;description:string;deliverables:string[];examples:string[];artwork:string};
const catalog=ref<WorkScene[]>([]);
async function loadScenes(){const current=epoch;try{const values=await api<TaskScene[]>('/task-scenes');if(current!==epoch)return;catalog.value=values.map(s=>({id:s.id,name:s.name,icon:s.icon,color:({office:'#4a8a78',code:'#497cab',design:'#9a70a4'})[s.mode],description:s.guidance,deliverables:s.templates.slice(0,3).map(t=>t.title),examples:s.templates.slice(0,2).map(t=>t.prompt),artwork:({data:'analysis',finance:'analysis',research:'research',slides:'presentation'} as Record<string,string>)[s.id]||(s.mode==='code'?'development':s.mode==='design'?'product':'writing')}));}catch(e){if(current===epoch)error.value=(e as Error).message;}}
import SceneArtwork from "./SceneArtwork.vue";
const zelos = useZelos(),
  router = useRouter();
const search = ref(""),
  selected = ref<WorkScene | null>(null),
  prompt = ref(""),
  busy = ref(false),
  error = ref("");
const scenes = computed(() =>
  catalog.value.filter((scene) =>
    (search.value.trim()||['documents','finance','data','slides','research','development','web-development','web-design','branding'].includes(scene.id)) && (scene.name + scene.description + scene.deliverables.join(" "))
      .toLowerCase()
      .includes(search.value.trim().toLowerCase()),
  ),
);
let epoch = 0;
watch(
  () => zelos.user?.id,
  () => {
    epoch++;
    busy.value = false;
    selected.value = null;
    prompt.value = "";
    error.value = "";void loadScenes();
  },
  {immediate:true},
);
onBeforeUnmount(() => epoch++);
function open(scene: WorkScene) {
  selected.value = scene;
  prompt.value = "";
  error.value = "";
}
async function start() {
  if (!selected.value || !prompt.value.trim() || busy.value) return;
  if (!zelos.authenticated) {
    selected.value = null;
    zelos.requireLogin();
    return;
  }
  if (!zelos.modelConfig.configured) {
    selected.value = null;
    zelos.openSettings("models");
    return;
  }
  const version = epoch;
  busy.value = true;
  error.value = "";
  try {
    const id = await zelos.createTask(
      prompt.value.trim(),
      undefined,
      [],
      { workspaceId: zelos.composerWorkspaceId || undefined, scene:{id:selected.value.id} },
    );
    if (version !== epoch) return;
    selected.value = null;
    await router.push("/task/" + id);
  } catch (cause) {
    if (version === epoch) error.value = (cause as Error).message;
  } finally {
    if (version === epoch) busy.value = false;
  }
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
  <p v-if="error&&!selected" class="form-error" role="alert">{{error}}</p>
  <div class="plugin-card-grid scene-grid">
    <button
      v-for="scene in scenes"
      :key="scene.id"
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
  </div>
  <EmptyState
    v-if="!scenes.length"
    icon="Search"
    title="没有找到相关场景"
    description="试试其他关键词"
  />
  <Modal
    :open="!!selected"
    :title="selected?.name || '工作场景'"
    @update:open="!busy && !$event && (selected = null)"
    class="plugin-detail-modal"
  >
    <template v-if="selected">
      <p class="plugin-detail-description">{{ selected.description }}</p>
      <div class="scene-detail-deliverables">
        <span>可产出</span
        ><span v-for="item in selected.deliverables" :key="item">{{
          item
        }}</span>
      </div>
      <div class="scene-examples">
        <button
          v-for="example in selected.examples"
          :key="example"
          :disabled="busy"
          @click="prompt = example"
        >
          {{ example }}<Icon name="ArrowUp" :size="14" />
        </button>
      </div>
      <label class="field-label"
        >你想完成什么？<Textarea
          v-model="prompt"
          rows="4"
          placeholder="描述你的目标、已有材料和交付要求"
          :disabled="busy"
      /></label>
      <p v-if="error" class="form-error" role="alert">{{ error }}</p>
      <div class="modal-actions">
        <Button variant="outline" :disabled="busy" @click="selected = null"
          >取消</Button
        ><Button :disabled="busy || !prompt.trim()" @click="start">{{
          busy ? "正在创建…" : "开始任务"
        }}</Button>
      </div>
    </template>
  </Modal>
</template>

<style scoped>
.expert-scene-card {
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
.scene-detail-deliverables {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  font-size: 11px;
  color: var(--wb-secondary);
}
.scene-detail-deliverables > span:not(:first-child) {
  padding: 3px 8px;
  background: var(--wb-panel);
  border-radius: 5px;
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
