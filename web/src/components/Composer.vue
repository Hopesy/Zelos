<script setup lang="ts">
import { ref, computed, watch } from "vue";
import { useRouter } from "vue-router";
import { useZelos, type PermissionMode, type Workspace } from "@/stores/zelos";
import { workspaceIssue } from "@/lib/workspaces";
import ComposerFooter from "./composer/ComposerFooter.vue";
import ResourceCommands from "./composer/ResourceCommands.vue";
import VoiceInput from "./VoiceInput.vue";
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
    scheduled?: boolean;
    workspaceId?: string | null;
    workspace?: Workspace | null;
    taskId?: string;
    permissionMode?: PermissionMode;
  }>(),
  {
    placeholder: "今天帮你做些什么？ @ 添加上下文，/调用技能与指令",
    initial: "",
  },
);
const emit = defineEmits<{
  submit: [
    value: string,
    fileIds: string[],
    done: (success: boolean) => void,
    options: { permissionMode: PermissionMode },
  ];
}>();
const zelos = useZelos(),
  router = useRouter(),
  prompt = ref(props.initial),
  contextOpen = ref(false),
  modelOpen = ref(false),
  permission = ref<PermissionMode>(props.permissionMode || "default"),
  attachmentIds = ref<string[]>([]),
  pickerOpen = ref(false),
  uploadProgress = ref(""),
  busy = ref(false),
  fileInput = ref<HTMLInputElement | null>(null);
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
const models = computed(() =>
  zelos.modelConfig.configured
    ? [[zelos.modelConfig.model, "已配置的模型服务", ""]]
    : [],
);
const workspaceId = computed({
  get: () =>
    props.embedded ? props.workspaceId || "" : zelos.composerWorkspaceId,
  set: (id: string) => {
    if (!props.embedded) zelos.setComposerWorkspace(id);
  },
});
const selectedWorkspace = computed(() => zelos.workspaces.find(space => space.id === workspaceId.value) || props.workspace);
const workspaceError = computed(() => workspaceId.value && !selectedWorkspace.value ? '所选工作空间不可用，请重新选择。' : workspaceIssue(selectedWorkspace.value || undefined));
watch(
  () => props.permissionMode,
  (value) => {
    permission.value = value || "default";
  },
);
const canSend = computed(
  () => Boolean(prompt.value.trim()) && !busy.value && !props.disabled && !workspaceError.value,
);
async function send() {
  if (!canSend.value) return;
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
      },
    ]"
  >
    <div class="composer-card">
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
      <Textarea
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
        <Popover v-model:open="modelOpen"
          ><PopoverTrigger as-child
            ><button class="model-trigger" aria-label="选择模型">
              <Icon v-if="scheduled" name="Sparkles" /><BrandMark
                v-else
                :size="17"
              />{{ zelos.settings.model
              }}<Icon name="ChevronDown" :size="10" /></button></PopoverTrigger
          ><PopoverContent
            side="top"
            align="end"
            :side-offset="6"
            class="wb-popover model-menu"
          >
            <div class="model-max">
              <span
                ><b>模型服务</b
                ><small>{{
                  zelos.modelConfig.configured
                    ? "任务使用以下模型执行"
                    : "请先配置模型和 API Key"
                }}</small></span
              >
            </div>
            <button
              v-for="model in models"
              :key="model[0]"
              class="model-item"
              @click="
                zelos.settings.model = model[0]!;
                modelOpen = false;
              "
            >
              <span class="model-logo">{{
                model[0]?.startsWith("Hy")
                  ? "H"
                  : model[0]?.startsWith("Deep")
                    ? "D"
                    : "Z"
              }}</span
              ><span
                ><b>{{ model[0] }}</b
                ><small>{{ model[1] }}</small></span
              ><span class="model-rate">{{ model[2] }}</span
              ><Icon
                v-if="zelos.settings.model === model[0]"
                name="Check"
                class="brand"
              />
            </button>
            <div class="menu-line" />
            <button
              class="model-config"
              @click="
                modelOpen = false;
                zelos.openSettings('models');
              "
            >
              <Icon name="SlidersHorizontal" />配置模型<Icon
                name="ChevronRight"
                :size="12"
                class="ml-auto"
              />
            </button> </PopoverContent
        ></Popover>
        <VoiceInput
          v-if="!scheduled"
          :disabled="busy || disabled"
          @text="prompt += (prompt ? '\n' : '') + $event"
        />
        <button
          v-if="!scheduled"
          :disabled="!canSend"
          class="send-button"
          aria-label="发送任务"
          :title="workspaceError || '发送任务'"
          @click="send"
        >
          <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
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
      :disabled="busy || disabled"
      :locked="embedded"
      :workspace="selectedWorkspace"
    />
    <p v-if="workspaceError && !scheduled" class="composer-workspace-notice" role="status">{{ workspaceError }}</p>
  </div>
  <AttachmentPicker
    v-model:open="pickerOpen"
    :selected="attachmentIds"
    @select="attachmentIds = $event"
  />
</template>
<style scoped>
.composer-workspace-notice { margin: 6px 14px 0; font-size: 11px; line-height: 1.6; color: var(--wb-tertiary); }
</style>
