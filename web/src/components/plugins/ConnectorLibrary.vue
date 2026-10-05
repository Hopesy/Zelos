<script setup lang="ts">
import { computed, ref } from "vue";
import McpSettings from "@/components/McpSettings.vue";
import {
  catalogDate,
  connectorCatalog,
  matchesCatalog,
  type ConnectorCatalogItem,
} from "@/catalog/plugins";
const view = ref("discover"),
  query = ref(""),
  category = ref("全部");
const selected = ref<ConnectorCatalogItem | null>(null),
  manager = ref<InstanceType<typeof McpSettings> | null>(null);
const categories = ["全部", "开发", "办公", "协作"];
const items = computed(() =>
  connectorCatalog.filter(
    (item) =>
      (category.value === "全部" || item.category === category.value) &&
      matchesCatalog(query.value, item.name, item.description),
  ),
);
function configure(item?: ConnectorCatalogItem) {
  selected.value = null;
  if (
    manager.value?.addPreset(
      item ? { name: item.name, url: item.endpoint || "" } : undefined,
    )
  ) {
    selected.value = null;
    view.value = "mine";
    query.value = "";
  }
}
</script>
<template>
  <div class="plugin-section-heading">
    <div>
      <h2>把常用工具连接起来</h2>
      <p>通过 MCP，让 Zelos 在任务中使用你的工具和资料。</p>
    </div>
    <Button @click="configure()"
      ><Icon name="Plus" :size="15" />添加连接器</Button
    >
  </div>
  <div class="plugin-filterbar">
    <div class="plugin-views" aria-label="连接器视图">
      <button
        :class="{ active: view === 'discover' }"
        @click="
          view = 'discover';
          query = '';
        "
      >
        发现连接器</button
      ><button
        :class="{ active: view === 'mine' }"
        @click="
          view = 'mine';
          query = '';
        "
      >
        我的连接器
      </button>
    </div>
    <SearchBox v-model="query" placeholder="搜索连接器" />
  </div>
  <template v-if="view === 'discover'">
    <div class="plugin-category-tabs">
      <button
        v-for="name in categories"
        :key="name"
        :class="{ active: category === name }"
        @click="category = name"
      >
        {{ name }}
      </button>
    </div>
    <div class="plugin-card-grid">
      <button
        v-for="item in items"
        :key="item.id"
        class="plugin-card"
        @click="selected = item"
      >
        <div class="plugin-card-top">
          <span class="plugin-icon" :style="{ color: item.color }"
            ><Icon :name="item.icon" :size="24" /></span
          ><span class="plugin-card-status">{{ item.category }}</span>
        </div>
        <h3>{{ item.name }}</h3>
        <p>{{ item.description }}</p>
        <footer>
          <small>ChatGPT 目录</small><Icon name="ChevronRight" :size="15" />
        </footer>
      </button>
    </div>
    <EmptyState
      v-if="!items.length"
      icon="Search"
      title="没有找到相关连接器"
      description="换个关键词，或添加自定义 MCP 服务"
    />
    <p class="plugin-source">
      目录来源：<a
        href="https://chatgpt.com/plugins"
        target="_blank"
        rel="noopener noreferrer"
        >ChatGPT</a
      >
      · {{ catalogDate }}。连接器需在 Zelos 单独配置。
    </p>
  </template>
  <McpSettings
    v-show="view === 'mine'"
    ref="manager"
    embedded
    :filter="query"
  />
  <Modal
    :open="!!selected"
    :title="selected?.name || '连接器'"
    class="plugin-detail-modal"
    @update:open="!$event && (selected = null)"
  >
    <template v-if="selected"
      ><div class="plugin-detail-meta">
        <span class="plugin-icon" :style="{ color: selected.color }"
          ><Icon :name="selected.icon" :size="26" /></span
        ><span>{{ selected.category }} · ChatGPT 目录</span>
      </div>
      <p class="plugin-detail-description">{{ selected.description }}</p>
      <p class="plugin-detail-description">{{ selected.setup }}</p>
      <div class="modal-actions">
        <a
          :href="selected.docs"
          class="text-link"
          target="_blank"
          rel="noopener noreferrer"
          >查看来源<Icon name="ExternalLink" :size="13" /></a
        ><Button @click="configure(selected)">配置 MCP 连接</Button>
      </div></template
    >
  </Modal>
</template>
