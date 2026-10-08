<script setup lang="ts">
import { ref, computed, watch, onBeforeUnmount } from "vue";
import { api } from "@/lib/api";
import { useRouter } from "vue-router";
import { useZelos } from "@/stores/zelos";
import { asset } from "@/lib/assets";
import Modal from "./Modal.vue";
const props = defineProps<{ standalone?: boolean }>();
const zelos = useZelos(),
  router = useRouter(),
  query = ref(""),
  tab = computed({
    get: () => zelos.searchType,
    set: (value: typeof zelos.searchType) => { zelos.searchType = value; },
  }),
  selectedIndex = ref(0);
const tabs = ["全部", "任务", "空间", "产物"] as const;
const typeLabel = (type: string) => type === "任务" ? "聊天记录" : type;
type SearchResult = {
  id: string;
  title: string;
  type: string;
  path: string;
  snippet: string;
};
const results = ref<SearchResult[]>([]),
  loading = ref(false),
  error = ref(""),
  hasMore = ref(false);
const indexing = ref(0);
const active = computed(() => props.standalone || zelos.searchOpen);
let generation = 0,
  timer: ReturnType<typeof setTimeout> | undefined,
  controller: AbortController | undefined;
async function load(more = false) {
  if (
    !zelos.authenticated ||
    !query.value.trim() ||
    !active.value ||
    loading.value
  )
    return;
  const version = generation;
  controller = new AbortController();
  loading.value = true;
  error.value = "";
  try {
    const params = new URLSearchParams({
      q: query.value.trim(),
      type: tab.value,
      offset: String(more ? results.value.length : 0),
    });
    const value = await api<{ items: SearchResult[]; hasMore: boolean; indexing: number }>(
      "/search?" + params,
      { signal: controller.signal },
    );
    if (version !== generation) return;
    results.value = more ? [...results.value, ...value.items] : value.items;
    hasMore.value = value.hasMore;
    indexing.value = value.indexing || 0;
  } catch (e) {
    if (version === generation) error.value = (e as Error).message;
  } finally {
    if (version === generation) loading.value = false;
  }
}
watch(
  [query, tab, active, () => zelos.user?.id],
  () => {
    generation++;
    controller?.abort();
    clearTimeout(timer);
    results.value = [];
    error.value = "";
    hasMore.value = false;
    loading.value = false;
    selectedIndex.value = 0;
    if (query.value.trim() && active.value && zelos.authenticated)
      timer = setTimeout(() => void load(), 250);
  },
  { immediate: true },
);
onBeforeUnmount(() => {
  generation++;
  clearTimeout(timer);
  controller?.abort();
});
function open(path: string) {
  zelos.searchOpen = false;
  if (/^\/api\/files\/[a-f0-9-]+\/download$/.test(path)) {
    const link = document.createElement('a'); link.href = path; link.download = '';
    document.body.append(link); link.click(); link.remove();
  } else router.push(path);
}
function handleSearchKeys(event: KeyboardEvent) {
  if (event.key === "Escape" && props.standalone) {
    router.push("/");
    return;
  }
  if (
    !query.value &&
    (event.key === "ArrowLeft" || event.key === "ArrowRight")
  ) {
    event.preventDefault();
    tab.value =
      tabs[
        (tabs.indexOf(tab.value) + (event.key === "ArrowRight" ? 1 : 3)) % 4
      ]!;
    return;
  }
  if (!results.value.length) return;
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    selectedIndex.value =
      (selectedIndex.value +
        (event.key === "ArrowDown" ? 1 : -1) +
        results.value.length) %
      results.value.length;
  } else if (event.key === "Enter") {
    event.preventDefault();
    const result = results.value[selectedIndex.value];
    if (result) open(result.path);
  }
}
</script>
<template>
  <component
    :is="standalone ? 'div' : Modal"
    v-model:open="zelos.searchOpen"
    title="搜索"
    :class="['global-search-modal', { 'search-standalone': standalone }]"
    ><div v-if="standalone" class="search-window-bar">
      <img :src="asset('zelos-logo')" alt="" /><span>Zelos</span>
      <div class="flex-1" />
      <Icon name="Minus" :size="12" /><Icon name="Square" :size="10" /><button
        aria-label="关闭搜索"
        @click="router.push('/')"
      >
        <Icon name="X" :size="15" />
      </button>
    </div>
    <SearchBox
      v-model="query"
      :placeholder="tab === '任务' ? '搜索聊天标题和消息内容' : '搜索对话、项目和文档正文'"
      @keydown="handleSearchKeys"
    />
    <div class="line-tabs">
      <button
        v-for="name in tabs"
        :key="name"
        :class="{ active: tab === name }"
        @click="tab = name"
      >
        {{ typeLabel(name) }}
      </button>
    </div>
    <div class="search-results">
      <p v-if="query && indexing && (tab === '全部' || tab === '产物')" class="muted search-feedback">{{ indexing }} 份文件正在建立正文索引，稍后可重新搜索。</p>
      <button
        v-for="(result, index) in results"
        :key="result.type + result.id"
        :class="{ keyboardSelected: index === selectedIndex }"
        @click="open(result.path)"
      >
        <Icon
          :name="result.type === '任务' ? 'MessageCirclePlus' : 'Folder'"
        /><span class="search-result-copy"
          ><b>{{ result.title }}</b
          ><small>{{ result.snippet }}</small></span
        ><small>{{ typeLabel(result.type) }}</small
        ><Icon name="ArrowRight" />
      </button>
      <p v-if="loading" class="muted search-feedback" role="status">
        正在搜索…
      </p>
      <p v-if="error" class="form-error search-feedback" role="alert">
        {{ error }} <Button variant="outline" @click="load()">重试</Button>
      </p>
      <Button
        v-if="hasMore"
        variant="outline"
        :disabled="loading"
        @click="load(true)"
        >加载更多结果</Button
      >
      <EmptyState
        v-if="!results.length && !loading && !error"
        icon="Search"
        :title="
          !zelos.authenticated
            ? (tab === '任务' ? '登录后搜索聊天记录' : '登录后搜索工作内容')
            : query
              ? '没有找到相关内容'
              : standalone
                ? '输入关键字进行检索'
                : tab === '任务' ? '搜索历史聊天记录' : '搜索你的工作内容'
        "
        :description="
          query
            ? '试试其他关键词'
            : standalone
              ? ''
              : tab === '任务' ? '输入关键词，查找聊天标题和消息内容' : '检索历史对话、项目说明和 PDF、Office、文本资料的正文'
        "
      />
    </div>
    <div v-if="standalone" class="search-keyboard">
      ↑↓ 上下切换　↵ 打开　←→ 切换类别　ESC 关闭窗口
    </div>
    <div v-else class="search-keyboard">
      <kbd>↑</kbd><kbd>↓</kbd> 选择 <kbd>Enter</kbd> 打开
      <span class="ml-auto"><kbd>Esc</kbd> 关闭</span>
    </div></component
  >
</template>
<style scoped>
.search-result-copy {
  min-width: 0;
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 5px;
  text-align: left;
}
.search-result-copy b {
  font-size: 13px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.search-result-copy small {
  color: var(--wb-tertiary);
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.search-feedback {
  padding: 16px;
  font-size: 12px;
}
</style>
