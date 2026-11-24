<script setup lang="ts">
import { ref, watch, useId } from "vue";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import {
  DialogRoot,
  DialogPortal,
  DialogOverlay,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogClose,
} from "reka-ui";
import type { PermissionMode } from "@/stores/zelos";
const props = defineProps<{
  modelValue: PermissionMode;
  open: boolean;
  disabled?: boolean;
  local?: boolean;
}>();
const emit = defineEmits<{
  "update:modelValue": [value: PermissionMode];
  "update:open": [value: boolean];
}>();
const confirm = ref(false),
  acknowledged = ref(false);
const switchId = useId();
const trigger = ref<HTMLButtonElement | null>(null);
const cancel = ref<HTMLButtonElement | null>(null);
const permissions = [
  {
    icon: "Folder",
    title: "文件操作",
    description: "读取、创建、修改、上传或删除此计算机上任意位置的文件",
  },
  {
    icon: "Terminal",
    title: "终端命令",
    description: "运行命令、安装软件和更改系统设置",
  },
  {
    icon: "Globe",
    title: "访问互联网",
    description: "访问网站、发送数据并使用已启用的连接器",
  },
];
watch(confirm, () => {
  acknowledged.value = false;
});
function toggle(value: boolean) {
  if (!value) emit("update:modelValue", "default");
  else {
    emit("update:open", false);
    confirm.value = true;
  }
}
function allow() {
  if (!acknowledged.value) return;
  emit("update:modelValue", "full");
  confirm.value = false;
}
</script>
<template>
  <Popover :open="open" @update:open="emit('update:open', $event)">
    <PopoverTrigger as-child
      ><button
        ref="trigger"
        type="button"
        class="composer-footer-control"
        :class="{ 'is-full-access': modelValue === 'full' }"
        aria-label="执行权限"
        :disabled="disabled"
      >
        <Icon name="ShieldCheck" :size="16" /><span>{{
          modelValue === "full" ? "完全访问" : "逐次确认"
        }}</span
        ><Icon name="ChevronDown" :size="11" class="composer-chevron" /></button
    ></PopoverTrigger>
    <PopoverContent
      side="top"
      align="start"
      :side-offset="6"
      :collision-padding="12"
      class="composer-popover permission-popover"
    >
      <p class="composer-menu-description">
        {{
          modelValue === "full"
            ? "执行命令、调用 MCP 等操作不再逐次确认。"
            : "执行命令、调用 MCP、下载依赖等操作前，会在消息流中请求允许。"
        }}
      </p>
      <div class="composer-menu-divider" />
      <div class="permission-switch-row">
        <label :for="switchId">允许完全访问</label
        ><Switch
          :id="switchId"
          aria-label="允许完全访问"
          size="sm"
          :model-value="modelValue === 'full'"
          @update:model-value="toggle"
        />
      </div>
    </PopoverContent>
  </Popover>
  <DialogRoot v-model:open="confirm">
    <DialogPortal>
      <DialogOverlay class="full-access-overlay" />
      <DialogContent
        class="full-access-dialog"
        @open-auto-focus.prevent="cancel?.focus()"
        @close-auto-focus.prevent="trigger?.focus()"
      >
        <div class="full-access-heading">
          <span class="full-access-warning" aria-hidden="true">
            <Icon name="CircleAlert" :size="16" />
          </span>
          <DialogTitle class="full-access-title"
            >确认允许完全访问？</DialogTitle
          >
        </div>
        <DialogClose class="full-access-close" aria-label="关闭">
          <Icon name="X" :size="16" />
        </DialogClose>
        <div class="full-access-body">
          <DialogDescription class="full-access-description">
            开启后，本对话会直接执行命令和调用已启用的工具。包括以下内容：
          </DialogDescription>
          <ul class="full-access-permissions">
            <li v-for="permission in permissions" :key="permission.title">
              <Icon :name="permission.icon" :size="16" aria-hidden="true" />
              <div>
                <p class="full-access-permission-title">
                  {{ permission.title }}
                </p>
                <p class="full-access-permission-description">
                  {{ permission.description }}
                </p>
              </div>
            </li>
          </ul>
          <label class="full-access-acknowledge">
            <input v-model="acknowledged" type="checkbox" />
            <span>我已了解风险，并对自己的数据安全负责</span>
          </label>
          <div class="full-access-actions">
            <DialogClose as-child>
              <button ref="cancel" type="button" class="full-access-cancel">
                取消
              </button>
            </DialogClose>
            <button
              type="button"
              class="full-access-allow"
              :disabled="!acknowledged"
              @click="allow"
            >
              允许完全访问
            </button>
          </div>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<style scoped>
