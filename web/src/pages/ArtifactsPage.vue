<script setup lang="ts">
import { ref, computed } from "vue";
import { useZelos } from "@/stores/zelos";
import FileTable from "@/components/FileTable.vue";
const zelos = useZelos(),
  search = ref(""),
  type = ref("全部类型"),
  favorites = ref(false);
const files = computed(() =>
  zelos.files.filter(
    (f) =>
      f.kind === "artifact" &&
      f.name.toLowerCase().includes(search.value.toLowerCase()) &&
      (!favorites.value || f.starred) &&
      (type.value === "全部类型" ||
        (type.value === "网页"
          ? /\.html?$/i.test(f.name)
          : type.value === "表格"
            ? /\.(xlsx|csv|tsv)$/i.test(f.name)
            : type.value === "演示文稿"
              ? /\.pptx$/i.test(f.name)
              : type.value === "??"
                ? /\.(png|jpg|jpeg|gif|webp)$/i.test(f.name)
                : type.value === "??"
                  ? /\.(mp3|wav|m4a|ogg|webm)$/i.test(f.name)
                  : type.value === "??"
                    ? /\.mp4$/i.test(f.name)
                    : type.value === "图片"
                      ? /\.(png|jpg|jpeg|gif|webp)$/i.test(f.name)
                      : type.value === "音频"
                        ? /\.(mp3|wav|m4a|ogg|webm)$/i.test(f.name)
                        : type.value === "视频"
                          ? /\.mp4$/i.test(f.name)
                          : /\.(docx|pdf|md|txt|json)$/i.test(f.name))),
  ),
);
</script>
<template>
  <section class="artifacts-page">
    <header class="page-topbar">
      <RouterLink to="/library" class="flex items-center gap-2"
        ><Icon name="ArrowLeft" />返回资料库</RouterLink
      ><b>任务成果</b>
    </header>
    <div class="artifacts-toolbar">
      <AppSelect
        v-model="type"
        aria-label="成果类型"
        :options="[
          { value: '全部类型', label: '全部类型' },
          { value: '文档', label: '文档' },
          { value: '网页', label: '网页' },
          { value: '表格', label: '表格' },
          { value: '演示文稿', label: '演示文稿' },
          { value: '图片', label: '图片' },
          { value: '音频', label: '音频' },
          { value: '视频', label: '视频' },
        ]"
      /><SearchBox v-model="search" placeholder="搜索任务成果" />
      <div class="flex-1" />
      <RouterLink to="/tools"
        ><Button><Icon name="WandSparkles" />工具工作台</Button></RouterLink
      >
      <button
        class="tool-text"
        :class="{ brand: favorites }"
        @click="favorites = !favorites"
      >
        <Icon name="Star" />仅收藏</button
      ><Button variant="outline" @click="zelos.refresh()"
        ><Icon name="RefreshCw" />刷新</Button
      >
    </div>
    <FileTable :files="files" />
  </section>
</template>
