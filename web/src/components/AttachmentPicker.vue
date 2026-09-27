<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useZelos } from "@/stores/zelos";
import { fileFormat, fileReadable, fileSize } from "@/lib/files";
const props = defineProps<{ open: boolean; selected: string[] }>();
const emit = defineEmits<{
  "update:open": [open: boolean];
  select: [ids: string[]];
}>();
const zelos = useZelos(),
  query = ref(""),
  ids = ref<string[]>([]);
watch(
  () => props.open,
  (open) => {
    if (open) {
      ids.value = [...props.selected];
      query.value = "";
    }
  },
);
const visible = computed(() =>
  zelos.files.filter((file) =>
    file.name.toLowerCase().includes(query.value.toLowerCase()),
  ),
);
function toggle(id: string) {
  if (ids.value.includes(id))
    ids.value = ids.value.filter((value) => value !== id);
  else if (ids.value.length < 10) ids.value.push(id);
}
</script>
<template>
  <Modal
    :open="open"
    title="选择任务资料"
    description="每次最多附加 10 个文件。支持 PDF、DOCX、XLSX、PPTX 和文本资料。"
    class="attachment-picker"
    @update:open="emit('update:open', $event)"
  >
    <Input
      v-model="query"
      aria-label="搜索已有文件"
      placeholder="按文件名称搜索"
    />
    <div class="attachment-picker-list">
      <label
        v-for="file in visible"
        :key="file.id"
        :class="['attachment-option', { selected: ids.includes(file.id) }]"
      >
        <input
          type="checkbox"
          :checked="ids.includes(file.id)"
          :disabled="!ids.includes(file.id) && ids.length >= 10"
          :aria-label="'选择 ' + file.name"
          @change="toggle(file.id)"
        />
        <span class="attachment-format">{{ fileFormat(file.name) }}</span>
        <span class="attachment-option-name"
          ><b>{{ file.name }}</b
          ><small
            >{{ fileSize(file.size) }} ·
            {{
              fileReadable(file.name)
                ? "可用于任务"
                : "暂不支持内容提取，仅可下载"
            }}</small
          ></span
        >
      </label>
      <p v-if="!visible.length" class="muted">
        {{ query ? "没有匹配的文件" : "还没有文件，请先上传资料" }}
      </p>
    </div>
    <div class="attachment-picker-footer">
      <span class="muted">已选择 {{ ids.length }} / 10</span
      ><Button variant="outline" @click="emit('update:open', false)"
        >取消</Button
      ><Button
        @click="
          emit('select', ids);
          emit('update:open', false);
        "
        >添加所选资料</Button
      >
    </div>
  </Modal>
</template>
