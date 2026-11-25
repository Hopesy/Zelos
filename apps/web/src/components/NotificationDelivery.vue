<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from "vue";
import { useRouter } from "vue-router";
import { useZelos } from "@/stores/zelos";
import { useNotifications } from "@/stores/notifications";
import {
  noticePath,
  noticeLabel,
  noticeIcon,
  type Notice,
} from "@/lib/notification-delivery";
import { playNotificationSound } from "@/lib/notification-sound";
const zelos = useZelos(),
  notices = useNotifications(),
  router = useRouter();
const bridge = window.zelosDesktop?.notifications,
  current = ref<Notice[]>([]);
const heading = computed(() =>
  current.value.length > 1
    ? `${current.value.length} 项需要你处理`
    : current.value[0]
      ? noticeLabel(current.value[0])
      : "",
);
let epoch = 0,
  delivering = false,
  lastAlert = 0,
  readyAt = 0,
  lastInput = 0;
let dismissTimer: ReturnType<typeof setTimeout> | undefined;
function dismiss() {
  current.value = [];
  clearTimeout(dismissTimer);
}
function pause() {
  clearTimeout(dismissTimer);
}
function resume() {
  clearTimeout(dismissTimer);
  dismissTimer = setTimeout(dismiss, 8000);
}
async function open(notice?: Notice, count = 1) {
  dismiss();
  if (!notice || count > 1) {
    notices.menuOpen = true;
    return;
  }
  const owner = zelos.user?.id;
  try {
    await notices.read([notice.id]);
  } catch {
    /* Opening remains possible while offline. */
  }
  if (owner && zelos.user?.id === owner) {
    const latest = notices.items.find((n) => n.id === notice.id) || notice;
    await router.push(noticePath(latest));
  }
}
const unsubscribe = bridge?.onOpen((value) => {
  if (value.ownerId === zelos.user?.id) void open(value.notice, value.count);
});
function engaged() {
  return (
    notices.overlay ||
    notices.menuOpen ||
    Date.now() - lastInput < 5000 ||
    !!document.querySelector(
      '[role="dialog"][data-state="open"], [role="alertdialog"]',
    )
  );
}
async function tick() {
  if (!zelos.authenticated || delivering) return;
  const version = epoch,
    ownerId = zelos.user!.id;
  delivering = true;
  try {
    const seen = notices.items
      .filter((n) => !n.read_at && notices.isVisible(n))
      .map((n) => n.id);
    if (seen.length) await notices.read(seen);
    if (version !== epoch) return;
    current.value = current.value.filter(
      (n) =>
        notices.pending.some((p) => p.id === n.id && !p.read_at) &&
        !notices.isVisible(n),
    );
    if (!zelos.settings.clientNotifications) {
      notices.consume(notices.candidates.map((n) => n.id));
      dismiss();
      return;
    }
    if (notices.menuOpen) {
      // The user is already checking the center; do not follow it with popups.
      notices.consume(notices.candidates.map((n) => n.id));
      return;
    }
    if (
      engaged() ||
      current.value.length ||
      Date.now() < readyAt ||
      Date.now() - lastAlert < 30000
    )
      return;
    // Revalidate against the server immediately before claiming: another device may have answered.
    if (!notices.candidates.length) return;
    await notices.refresh();
    if (
      version !== epoch ||
      engaged() ||
      !zelos.settings.clientNotifications ||
      notices.error
    )
      return;
    const batch = notices.candidates
      .filter((n) => !notices.isVisible(n))
      .slice(0, 100);
    if (!batch.length) return;
    const claimed = await notices.claim(batch.map((n) => n.id));
    if (version !== epoch || !zelos.settings.clientNotifications || engaged())
      return;
    const selected = batch.filter(
      (n) => claimed.includes(n.id) && !notices.isVisible(n),
    );
    if (!selected.length) return;
    lastAlert = Date.now();
    // Claimed once across tabs/devices. OS suppression/failure never triggers a retry storm.
    const result = bridge
      ? await bridge
          .show({
            ownerId,
            notice: selected[0]!,
            ids: selected.map((n) => n.id),
          })
          .catch(() => ({ shown: false, reason: "failed" }))
      : undefined;
    if (version !== epoch || !zelos.settings.clientNotifications || engaged())
      return;
    if ((!bridge || result?.reason === "focused") && notices.foreground()) {
      current.value = selected;
      resume();
      void playNotificationSound(zelos.settings.notificationSound);
    }
  } catch {
    /* Keep durable items in the center; do not toast notification errors. */
  } finally {
    if (version === epoch) delivering = false;
  }
}
watch(
  () => notices.candidates.map((n) => n.id).join(","),
  (ids, previous) => {
    if (ids && !previous) readyAt = Date.now() + 1500;
  },
);
watch(
  () => notices.pending.map((n) => n.id + ":" + !!n.read_at).join(","),
  () => {
    const ids = notices.pending.filter((n) => !n.read_at).map((n) => n.id);
    current.value = current.value.filter((n) => ids.includes(n.id));
    if (zelos.user)
      void bridge?.sync?.({ ownerId: zelos.user.id, ids }).catch(() => {});
  },
);
watch(
  () => zelos.user?.id,
  () => {
    epoch++;
    delivering = false;
    lastAlert = 0;
    readyAt = 0;
    dismiss();
    void bridge?.reset().catch(() => {});
  },
  { immediate: true },
);
watch(
  () => zelos.settings.clientNotifications,
  (enabled) => {
    if (!enabled) {
      dismiss();
      notices.consume(notices.candidates.map((n) => n.id));
      void bridge?.reset().catch(() => {});
    }
  },
);
watch(
  () => notices.overlay || notices.menuOpen,
  (active) => {
    if (active) dismiss();
  },
);
function focus() {
  void notices.refresh();
}
function input() {
  lastInput = Date.now();
  dismiss();
}
window.addEventListener("focus", focus);
document.addEventListener("visibilitychange", focus);
document.addEventListener("input", input, true);
document.addEventListener("compositionstart", input, true);
const poll = setInterval(() => void notices.refresh(), 8000),
  delivery = setInterval(() => void tick(), 1000);
