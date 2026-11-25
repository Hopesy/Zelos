<script setup lang="ts">
import { computed, watch, watchEffect, onMounted, onUnmounted, nextTick } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useZelos } from "@/stores/zelos";
import Sidebar from "@/components/Sidebar.vue";
import SidebarToggle from "@/components/SidebarToggle.vue";
import SettingsPanel from "@/components/SettingsPanel.vue";
import GlobalSearch from "@/components/GlobalSearch.vue";
import AccountDialogs from "@/components/AccountDialogs.vue";
import NotificationDelivery from "@/components/NotificationDelivery.vue";
import DesktopTransfer from "@/components/DesktopTransfer.vue";
import { useArtifacts } from "@/stores/artifacts";
import { useMediaQuery } from "@vueuse/core";
const artifactStore = useArtifacts(), narrowArtifactLayout = useMediaQuery("(max-width: 900px)");
const mobileNavigation = useMediaQuery("(max-width: 540px)");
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
const sidebarVisible = computed(() => !standalone.value && !artifactOverlay.value &&
  (mobileNavigation.value ? zelos.mobileNavOpen : zelos.sidebar));
const navigationAvailable = computed(() => !standalone.value && !artifactOverlay.value);
const settingsModalOpen = computed(() => zelos.settingsOpen && !standalone.value);
const modalScope = computed(() => settingsModalOpen.value ? 'window' : zelos.loginOpen ? 'content' : undefined);
watch(modalScope, scope => { void window.zelosDesktop?.setModalOpen?.(!!scope, scope).catch(() => {}); }, { immediate: true });
watchEffect(() => {
  document.documentElement.classList.toggle(
    "dark",
    zelos.settings.theme === "dark",
  );
  document.documentElement.dataset.theme = zelos.settings.theme === "dark" ? "dark" : "light";
  document.documentElement.style.setProperty(
    "--user-font-size",
    zelos.settings.fontSize + "px",
  );
});
watch(() => zelos.settings.theme, theme => { void window.zelosDesktop?.setTheme?.(theme === 'dark' ? 'dark' : 'light').catch(() => {}); }, { immediate: true });
function openLink(event: MouseEvent) {
  const bridge = window.zelosDesktop?.openLink;
  const link = event.target instanceof Element ? event.target.closest('a') : null;
  if (!bridge || !link || link.hasAttribute('download') || !link.href || event.defaultPrevented || event.button !== 0) return;
  const url = new URL(link.href, location.href);
  if (!['http:', 'https:'].includes(url.protocol) || url.origin === location.origin && url.hash) return;
  // Authenticated files keep their existing in-app preview and current session.
  if (url.origin === location.origin && url.pathname.startsWith('/api/')) return;
  const mode = event.ctrlKey || event.metaKey ? 'browser' : zelos.settings.linkOpenMode === 'internal' ? 'internal' : 'browser';
  event.preventDefault(); void bridge(url.href, mode).catch(zelos.fail);
}
watch(
  () => route.path,
  () => {
    zelos.mobileNavOpen = false;
  },
);
function toggleSidebar() {
  if (mobileNavigation.value) zelos.mobileNavOpen = !zelos.mobileNavOpen;
  else zelos.sidebar = !zelos.sidebar;
  void nextTick(() => document.querySelector<HTMLButtonElement>('.sidebar-toggle')?.focus());
}
function keys(event: KeyboardEvent) {
  if (modalScope.value) {
    if ((event.ctrlKey || event.metaKey) && ['b','n','k',','].includes(event.key.toLowerCase())) event.preventDefault();
    if (event.key === 'Escape') zelos.toast = '';
    return;
  }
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
    if (zelos.searchOpen) zelos.searchOpen = false;
    else zelos.openSearch();
  }
  if ((event.ctrlKey || event.metaKey) && event.key === ",") {
    event.preventDefault();
    zelos.openSettings();
  }
  if (event.key === "Escape") zelos.toast = "";
}
let taskTimer: ReturnType<typeof setInterval>;
let desktopTimer: ReturnType<typeof setInterval>;
function refreshConnections() {
  if (!zelos.authenticated) return;
  void zelos.syncDesktopStatus();
  void zelos.refreshWorkspaces().catch(() => {});
}
onMounted(() => {
  document.addEventListener("keydown", keys);
  document.addEventListener("click", openLink);
  window.addEventListener('focus', refreshConnections);
  desktopTimer = setInterval(() => void zelos.syncDesktopStatus(), 2000);
  taskTimer = setInterval(() => {
    if (zelos.authenticated) void zelos.refreshTasks().catch(() => {});
    refreshConnections();
  }, 8000);
});
onUnmounted(() => {
  void window.zelosDesktop?.setModalOpen?.(false).catch(() => {});
  document.removeEventListener("keydown", keys);
  document.removeEventListener("click", openLink);
  window.removeEventListener('focus', refreshConnections);
  clearInterval(desktopTimer);
  clearInterval(taskTimer);
});
</script>
<template>
  <DesktopTransfer v-if="desktop" />
  <div
    class="app-shell"
    :class="{
      'sidebar-collapsed': !zelos.sidebar,
      'mobile-nav-open': zelos.mobileNavOpen,
      standalone,
      desktop,
      'settings-modal-open': settingsModalOpen,
    }"
  >
    <header v-if="desktop" class="titlebar" :inert="settingsModalOpen">
      <span v-if="desktop && zelos.loginOpen" class="login-window-title">Zelos · 账号登录</span>
      <template v-else>
      <button class="titlebar-menu" @click="zelos.openSettings('general')">编辑(E)</button
      ><button class="titlebar-menu" @click="toggleSidebar">窗口(W)</button
      ><button class="titlebar-menu" @click="zelos.openSettings('about')">帮助(H)</button
      ><button class="titlebar-menu" @click="zelos.openSettings('about')">关于(A)</button>
      <div class="flex-1" />
      </template>
      <div class="window-buttons" :class="{ 'native-window-buttons': desktop }" aria-hidden="true">
        <span><Icon name="Minus" :size="12" /></span
        ><span><Icon name="Square" :size="9" /></span
        ><span><Icon name="X" :size="11" /></span>
      </div>
    </header>
    <div class="app-body" :inert="!!modalScope">
      <Sidebar v-if="sidebarVisible">
        <template #navigation-toggle>
          <SidebarToggle :expanded="true" @toggle="toggleSidebar" />
        </template>
      </Sidebar>
      <Sidebar v-else-if="navigationAvailable" collapsed>
        <template #navigation-toggle>
          <SidebarToggle :expanded="false" @toggle="toggleSidebar" />
        </template>
      </Sidebar>
      <div v-if="navigationAvailable && sidebarVisible && mobileNavigation" class="sidebar-rail sidebar-rail-spacer" aria-hidden="true" />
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
    /><GlobalSearch /><AccountDialogs /><NotificationDelivery /><Transition name="toast"
      ><div v-if="zelos.toast" role="status" class="toast-message" :class="'toast-' + zelos.toastKind">
        <Icon :name="zelos.toastKind === 'error' ? 'CircleAlert' : zelos.toastKind === 'info' ? 'Info' : 'Check'" :size="16" />{{ zelos.toast }}
      </div></Transition
    >
  </div>
</template>