.full-access-overlay {
  position: fixed;
  inset: 0;
  z-index: 50;
  background: rgba(15, 17, 21, 0.45);
  backdrop-filter: blur(4px);
}
.full-access-dialog {
  position: fixed;
  top: 50%;
  left: 50%;
  z-index: 50;
  width: 480px;
  max-width: calc(100vw - 32px);
  max-height: calc(100dvh - 32px);
  overflow-y: auto;
  transform: translate(-50%, -50%);
  padding: 24px 26px;
  border: 1px solid var(--z-border-strong);
  border-radius: 18px;
  background: var(--wb-surface);
  color: var(--wb-text);
  box-shadow: var(--wb-shadow), var(--z-surface-highlight);
  outline: none;
  font-size: 13.5px;
}
.full-access-heading {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 24px;
  padding-right: 24px;
}
.full-access-warning {
  position: relative;
  display: flex;
  flex: 0 0 16px;
  color: var(--z-caution);
}
.full-access-warning::before {
  position: absolute;
  z-index: -1;
  inset: -20px;
  background: radial-gradient(ellipse, var(--z-caution-soft), transparent 70%);
  content: "";
}
.full-access-title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  line-height: 24px;
}
.full-access-close {
  position: absolute;
  top: 22px;
  right: 22px;
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--wb-tertiary);
  cursor: pointer;
}
.full-access-close:hover {
  background: var(--wb-hover);
  color: var(--wb-text);
}
.full-access-body {
  margin-left: 24px;
}
.full-access-description {
  margin: 14px 0 16px;
  color: var(--wb-secondary);
  font-size: 13.5px;
  line-height: 22px;
}
.full-access-permissions {
  display: grid;
  gap: 14px;
  margin: 0;
  padding: 15px 16px;
  list-style: none;
  border: 1px solid var(--wb-line);
  border-radius: 12px;
  background: var(--wb-panel);
}
.full-access-permissions li {
  display: flex;
  align-items: flex-start;
  gap: 9px;
}
.full-access-permissions li > .wb-icon {
  flex-shrink: 0;
  margin-top: 2px;
  color: var(--wb-secondary);
}
.full-access-permission-title {
  margin: 0 0 3px;
  font-size: 13.5px;
  font-weight: 500;
  line-height: 20px;
}
.full-access-permission-description {
  margin: 0;
  color: var(--wb-secondary);
  font-size: 12px;
  line-height: 18px;
}
.full-access-acknowledge {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin-top: 18px;
  font-size: 13px;
  line-height: 20px;
  cursor: pointer;
}
.full-access-acknowledge input {
  flex: 0 0 15px;
  width: 15px;
  height: 15px;
  margin: 2.5px 0 0;
  accent-color: var(--wb-primary);
  cursor: pointer;
}
.full-access-actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  margin-top: 22px;
}
.full-access-actions button {
  height: 32px;
  padding: 0 14px;
  border: 1px solid transparent;
  border-radius: 8px;
  font-size: 13px;
  font-weight: 500;
  line-height: 20px;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 140ms ease, border-color 140ms ease, opacity 140ms ease;
}
.full-access-cancel {
  min-width: 68px;
  border-color: var(--z-border-strong) !important;
  background: var(--wb-surface);
  color: var(--wb-text);
}
.full-access-cancel:hover {
  background: var(--wb-hover);
}
.full-access-allow {
  min-width: 112px;
  background: var(--wb-primary);
  color: var(--wb-on-primary);
}
.full-access-allow:hover:not(:disabled) {
  opacity: 0.9;
}
.full-access-allow:disabled {
  background: var(--wb-primary);
  color: var(--wb-on-primary);
  opacity: 0.36;
  cursor: not-allowed;
}
.full-access-dialog button:focus-visible,
.full-access-acknowledge input:focus-visible {
  outline: 2px solid var(--z-focus-line);
  outline-offset: 2px;
}
@media (max-width: 480px) {
  .full-access-dialog {
    padding: 24px;
  }
  .full-access-body {
    margin-left: 0;
  }
}
</style>
