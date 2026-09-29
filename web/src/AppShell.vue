<script setup lang="ts">
import { computed, watch, watchEffect, onMounted, onUnmounted } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useZelos } from "@/stores/zelos";
import Sidebar from "@/components/Sidebar.vue";
import SettingsPanel from "@/components/SettingsPanel.vue";
import GlobalSearch from "@/components/GlobalSearch.vue";
import AccountDialogs from "@/components/AccountDialogs.vue";
import { useArtifacts } from "@/stores/artifacts";
import { useMediaQuery } from "@vueuse/core";
const artifactStore = useArtifacts(), narrowArtifactLayout = useMediaQuery("(max-width: 900px)");
const desktop = Boolean(window.zelosDesktop);
const zelos = useZelos(),
  route = useRoute(),
  router = useRouter(),
  standalone = computed(
    () => route.path.startsWith("/settings") || route.path === "/search",
  );
const artifactOverlay = computed(() => {
  const state = artifactStore.sessions[String(route.params.id)];
  return route.path.startsWith("/task/") && state?.open && (state.fullscreen || narrowArtifactLayout.value);
});
watchEffect(() => {
  document.documentElement.classList.toggle(
    "dark",
    zelos.settings.theme === "dark",
  );
  document.documentElement.dataset.theme = zelos.settings.theme;
  document.documentElement.style.setProperty(
    "--user-font-size",
    zelos.settings.fontSize + "px",
  );
});
watch(
  () => route.path,
  () => {
    zelos.mobileNavOpen = false;
  },
);
function toggleSidebar() {
  if (window.innerWidth <= 540) zelos.mobileNavOpen = !zelos.mobileNavOpen;
  else zelos.sidebar = !zelos.sidebar;
}
function keys(event: KeyboardEvent) {
  if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "b") {
    event.preventDefault();
    toggleSidebar();
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "n") {
    event.preventDefault();
    if (zelos.requestNewTask()) router.push('/');
  }
  if ((event.ctrlKey || event.metaKey) && event.key === "k") {
    event.preventDefault();
    zelos.searchOpen = !zelos.searchOpen;
  }
  if ((event.ctrlKey || event.metaKey) && event.key === ",") {
    event.preventDefault();
    zelos.openSettings();
  }
  if (event.key === "Escape") zelos.toast = "";
}
let taskTimer: ReturnType<typeof setInterval>;
onMounted(() => {
  document.addEventListener("keydown", keys);
  taskTimer = setInterval(() => {
    if (zelos.authenticated) void zelos.refreshTasks().catch(() => {});
  }, 8000);
});
onUnmounted(() => {
  document.removeEventListener("keydown", keys);
  clearInterval(taskTimer);
});
</script>
<template>
  <div
    class="app-shell"
    :class="{
      'sidebar-collapsed': !zelos.sidebar,
      'mobile-nav-open': zelos.mobileNavOpen,
      standalone,
      desktop,
    }"
  >
    <header v-if="!standalone || desktop" class="titlebar">
      <button aria-label="切换侧边栏" @click="toggleSidebar">
        <Icon name="PanelLeft" :size="15" /></button
      ><button aria-label="全局搜索" @click="zelos.searchOpen = true">
        <Icon name="Search" :size="15" /></button
      ><button aria-label="筛选" @click="zelos.searchOpen = true">
        <Icon name="ListFilter" :size="15" />
      </button>
      <div class="titlebar-divider" />
      <button @click="zelos.openSettings('general')">编辑(E)</button
      ><button @click="zelos.sidebar = !zelos.sidebar">窗口(W)</button
      ><button @click="zelos.openSettings('about')">帮助(H)</button
      ><button @click="zelos.openSettings('about')">关于(A)</button>
      <div class="flex-1" />
      <div class="window-buttons" :class="{ 'native-window-buttons': desktop }" aria-hidden="true">
        <span><Icon name="Minus" :size="12" /></span
        ><span><Icon name="Square" :size="9" /></span
        ><span><Icon name="X" :size="11" /></span>
      </div>
    </header>
    <div class="app-body">
      <Sidebar v-if="(zelos.sidebar || zelos.mobileNavOpen) && !standalone && !artifactOverlay" />
      <button
        v-if="zelos.mobileNavOpen"
        class="mobile-nav-scrim"
        aria-label="关闭导航"
        @click="zelos.mobileNavOpen = false"
      />
      <main class="main-canvas" :data-page="route.path">
        <div
          v-if="zelos.connectionError"
          class="connection-banner"
          role="alert"
        >
          <Icon name="WifiOff" :size="15" />{{ zelos.connectionError
          }}<button @click="zelos.bootstrap()">重新连接</button>
        </div>
        <RouterView />
      </main>
    </div>
    <SettingsPanel
      v-if="!standalone"
    /><GlobalSearch /><AccountDialogs /><Transition name="toast"
      ><div v-if="zelos.toast" role="status" class="toast-message">
        <Icon name="Check" :size="16" />{{ zelos.toast }}
      </div></Transition
    >
  </div>
</template>
