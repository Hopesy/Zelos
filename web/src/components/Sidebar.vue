<script setup lang="ts">
import { ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useZelos } from "@/stores/zelos";
import { asset } from "@/lib/assets";
import { brand } from "@/config/brand";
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
const zelos = useZelos(),
  route = useRoute(),
  router = useRouter(),
  moreOpen = ref(false);
const nav = [
  ["/market/experts", "Blocks", "插件"],
  ["/schedules", "AlarmClock", "定时任务"],
  ["/library", "BookOpen", "资料库"],
];
const more = [
  ["/projects", "Share2", "项目"],
  ["/workspaces", "Folder", "工作空间"],
  ["/tools", "WandSparkles", "工具工作台"],
  ["/inspiration", "Lightbulb", "灵感"],
] as const;
function isActive(path: string) {
  return route.path === path || route.path.startsWith(path + '/');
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
  <aside class="sidebar">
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
      </div>
    </div>
    <nav>
      <button type="button" class="nav-item" :class="{ selected: route.path === '/' }" @click="newTask">
        <Icon name="MessageCirclePlus" />新建任务
      </button>
      <RouterLink
        v-for="item in nav"
        :key="item[0]"
        :to="item[0]!"
        :class="[
          'nav-item',
          {
            selected:
              item[0] === '/'
                ? route.path === '/'
                : route.path.startsWith(
                    item[0]!.split('/').slice(0, 2).join('/'),
                  ),
          },
        ]"
        ><Icon :name="item[1]!" />{{ item[2] }}</RouterLink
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
      <template v-if="zelos.projects.length"
        ><div class="task-label">
          项目 ({{ zelos.projects.length }})
        </div>
        <RouterLink
          v-for="project in zelos.projects"
          :key="project.id"
          :to="'/projects/' + project.id"
          class="side-task"
          ><Icon name="Folder" :size="14" />{{ project.title }}</RouterLink
        ></template
      >
    </div>
    <div v-else class="sidebar-empty">
      <b>暂无任务</b><small>点击上方按钮开始新任务</small>
    </div>
    <div class="sidebar-bottom">
      <AccountMenu />
      <span class="sidebar-version" :title="`${brand.name} 版本 ${brand.version}`">v{{ brand.version }}</span>
      <button
        class="icon-button"
        aria-label="空间与连接"
        @click="go('/devices')"
      >
        <Icon name="Monitor" />
      </button>
    </div>
    <ConversationImport ref="conversationImport" />
  </aside>
</template>
