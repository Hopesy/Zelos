<script setup lang="ts">
import { ref, watch } from "vue";
import { useRoute } from "vue-router";
import { api } from "@/lib/api";
import { fileSize } from "@/lib/files";
import ArtifactPreview from "@/components/artifacts/ArtifactPreview.vue";
const route = useRoute(),
  file = ref<{
    name: string;
    size: number;
    version: number;
    expires: string;
  } | null>(null),
  error = ref("");
let generation = 0;
watch(
  () => route.params.token,
  async (token) => {
    const current = ++generation;
    file.value = null;
    error.value = "";
    try {
      const result = await api(`/shared/${encodeURIComponent(String(token))}`);
      if (current === generation) file.value = result;
    } catch (e) {
      if (current === generation) error.value = (e as Error).message;
    }
  },
  { immediate: true },
);
</script>
<template>
  <main class="artifact-public">
    <header>
      <RouterLink to="/" class="artifact-public-brand"
        ><BrandMark :size="26" /><b>Zelos</b></RouterLink
      ><span>分享的成果</span
      ><a
        v-if="file"
        class="download-link"
        :href="`/api/shared/${encodeURIComponent(String(route.params.token))}/download`"
        ><Icon name="Download" :size="16" />下载原文件</a
      >
    </header>
    <div v-if="file" class="artifact-public-title">
      <h1>{{ file.name }}</h1>
      <p>
        {{ fileSize(file.size) }} · 版本 {{ file.version }} · 只读副本 ·
        {{ new Date(file.expires).toLocaleDateString() }} 到期
      </p>
    </div>
    <section v-if="file" class="artifact-public-view">
      <ArtifactPreview
        :file="file"
        :shared-token="String(route.params.token)"
      />
    </section>
    <div v-else class="artifact-empty" :role="error ? 'alert' : 'status'">
      <Icon :name="error ? 'Link' : 'LoaderCircle'" :size="36" /><b>{{
        error ? "此分享暂不可用" : "正在加载分享…"
      }}</b>
      <p>{{ error }}</p>
    </div>
  </main>
</template>
