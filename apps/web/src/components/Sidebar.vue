<script setup lang="ts">
import { computed, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useZelos } from "@/stores/zelos";
import { asset } from "@/lib/assets";
import { brand, cloudWorkspace } from "@/config/brand";
import { taskExecutionTarget } from '@/lib/workspaces';
import AccountMenu from "./AccountMenu.vue";
import NotificationMenu from "./NotificationMenu.vue";
import SidebarTasks from "./SidebarTasks.vue";
import ConversationImport from './ConversationImport.vue';
const conversationImport = ref<InstanceType<typeof ConversationImport>>();
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
const props = withDefaults(defineProps<{ collapsed?: boolean }>(), {
  collapsed: false,
});
const zelos = useZelos(),
  route = useRoute(),
  router = useRouter(),
  moreOpen = ref(false);
const nav = [
  ["/cloud", cloudWorkspace.icon, cloudWorkspace.name],
  ["/market/experts", "Blocks", "扩展中心"],
  ["/schedules", "CalendarClock", "定时任务"],
] as const;
const more = [
  ["/workspaces", "Folder", "工作空间"],
  ["/inspiration", "Lightbulb", "灵感"],
] as const;
const cloudTask = computed(() => {
  const task = zelos.tasks.find(task => task.id === route.params.id);
  return route.path.startsWith('/task/') && !!task && taskExecutionTarget(task, zelos.workspaces) === 'cloud';
});
function isActive(path: string) {
  return route.path === path || route.path.startsWith(path + '/');
}
function isNavSelected(path: string) {
  if (path === '/cloud') return route.path === '/cloud' || cloudTask.value;
  if (path === '/') return route.path === '/';
  return route.path.startsWith(path.split('/').slice(0, 2).join('/'));
}
function go(path: string) {
  router.push(path);
  moreOpen.value = false;
}
function newTask() {
  if (zelos.requestNewTask()) go('/');
}
</script>
<template>
  <aside
    id="workspace-sidebar"
    :class="props.collapsed ? 'sidebar-rail' : 'sidebar'"
    aria-label="主导航"
  >
    <template v-if="props.collapsed">
      <div class="sidebar-rail-top">
        <slot name="navigation-toggle" />
      </div>
      <nav class="sidebar-rail-nav">
        <button
          type="button"
          class="rail-item"
          :class="{ selected: route.path === '/' }"
          aria-label="新建任务"
          data-tooltip="新建任务"
          @click="newTask"
        >
          <Icon name="MessageCirclePlus" :size="18" />
        </button>
        <button
          type="button"
          class="rail-item"
          :class="{ selected: zelos.searchOpen }"
          aria-label="搜索历史聊天记录"
          data-tooltip="搜索历史聊天记录"
          @click="zelos.openSearch('任务')"
        >
          <Icon name="Search" :size="18" />
        </button>
        <div class="rail-divider" role="separator" aria-hidden="true" />
        <RouterLink
          v-for="item in nav"
          :key="item[0]"
          :to="item[0]"
          :class="['rail-item', { selected: isNavSelected(item[0]) }]"
          :aria-label="item[2]"
          :data-tooltip="item[2]"
        >
          <Icon :name="item[1]" :size="18" />
        </RouterLink>
        <Popover v-model:open="moreOpen">
          <PopoverTrigger as-child>
            <button
              type="button"
              class="rail-item"
              :class="{ selected: more.some(([path]) => isActive(path)) }"
              aria-label="更多"
              data-tooltip="更多"
            >
              <Icon name="LayoutGrid" :size="18" />
            </button>
          </PopoverTrigger>
          <PopoverContent
            side="right"
            align="start"
            :side-offset="10"
            class="wb-popover more-menu"
          >
            <button
              v-for="[path, icon, label] in more"
              :key="path"
              :aria-current="isActive(path) ? 'page' : undefined"
              @click="go(path)"
            >
              <Icon :name="icon" />{{ label }}
            </button>
            <button @click="moreOpen = false; conversationImport?.show()">
              <Icon name="Upload" />导入会话
            </button>
          </PopoverContent>
        </Popover>
      </nav>
      <div class="sidebar-rail-footer">
        <div class="sidebar-rail-utilities">
          <NotificationMenu side="right" align="end" compact />
        </div>
        <div class="sidebar-rail-account">
          <AccountMenu compact />
        </div>
      </div>
    </template>
    <template v-else>
      <div class="sidebar-brand">
        <div class="zelos-sidebar-brand">
          <strong><img :src="asset('zelos-logo')" alt="" />{{ brand.name }}</strong>
        </div>
        <div class="sidebar-actions">
          <NotificationMenu />
          <button
            class="icon-button"
            aria-label="搜索历史聊天记录"
            title="搜索历史聊天记录"
            @click="zelos.openSearch('任务')"
          ><Icon name="Search" /></button>
          <slot name="navigation-toggle" />
        </div>
      </div>
      <nav>
        <button type="button" class="nav-item" :class="{ selected: route.path === '/' }" @click="newTask">
          <Icon name="MessageCirclePlus" />新建任务
        </button>
        <RouterLink
          v-for="item in nav"
          :key="item[0]"
          :to="item[0]"
          :class="['nav-item', { selected: isNavSelected(item[0]) }]"
          ><Icon :name="item[1]" />{{ item[2] }}</RouterLink
        ><Popover v-model:open="moreOpen"
          ><PopoverTrigger as-child
            ><button class="nav-item" :class="{ selected: more.some(([path]) => isActive(path)) }">
              <Icon name="LayoutGrid" />更多
            </button></PopoverTrigger
          ><PopoverContent
            side="right"
            align="start"
            :side-offset="-12"
            class="wb-popover more-menu"
            ><button
              v-for="[path, icon, label] in more"
              :key="path"
              :aria-current="isActive(path) ? 'page' : undefined"
              @click="go(path)"
            >
              <Icon :name="icon" />{{ label }}
            </button><button @click="moreOpen=false; conversationImport?.show()"><Icon name="Upload" />导入会话</button></PopoverContent
          ></Popover
        >
      </nav>
      <div
        v-if="zelos.tasks.length || zelos.workspaces.length || zelos.projects.length"
        class="sidebar-task-list"
      >
        <SidebarTasks />
      </div>
      <div v-else class="sidebar-empty">
        <b>暂无任务</b><small>点击上方按钮开始新任务</small>
      </div>
      <div class="sidebar-bottom">
        <AccountMenu />
        <span class="sidebar-version" :title="`${brand.name} 版本 ${brand.version}`">v{{ brand.version }}</span>
      </div>
    </template>
    <ConversationImport ref="conversationImport" />
  </aside>
</template>
