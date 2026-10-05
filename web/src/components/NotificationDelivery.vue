<script setup lang="ts">
import { ref, watch, onBeforeUnmount } from 'vue';
import { useRouter } from 'vue-router';
import { useZelos } from '@/stores/zelos';
import { api, post, statusLabel } from '@/lib/api';
import { createNoticeTracker, noticePath, type Notice } from '@/lib/notification-delivery';
import { playNotificationSound } from '@/lib/notification-sound';
const zelos = useZelos(), router = useRouter(), bridge = window.zelosDesktop?.notifications;
const current = ref<Notice>(), tracker = createNoticeTracker();
let epoch = 0, loading = false, dismissTimer: ReturnType<typeof setTimeout>;
async function open(notice: Notice) {
  const owner = zelos.user?.id;
  current.value = undefined;
  try { await post(`/notifications/${notice.id}/read`); } catch { /* Still allow opening the task. */ }
  if (owner && zelos.user?.id === owner) await router.push(noticePath(notice));
}
const unsubscribe = bridge?.onOpen(value => { if (value.ownerId === zelos.user?.id) void open(value.notice); });
async function poll() {
  if (!zelos.authenticated || loading) return;
  const version = epoch, ownerId = zelos.user!.id; loading = true;
  try {
    const result = await api<{items:Notice[]}>('/notifications?unread=false&offset=0');
    if (version !== epoch) return;
    const fresh = tracker.update(result.items);
    if (!fresh.length || !zelos.settings.clientNotifications) return;
    // A busy account receives one alert per poll; the full history remains in the bell menu.
    const notice = fresh[fresh.length - 1]!;
    const delivered = await bridge?.show({ ownerId, notice }).catch(() => ({ shown:false }));
    if (version !== epoch || !zelos.settings.clientNotifications) return;
    if (!delivered?.shown) { current.value = notice; clearTimeout(dismissTimer); dismissTimer = setTimeout(() => current.value = undefined, 8000); }
    void playNotificationSound(zelos.settings.notificationSound);
  } catch { /* A later poll recovers; API errors must not create notification loops. */ }
  finally { if (version === epoch) loading = false; }
}
watch(() => zelos.user?.id, () => { epoch++; loading = false; tracker.reset(); current.value = undefined; clearTimeout(dismissTimer); void bridge?.reset().catch(() => {}); void poll(); }, { immediate:true });
watch(() => zelos.settings.clientNotifications, enabled => { if (!enabled) { current.value = undefined; void bridge?.reset().catch(() => {}); } });
const timer = setInterval(poll, 8000);
onBeforeUnmount(() => { epoch++; clearInterval(timer); clearTimeout(dismissTimer); unsubscribe?.(); void bridge?.reset().catch(() => {}); });
</script>
<template>
  <Transition name="notice-slide"><div v-if="current" class="client-notice" role="status"><span class="client-notice-icon"><Icon name="Bell" :size="19" /></span><button class="client-notice-copy" @click="open(current)"><b>{{ statusLabel(current.status) }}</b><span>{{ current.title }}</span><small>查看详情<Icon name="ArrowUpRight" :size="12" /></small></button><button class="client-notice-close" aria-label="关闭通知" @click="current = undefined"><Icon name="X" :size="14" /></button></div></Transition>
</template>
<style scoped>
.client-notice{position:fixed;right:24px;bottom:24px;z-index:110;display:flex;align-items:flex-start;gap:12px;width:min(350px,calc(100vw - 32px));padding:18px;border:1px solid var(--wb-line);border-radius:14px;background:var(--wb-canvas);box-shadow:var(--wb-shadow);color:var(--wb-text)}.client-notice-icon{display:grid;place-items:center;width:34px;height:34px;border-radius:10px;background:var(--wb-panel);flex-shrink:0}.client-notice-copy{display:grid;gap:6px;flex:1;min-width:0;text-align:left}.client-notice-copy b{font-size:13px}.client-notice-copy span{font-size:12px;line-height:1.6;color:var(--wb-secondary);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}.client-notice-copy small{font-size:11px;color:var(--wb-tertiary);display:flex;align-items:center;gap:4px}.client-notice-close{padding:3px;border-radius:4px;color:var(--wb-tertiary)}.notice-slide-enter-active,.notice-slide-leave-active{transition:transform .2s,opacity .2s}.notice-slide-enter-from,.notice-slide-leave-to{transform:translateY(8px);opacity:0}@media(prefers-reduced-motion:reduce){.notice-slide-enter-active,.notice-slide-leave-active{transition:none}}
</style>
