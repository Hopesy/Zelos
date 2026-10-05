<script setup lang="ts">
import { ref } from 'vue';
import PermissionPicker from '../../../src/components/composer/PermissionPicker.vue';
import type { PermissionMode } from '../../../src/stores/zelos';
const local = ref(false), open = ref(false), mode = ref<PermissionMode>('default'), updates = ref(0);
function update(value: PermissionMode) { mode.value = value; updates.value++; }
</script>
<template>
  <main style="padding:32px;display:grid;gap:16px;justify-items:start">
    <h1>完全访问权限 · 独立界面验收</h1>
    <label><input id="local" v-model="local" type="checkbox" />本地工作空间</label>
    <PermissionPicker v-model:open="open" :model-value="mode" :local="local" @update:model-value="update" />
    <output id="state">{{ JSON.stringify({local, mode, updates}) }}</output>
  </main>
</template>
