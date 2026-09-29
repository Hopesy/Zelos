<script setup lang="ts">
import { ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useZelos } from "@/stores/zelos";
import { asset } from "@/lib/assets";
import AccountMenu from "./AccountMenu.vue";
import NotificationMenu from "./NotificationMenu.vue";
import SidebarTasks from "./SidebarTasks.vue";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
const zelos = useZelos(),
  route = useRoute(),
  router = useRouter(),
  moreOpen = ref(false),
  discoverOpen = ref(false);
const nav = [
  ["/assistant", "Bot", "助理"],
  ["/projects", "Share2", "项目"],
  ["/workspaces", "Folder", "工作空间"],
  ["/market/experts", "Bot", "专家·技能·连接器"],
  ["/schedules", "AlarmClock", "定时任务"],
  ["/library", "BookOpen", "资料库"],
];
const more = [
  ["mail", "Mail", "我的邮箱"],
  ["docs", "FileText", "腾讯文档"],
  ["ima", "Brain", "ima"],
  ["lexiang", "BookOpen", "乐享知识库"],
  ["inspiration", "Lightbulb", "灵感"],
];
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
        <strong><img :src="asset('zelos-logo')" alt="" />Zelos</strong
        ><small>0.1.0</small>
      </div>
      <Popover v-model:open="discoverOpen"
        ><PopoverTrigger as-child
          ><button class="discover-trigger">
            <Icon name="Bot" :size="13" />发现应用<Icon
              name="ChevronDown"
              :size="10"
            /></button></PopoverTrigger
        ><PopoverContent
          side="bottom"
          align="end"
          class="wb-popover discover-menu"
          ><button
            v-for="app in [
              ['Zelos Agent', 'zelos-logo', '随时随地，找你的 AI 助理'],
              ['Zelos', 'zelos-logo', '让工作更简单'],
              ['Zelos Code', 'zelos-logo', '你的 AI 编程搭档'],
            ]"
            @click="
              discoverOpen = false;
              zelos.notify(app[0] + ' 应用介绍');
            "
          >
            <img :src="asset(app[1]!)" alt="" /><span
              ><b>{{ app[0] }}</b
              ><small>{{ app[2] }}</small></span
            >
          </button>
          <div class="menu-line" />
          <button
            @click="
              go('/market/experts');
              discoverOpen = false;
            "
          >
            <Icon name="Compass" />探索更多应用<Icon
              name="ChevronRight"
              class="ml-auto"
              :size="12"
            /></button></PopoverContent
      ></Popover>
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
          ><button class="nav-item">
            <Icon name="LayoutGrid" />更多
          </button></PopoverTrigger
        ><PopoverContent
          side="right"
          align="start"
          :side-offset="-12"
          class="wb-popover more-menu"
          ><button @click="go('/tools')">
            <Icon name="WandSparkles" />工具工作台</button
          ><button
            v-for="item in more"
            @click="
              go(
                item[0] === 'inspiration'
                  ? '/inspiration'
                  : '/integration/' + item[0],
              )
            "
          >
            <Icon :name="item[1]!" />{{ item[2] }}
          </button></PopoverContent
        ></Popover
      >
    </nav>
    <div
      v-if="zelos.tasks.length || zelos.projects.length"
      class="sidebar-task-list"
    >
      <div class="task-label">
        任务 ({{ zelos.tasks.length }})<button
          aria-label="筛选任务"
          @click="zelos.searchOpen = true"
        >
          <Icon name="ListFilter" :size="14" />
        </button>
      </div>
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
      <NotificationMenu />
      <button
        class="icon-button"
        aria-label="设备与助理"
        @click="go('/devices')"
      >
        <Icon name="Monitor" />
      </button>
    </div>
  </aside>
</template>
