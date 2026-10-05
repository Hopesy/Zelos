<script setup lang="ts">
import { ref, computed, watch } from "vue";
import { useRoute } from "vue-router";
import { useZelos, type StoredFile } from "@/stores/zelos";
import { asset } from "@/lib/assets";
import FileTable from "@/components/FileTable.vue";
import FileUploadButton from "@/components/FileUploadButton.vue";
import DocumentDialog from "@/components/DocumentDialog.vue";
const zelos = useZelos(),
  query = ref(""),
  tab = ref("全部资料"),
  type = ref("全部类型"),
  documentOpen = ref(false),
  selected = ref<StoredFile | null>(null),
  guide = ref(true),
  collapsed = ref(false);
const files = computed(() =>
  zelos.files.filter(
    (f) =>
      f.kind !== "artifact" &&
      f.name.toLowerCase().includes(query.value.toLowerCase()) &&
      (type.value === "全部类型" ||
        (type.value === "文档"
          ? f.kind === "document"
          : f.kind === "upload")) &&
      (tab.value !== "我的收藏" || f.starred),
  ),
);
const usage = computed(() =>
  (zelos.files.reduce((sum, f) => sum + f.size, 0) / 1024 / 1024).toFixed(2),
);
const route = useRoute();
let openedFile = "";
watch(
  [() => route.query.file, () => zelos.files],
  () => {
    const id = String(route.query.file || "");
    if (!id) {
      openedFile = "";
      return;
    }
    const file = zelos.files.find((f) => f.id === id);
    if (file && openedFile !== id) {
      openedFile = id;
      selected.value = file;
      documentOpen.value = true;
    }
  },
  { immediate: true },
);
function create() {
  if (zelos.requireLogin()) {
    selected.value = null;
    documentOpen.value = true;
  }
}
</script>
<template>
  <section class="library-page">
    <aside v-if="!collapsed" class="library-sidebar">
      <div class="section-heading">
        <h1>资料库</h1>
        <button
          class="icon-button"
          aria-label="资料库帮助"
          @click="guide = !guide"
        >
          <Icon name="Megaphone" />
        </button>
      </div>
      <button :class="{ active: tab === '全部资料' }" @click="tab = '全部资料'">
        <Icon name="Clock" />全部资料</button
      ><button
        :class="{ active: tab === '我的收藏' }"
        @click="tab = '我的收藏'"
      >
        <Icon name="Star" />我的收藏</button
      ><RouterLink to="/artifacts"><Icon name="Folder" />任务成果</RouterLink>
      <div class="library-group-label">
        我的文档<Icon name="ChevronDown" :size="11" /><button
          aria-label="新建资料"
          @click="create"
        >
          <Icon name="Plus" :size="14" />
        </button>
      </div>
      <button
        v-for="file in zelos.files
          .filter((f) => f.kind === 'document')
          .slice(0, 15)"
        :key="file.id"
        class="library-doc"
        @click="
          selected = file;
          documentOpen = true;
        "
      >
        <span class="doc-logo">M</span><span>{{ file.name }}</span>
      </button>
      <div class="library-capacity">
        已使用 {{ usage }} MB<span> · {{ zelos.files.length }} 个文件</span>
      </div>
    </aside>
    <div class="library-main scroll-page">
      <button
        class="icon-button library-collapse"
        aria-label="切换资料库目录"
        @click="collapsed = !collapsed"
      >
        <Icon name="PanelLeft" />
      </button>
      <h1>{{ tab }}</h1>
      <div class="library-toolbar">
        <div class="pill-nav">
          <button
            v-for="item in ['全部资料', '我的收藏']"
            :key="item"
            :class="{ active: tab === item }"
            @click="tab = item"
          >
            {{ item }}
          </button>
        </div>
        <div class="flex-1" />
        <SearchBox v-model="query" placeholder="筛选文件名称" /><Button variant="outline" @click="zelos.openSearch('产物')"><Icon name="Search" :size="14" />正文检索</Button><AppSelect
          v-model="type"
          aria-label="资料类型"
          :options="[
            { value: '全部类型', label: '全部类型' },
            { value: '文档', label: '文档' },
            { value: '上传文件', label: '上传文件' },
          ]"
        /><FileUploadButton /><Button @click="create"
          ><Icon name="Plus" />新建文档</Button
        >
      </div>
      <FileTable :files="files" /><template v-if="guide"
        ><div class="library-section-label">
          <Icon name="BookOpen" />了解资料库<button @click="guide = false">
            我知道了
          </button>
        </div>
        <div class="library-guide-grid">
          <button @click="create">
            <span
              ><b>把灵感记录为文档</b>
              <p>支持 Markdown 编辑和预览，内容自动归属你的账号。</p></span
            ><img :src="asset('header-cat-')" alt="" /></button
          ><button
            @click="
              zelos.notify(
                '在输入框点击 +，从资料库选择，最多附加 10 个 PDF、Word、Excel、PowerPoint 或文本文件',
              )
            "
          >
            <span
              ><b>让资料参与任务</b>
              <p>在任务输入框引用资料，也可以把文件上传到项目。</p></span
            ><Icon name="Files" :size="64" :stroke="1" />
          </button></div
      ></template>
    </div>
  </section>
  <DocumentDialog v-model:open="documentOpen" :file="selected" />
</template>
