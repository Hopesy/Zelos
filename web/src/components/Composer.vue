<script setup lang="ts">
import { ref, computed, watch, nextTick } from "vue";
import { useRouter } from "vue-router";
import { useZelos, type PermissionMode, type Workspace } from "@/stores/zelos";
import { workspaceIssue, needsLocalFolder } from "@/lib/workspaces";
import ComposerFooter from "./composer/ComposerFooter.vue";
import ResourceCommands from "./composer/ResourceCommands.vue";
import TemplateDraftInput from './composer/TemplateDraftInput.vue';
import { appendTemplate, type TaskScene, type SceneSelection } from '@/lib/task-scenes';
import VoiceInput from "./VoiceInput.vue";
import ModelPicker from "./composer/ModelPicker.vue";
import AttachmentPicker from "./AttachmentPicker.vue";
import { fileFormat } from "@/lib/files";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
const props = withDefaults(
  defineProps<{
    compact?: boolean;
    design?: boolean;
    placeholder?: string;
    initial?: string;
    embedded?: boolean;
    project?: boolean;
    projectId?: string;
    disabled?: boolean;
    running?: boolean;
    stopping?: boolean;
    scheduled?: boolean;
    workspaceId?: string | null;
    workspace?: Workspace | null;
    taskId?: string;
    model?: string;
    permissionMode?: PermissionMode;
    homeTemplates?: boolean;
    scene?: TaskScene;
    sceneSelection?: SceneSelection;
    templatePreview?: string;
  }>(),
  {
    placeholder: "今天帮你做些什么？ @ 添加上下文，/调用技能与指令",
    initial: "",
  },
);
const emit = defineEmits<{
  stop: [];
  clearScene: [];
  clearPreview: [];
  busyChange: [value: boolean];
  submit: [
    value: string,
    fileIds: string[],
    done: (success: boolean) => void,
    options: { permissionMode: PermissionMode; model?: string },
  ];
}>();
const zelos = useZelos(),
  router = useRouter(),
  prompt = ref(props.initial),
  contextOpen = ref(false),
  permission = ref<PermissionMode>(props.permissionMode || "default"),
  attachmentIds = ref<string[]>([]),
  pickerOpen = ref(false),
  uploadProgress = ref(""),
  busy = ref(false),
  fileInput = ref<HTMLInputElement | null>(null);
