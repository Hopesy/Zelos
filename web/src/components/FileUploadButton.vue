<script setup lang="ts">
import { ref } from "vue";
import { useZelos } from "@/stores/zelos";
const props = defineProps<{ projectId?: string; disabled?: boolean }>();
const zelos = useZelos(),
  input = ref<HTMLInputElement | null>(null),
  busy = ref(false),
  progress = ref("");
async function upload(event: Event) {
  const input = event.target as HTMLInputElement;
  const files = Array.from(input.files || []);
  if (!files.length || !zelos.requireLogin()) {
    input.value = "";
    return;
  }
  busy.value = true;
  try {
    for (const [index, file] of files.entries()) {
      progress.value = `上传 ${index + 1}/${files.length}`;
      await zelos.upload(file, props.projectId);
    }
    zelos.notify(`${files.length} 个文件已上传`);
  } catch (e) {
    zelos.fail(e);
  } finally {
    busy.value = false;
    (event.target as HTMLInputElement).value = "";
  }
}
</script>
<template>
  <Button
    variant="outline"
    :disabled="busy || disabled"
    @click="zelos.requireLogin() && input?.click()"
    ><Icon name="Upload" :size="15" />{{ busy ? progress : "上传文件" }}</Button
  ><input ref="input" type="file" multiple hidden @change="upload" />
</template>
