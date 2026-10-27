<script setup lang="ts">
import { ref } from "vue";
import WorkspacePicker from "./WorkspacePicker.vue";
import PermissionPicker from "./PermissionPicker.vue";
import type { PermissionMode, Workspace } from "@/stores/zelos";
import { useZelos } from "@/stores/zelos";
const zelos = useZelos();
defineProps<{
  workspaceId: string;
  permissionMode: PermissionMode;
  disabled?: boolean;
  locked?: boolean;
  workspace?: Workspace | null;
  cloudOnly?: boolean;
  assistant?: boolean;
}>();
defineEmits<{
  "update:workspaceId": [value: string];
  "update:permissionMode": [value: PermissionMode];
}>();
const active = ref<"workspace" | "permission" | null>(null);
</script>
<template>
  <div class="composer-footer" aria-label="任务执行选项">
    <WorkspacePicker
      v-if="!assistant"
      :model-value="workspaceId"
      :open="active === 'workspace'"
      :disabled="disabled"
      :locked="locked"
      :workspace="workspace"
      :cloud-only="cloudOnly"
      @update:model-value="$emit('update:workspaceId', $event)"
      @update:open="
        active = $event ? 'workspace' : active === 'workspace' ? null : active
      "
    />
    <PermissionPicker
      :local="(workspace || zelos.workspaces.find(space => space.id === workspaceId))?.execution_target === 'desktop'"
      :model-value="permissionMode"
      :open="active === 'permission'"
      :disabled="disabled"
      @update:model-value="$emit('update:permissionMode', $event)"
      @update:open="
        active = $event ? 'permission' : active === 'permission' ? null : active
      "
    />
  </div>
</template>