const templateInput = ref<InstanceType<typeof TemplateDraftInput> | null>(null);
watch(busy, value => emit('busyChange',value));
const attachments = computed(() =>
  attachmentIds.value
    .map((id) => zelos.files.find((file) => file.id === id))
    .filter((file) => !!file),
);
watch(
  () => zelos.user?.id,
  (current, previous) => {
    if (previous && previous !== current) {
      prompt.value = "";
      attachmentIds.value = [];
      pickerOpen.value = false;
      permission.value = "default";
    }
  },
);
const models = computed(() => zelos.modelConfig.configured ? zelos.modelConfig.modelIds : []);
const selectedModel = ref("");
watch([() => props.taskId, () => props.model, () => models.value.join('\u0000')], () => {
  selectedModel.value = [props.model, selectedModel.value, zelos.settings.model, zelos.modelConfig.model]
    .find(id => id && models.value.includes(id)) || "";
}, { immediate: true });
watch(() => zelos.user?.id, () => { selectedModel.value = ""; });
const workspaceId = computed({
  get: () =>
    props.embedded ? props.workspaceId || "" : zelos.composerWorkspaceId,
  set: (id: string) => {
    if (!props.embedded) zelos.setComposerWorkspace(id);
  },
});
const selectedWorkspace = computed(() => zelos.workspaces.find(space => space.id === workspaceId.value) || props.workspace);
const workspaceError = computed(() => workspaceId.value && !selectedWorkspace.value ? '所选工作空间不可用，请重新选择。' : workspaceIssue(selectedWorkspace.value || undefined, zelos.executionStatus));
const missingLocalFolder = computed(() => needsLocalFolder(selectedWorkspace.value || undefined, zelos.executionStatus));
const localRetry = computed(() => selectedWorkspace.value?.execution_target === 'desktop' && ['error', 'disconnected', 'revoked'].includes(zelos.executionStatus?.phase || ''));
async function prepareLocalFolder() {
  try { await zelos.chooseLocalWorkspace(workspaceId.value); }
  catch (error) { zelos.fail(error); }
}
watch(
  () => props.permissionMode,
  (value) => {
    permission.value = value || "default";
  },
);
const canSend = computed(
  () => Boolean(prompt.value.trim()) && !busy.value && !props.disabled && !props.running && !props.stopping && !workspaceError.value,
);
async function send() {
  if (!canSend.value) return;
  emit('clearPreview');
  if (!zelos.authenticated) {
    zelos.requestLogin();
    return;
  }
  if (!zelos.modelConfig.configured && !props.scheduled) {
    zelos.openSettings("models");
    return;
  }
  busy.value = true;
  try {
    const ids = [...attachmentIds.value];
    if (props.embedded) {
      const success = await new Promise<boolean>((done) =>
        emit("submit", prompt.value, ids, done, {
          permissionMode: permission.value,
          model: selectedModel.value || undefined,
        }),
      );
      if (!success) return;
    } else {
      const id = await zelos.createTask(
        prompt.value,
        props.projectId || undefined,
        ids,
        {
          workspaceId: workspaceId.value || undefined,
          permissionMode: permission.value,
          model: selectedModel.value || undefined,
          ...(props.sceneSelection ? { scene: props.sceneSelection } : {}),
        },
      );
      await router.push("/task/" + id);
    }
    if (!props.scheduled) {
      prompt.value = "";
      attachmentIds.value = [];
    }
  } catch (error) {
    zelos.fail(error);
  } finally {
    busy.value = false;
  }
}
function handleKeys(event: KeyboardEvent) {
  if (
    event.key === "Enter" &&
    !event.shiftKey &&
    !props.scheduled &&
    !event.isComposing
  ) {
    event.preventDefault();
    send();
  }
}
function addContext(label: string) {
  contextOpen.value = false;
  if (label === "模式") router.push("/tools");
  else
    router.push(
      "/market/" +
        (label === "技能"
          ? "skills"
          : label === "专家"
            ? "experts"
            : "connectors"),
    );
}
async function selectFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const files = Array.from(input.files || []);
  if (!files.length || !zelos.requireLogin()) {
    input.value = "";
    return;
  }
  if (files.length + attachmentIds.value.length > 10) {
    zelos.notify("每次最多附加 10 个文件，请减少选择或移除已有附件");
    input.value = "";
    return;
  }
  busy.value = true;
  try {
    for (const [index, file] of files.entries()) {
      uploadProgress.value = `正在上传 ${index + 1}/${files.length}：${file.name}`;
      const uploaded = await zelos.upload(file, props.projectId || undefined);
      attachmentIds.value.push(uploaded.id);
    }
  } catch (error) {
    zelos.fail(error);
  } finally {
    busy.value = false;
    uploadProgress.value = "";
    input.value = "";
  }
}
defineExpose({
  attach(id: string) { if (!attachmentIds.value.includes(id) && attachmentIds.value.length < 10) attachmentIds.value.push(id); },
  setPrompt: (value: string) => (prompt.value = value),
  getPrompt: () => prompt.value,
  async applyTemplate(value: string) {
    if (busy.value || props.disabled) return;
    emit('clearPreview');
    if (prompt.value !== value && !prompt.value.endsWith('\n\n'+value)) prompt.value = appendTemplate(prompt.value,value);
    await nextTick(); templateInput.value?.focus();
  },
});
</script>
<template>
  <div
    :class="[
      'composer',
      {
        compact,
        embedded,
        'project-input': project,
        'scheduled-input': scheduled,
        'template-composer': homeTemplates,
      },
    ]"
  >
    <div class="composer-card">
      <div v-if="scene" class="composer-scene"><span><Icon :name="scene.icon" :size="14" />{{ scene.name }}<button type="button" :disabled="busy || disabled" :aria-label="'移除场景 '+scene.name" @click="emit('clearScene')"><Icon name="X" :size="12" /></button></span></div>
      <div v-if="attachments.length" class="composer-attachments">
        <div v-for="file in attachments" :key="file.id" class="attachment-chip">
          <span class="attachment-format">{{ fileFormat(file.name) }}</span
          ><span :title="file.name">{{ file.name }}</span>
          <button
            :aria-label="'移除附件 ' + file.name"
            :disabled="busy"
            @click="
              attachmentIds = attachmentIds.filter((id) => id !== file.id)
            "
          >
            <Icon name="X" :size="12" />
          </button>
        </div>
      </div>
      <p v-if="uploadProgress" class="composer-upload-status" role="status">
        {{ uploadProgress }}
      </p>
      <TemplateDraftInput v-if="homeTemplates" ref="templateInput" v-model="prompt" :preview="templatePreview" :placeholder="placeholder" :disabled="busy || disabled" @dismiss-preview="emit('clearPreview')" @keydown="handleKeys" />
      <Textarea v-else
        v-model="prompt"
        aria-label="任务内容"
        :placeholder="placeholder"
        class="composer-textarea"
        :disabled="busy || disabled"
        @keydown="handleKeys"
      />
      <div class="composer-tools">
        <Popover v-model:open="contextOpen"
          ><PopoverTrigger as-child
            ><button
              class="icon-button"
              aria-label="添加上下文"
              :disabled="busy || disabled"
            >
              <Icon name="Plus" :size="20" /></button></PopoverTrigger
          ><PopoverContent
            side="top"
            align="start"
            :side-offset="8"
            class="wb-popover context-menu"
          >
            <button
              v-if="!scheduled"
              @click="
                zelos.requireLogin() && fileInput?.click();
                contextOpen = false;
              "
            >
              <Icon name="Paperclip" />添加文件
            </button>
            <button
              v-if="!scheduled"
              @click="
                pickerOpen = zelos.requireLogin();
                contextOpen = false;
              "
            >
              <Icon name="BookOpen" />从资料库选择
            </button>
            <p v-if="!scheduled" class="menu-caption">
              PDF / Word / Excel / 文本 · 最多 10 个
            </p>
            <div class="menu-line" />
            <button
              v-for="item in [
                ['Bot', '模式'],
                ['User', '专家'],
                ['WandSparkles', '技能'],
                ['Blocks', '连接器'],
              ]"
              :key="item[1]"
              @click="addContext(item[1]!)"
            >
              <Icon :name="item[0]!" />{{ item[1]
              }}<Icon name="ChevronRight" class="ml-auto" :size="12" />
            </button> </PopoverContent
        ></Popover>
        <ResourceCommands v-if="!design" :task-id="taskId" :workspace-id="workspaceId" :query="prompt" :disabled="busy || disabled" @select="value => prompt = value" />
        <input
          ref="fileInput"
          type="file"
          multiple
          hidden
          @change="selectFile"
        />
        <template v-if="design"
          ><button class="tool-text" @click="router.push('/tools?kind=image')">
            <Icon name="Image" />AI 生图<Icon
              name="ChevronDown"
              :size="11"
            /></button
          ><Popover
            ><PopoverTrigger as-child
              ><button class="tool-text">
                <Icon name="Palette" />设计风格<Icon
                  name="ChevronDown"
                  :size="11"
                /></button></PopoverTrigger
            ><PopoverContent class="wb-popover context-menu" side="top"
              ><button
                v-for="style in [
                  '自动',
                  '极简风格',
                  '自然写实',
                  '3D 插画',
                  '水彩手绘',
                ]"
                @click="prompt += ' ' + style"
              >
                {{ style }}
              </button></PopoverContent
            ></Popover
          ></template
        >
        <div class="flex-1" />
        <slot name="before-model" />
        <ModelPicker v-model="selectedModel" :disabled="busy || running || stopping || disabled" :scheduled="scheduled" />
        <VoiceInput
          v-if="!scheduled"
          :disabled="busy || disabled"
          @text="prompt += (prompt ? '\n' : '') + $event"
        />
        <button
          v-if="!scheduled"
          type="button"
          :disabled="running ? stopping : !canSend"
          class="send-button"
          :aria-label="running ? (stopping ? '正在暂停' : '暂停执行') : '发送任务'"
          :aria-busy="stopping || busy"
          :title="running ? (stopping ? '正在暂停…' : '暂停执行') : (workspaceError || '发送任务')"
          @click="running ? emit('stop') : send()"
        >
          <svg v-if="running" width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
            <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" />
          </svg>
          <svg v-else width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M10.55 4.05a1.6 1.6 0 0 1 2.9 0l7.15 14.3a1.15 1.15 0 0 1-1.53 1.55L12 16.5 4.93 19.9a1.15 1.15 0 0 1-1.53-1.55z"
              fill="currentColor"
            />
          </svg>
        </button>
      </div>
    </div>
    <ComposerFooter
      v-if="!scheduled"
      :key="zelos.user?.id || 'guest'"
      v-model:workspace-id="workspaceId"
      v-model:permission-mode="permission"
      :disabled="busy || disabled || running"
      :locked="embedded"
      :workspace="selectedWorkspace"
    />
    <p v-if="workspaceError && !scheduled" class="composer-workspace-notice" role="status">{{ workspaceError }} <button v-if="missingLocalFolder && !running" class="underline" type="button" @click="prepareLocalFolder">选择本地文件夹</button><button v-else-if="localRetry && !running" class="underline" type="button" @click="zelos.connectDesktop(true)">重试</button></p>
  </div>
  <AttachmentPicker
    v-model:open="pickerOpen"
    :selected="attachmentIds"
    @select="attachmentIds = $event"
  />
</template>
<style scoped>
.template-composer .composer-card { height: auto; min-height: 142px; }
.template-composer .composer-tools,.template-composer .composer-scene { flex-shrink: 0; }
.composer-workspace-notice { margin: 6px 14px 0; font-size: 11px; line-height: 1.6; color: var(--wb-tertiary); }
.composer-scene { display: flex; padding: 12px 16px 0; }
.composer-scene > span { display: inline-flex; align-items: center; gap: 6px; padding: 4px 7px 4px 9px; border-radius: 7px; background: var(--wb-panel); border: 1px solid var(--wb-line); font-size: 12px; color: var(--wb-secondary); }
.composer-scene button { display: grid; place-items: center; padding: 3px; border-radius: 4px; }
.composer-scene button:hover { background: var(--z-hover-soft); }
</style>