onBeforeUnmount(() => {
  epoch++;
  clearInterval(poll);
  clearInterval(delivery);
  dismiss();
  unsubscribe?.();
  window.removeEventListener("focus", focus);
  document.removeEventListener("visibilitychange", focus);
  document.removeEventListener("input", input, true);
  document.removeEventListener("compositionstart", input, true);
  void bridge?.reset().catch(() => {});
});
</script>
<template>
  <Transition name="notice-slide">
    <div
      v-if="current.length"
      class="client-notice"
      role="status"
      @mouseenter="pause"
      @mouseleave="resume"
      @focusin="pause"
      @focusout="resume"
    >
      <span class="client-notice-icon"
        ><Icon
          :name="current.length > 1 ? 'Bell' : noticeIcon(current[0]!)"
          :size="19"
      /></span>
      <button
        class="client-notice-copy"
        @click="open(current[0], current.length)"
      >
        <b>{{ heading }}</b
        ><span
          >{{ current[0]!.title
          }}{{ current.length > 1 ? "等任务有待处理事项" : "" }}</span
        >
        <small
          >{{ current.length > 1 ? "查看待处理事项" : "前往处理"
          }}<Icon name="ArrowUpRight" :size="12"
        /></small>
      </button>
      <button
        class="client-notice-close"
        aria-label="关闭通知"
        @click="dismiss"
      >
        <Icon name="X" :size="14" />
      </button>
    </div>
  </Transition>
</template>
<style scoped>
.client-notice {
  position: fixed;
  right: 24px;
  bottom: 24px;
  z-index: 90;
  display: flex;
  align-items: flex-start;
  gap: 12px;
  width: min(340px, calc(100vw - 32px));
  padding: 15px 16px;
  border: 1px solid var(--z-border-strong);
  border-radius: 13px;
  background: var(--wb-surface);
  box-shadow: var(--wb-shadow), var(--z-surface-highlight);
  color: var(--wb-text);
}
.client-notice-icon {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border: 1px solid color-mix(in srgb, var(--z-caution) 28%, transparent);
  border-radius: 9px;
  background: var(--z-caution-soft);
  color: var(--z-caution);
  flex-shrink: 0;
}
.client-notice-copy {
  display: grid;
  gap: 6px;
  flex: 1;
  min-width: 0;
  text-align: left;
}
.client-notice-copy b {
  font-size: 13px;
}
.client-notice-copy span {
  font-size: 12px;
  line-height: 1.6;
  color: var(--wb-secondary);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
}
.client-notice-copy small {
  font-size: 11px;
  color: var(--wb-tertiary);
  display: flex;
  align-items: center;
  gap: 4px;
}
.client-notice-close {
  padding: 3px;
  border-radius: 4px;
  color: var(--wb-tertiary);
}
.client-notice-close:hover {
  background: var(--wb-panel);
  color: var(--wb-text);
}
.notice-slide-enter-active,
.notice-slide-leave-active {
  transition:
    transform 0.2s,
    opacity 0.2s;
}
.notice-slide-enter-from,
.notice-slide-leave-to {
  transform: translateY(8px);
  opacity: 0;
}
@media (prefers-reduced-motion: reduce) {
  .notice-slide-enter-active,
  .notice-slide-leave-active {
    transition: none;
  }
}
</style>
