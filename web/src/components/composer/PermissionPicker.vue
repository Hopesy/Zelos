<script setup lang="ts">
import { ref, watch, useId } from "vue";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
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
        type="button"
        class="composer-footer-control"
        aria-label="执行权限"
        :disabled="disabled"
      >
        <Icon name="ShieldCheck" :size="16" /><span>{{
          local ? "本机目录授权" : modelValue === "full" ? "完全访问权限" : "默认权限"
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
          local ? "文件工具只访问在本机授权的目录。每条 Shell 命令会在桌面单独确认，云端权限设置不会扩大本机授权。" : modelValue === "full"
            ? "当前允许完全访问云端工作空间，下载依赖、导入仓库及媒体生成不再逐次确认。"
            : "当前为默认权限，在云端工作空间内操作。下载依赖、导入仓库及媒体生成前会请求允许。"
        }}
      </p>
      <div class="composer-menu-divider" />
      <div v-if="!local" class="permission-switch-row">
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
  <Modal
    v-model:open="confirm"
    title="允许完全访问"
    description="Agent 将自动完成当前云端工作空间内的操作，包括下载依赖、导入仓库和提交媒体生成作业。媒体服务可能产生用量费用。"
  >
    <p class="permission-confirm-note">
      权限仅适用于云端工作空间，不授予你电脑上的文件访问权。你可以随时在发送下一条消息前切回默认权限。
    </p>
    <label class="permission-acknowledge"
      ><input
        v-model="acknowledged"
        type="checkbox"
      />我了解这些操作将不再逐次请求允许</label
    >
    <div class="modal-actions">
      <Button variant="outline" @click="confirm = false">取消</Button
      ><Button :disabled="!acknowledged" @click="allow">允许完全访问</Button>
    </div>
  </Modal>
</template>
