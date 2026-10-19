import { computed, ref, watch } from "vue";
import { defineStore } from "pinia";
import { useZelos } from "./zelos.ts";
import { api, post } from "../lib/api.ts";
import {
  createNoticeQueue,
  visibleNotice,
  type Notice,
} from "../lib/notification-delivery.ts";

type Page = {
  items: Notice[];
  unread: number;
  hasMore: boolean;
  next: { created: string; id: string } | null;
};
export const useNotifications = defineStore("notifications", () => {
  const zelos = useZelos(),
    queue = createNoticeQueue();
  const items = ref<Notice[]>([]),
    pending = ref<Notice[]>([]),
    unread = ref(0),
    menuOpen = ref(false);
  const loading = ref(false),
    error = ref(""),
    next = ref<Page["next"]>(null),
    moreLoading = ref(false);
  const visible = ref<Record<string, { taskId: string; questionId?: string }>>(
    {},
  );
  const candidates = ref<Notice[]>([]);
  let epoch = 0,
    request: Promise<void> | undefined,
    pageRevision = 0,
    paged = false;
  const overlay = computed(
    () =>
      zelos.settingsOpen ||
      !!zelos.accountPanel ||
      zelos.searchOpen ||
      zelos.loginOpen,
  );
  const foreground = () =>
    document.visibilityState === "visible" && document.hasFocus();
  function isVisible(n: Notice) {
    return (
      foreground() &&
      !overlay.value &&
      !document.querySelector(
        '[role="dialog"][data-state="open"], [role="alertdialog"]',
      ) &&
      visibleNotice(n, Object.values(visible.value))
    );
  }
  function setVisible(
    key: string,
    value?: { taskId: string; questionId?: string },
  ) {
    if (value) visible.value[key] = value;
    else delete visible.value[key];
  }
  function consume(ids: string[]) {
    queue.consume(ids);
    candidates.value = queue.candidates();
  }
  function merge(list: Notice[], updates: Notice[]) {
    const map = new Map(list.map((n) => [n.id, n]));
    for (const n of updates) map.set(n.id, n);
    return [...map.values()].sort(
      (a, b) => b.created.localeCompare(a.created) || b.id.localeCompare(a.id),
    );
  }
  function refresh() {
    if (!zelos.authenticated) return Promise.resolve();
    if (request) return request;
    const version = epoch;
    loading.value = true;
    const operation = (async () => {
      try {
        const page = await api<Page & { pending: Notice[] }>(
          "/notifications/sync",
        );
        if (version !== epoch) return;
        // A burst larger than the recent page leaves a gap above loaded history.
        // Walk from the new page boundary instead of skipping straight to old history.
        const known = new Set(items.value.map((n) => n.id));
        if (
          known.size &&
          page.items.length &&
          !page.items.some((n) => known.has(n.id))
        ) {
          paged = false;
          pageRevision++;
        }
        const active = new Set(page.pending.map((n) => n.id));
        const resolved = pending.value
          .filter((n) => !active.has(n.id))
          .map((n) => ({
            ...n,
            resolved_at: new Date().toISOString(),
            read_at: n.read_at || new Date().toISOString(),
          }));
        items.value = merge(items.value, [
          ...resolved,
          ...page.items,
          ...page.pending,
        ]);
        if (!paged) next.value = page.next;
        pending.value = page.pending;
        unread.value = page.unread;
        queue.update(page.pending);
        candidates.value = queue.candidates();
        error.value = "";
      } catch (e) {
        if (version === epoch) error.value = (e as Error).message;
      } finally {
        if (version === epoch) {
          loading.value = false;
          request = undefined;
        }
      }
    })();
    request = operation;
    return operation;
  }
  async function loadMore() {
    if (!next.value || moreLoading.value) return;
    const version = epoch,
      revision = pageRevision,
      cursor = next.value;
    moreLoading.value = true;
    try {
      const page = await api<Page>(
        `/notifications?before=${encodeURIComponent(cursor.created)}&beforeId=${cursor.id}`,
      );
      if (version !== epoch) return;
      items.value = merge(items.value, page.items);
      if (revision === pageRevision) {
        next.value = page.next;
        paged = true;
      }
      error.value = "";
    } catch (e) {
      if (version === epoch) error.value = (e as Error).message;
    } finally {
      if (version === epoch) moreLoading.value = false;
    }
  }
  async function read(ids?: string[]) {
    const version = epoch;
    if (ids && !ids.length) return;
    if (ids)
      for (let i = 0; i < ids.length; i += 100) {
        if (version !== epoch) return;
        await post("/notifications/read", { ids: ids.slice(i, i + 100) });
      }
    else await post("/notifications/read-all");
    await request;
    if (version !== epoch) return;
    const selected = (n: Notice) => !ids || ids.includes(n.id),
      now = new Date().toISOString();
    const count = items.value.filter((n) => !n.read_at && selected(n)).length;
    for (const list of [items.value, pending.value])
      for (const n of list) if (selected(n)) n.read_at ||= now;
    unread.value = ids ? Math.max(0, unread.value - count) : 0;
    consume(ids || candidates.value.map((n) => n.id));
    await refresh();
  }
  async function claim(ids: string[]) {
    const version = epoch;
    const result = await post<{ ids: string[] }>("/notifications/claim", {
      ids,
    });
    if (version !== epoch) return [];
    consume(ids);
    for (const n of pending.value)
      if (result.ids.includes(n.id)) n.alerted_at = new Date().toISOString();
    return result.ids;
  }
  watch(
    () => [zelos.user?.id, zelos.authenticated],
    () => {
      epoch++;
      pageRevision++;
      request = undefined;
      paged = false;
      queue.reset();
      items.value = [];
      pending.value = [];
      candidates.value = [];
      unread.value = 0;
      loading.value = false;
      moreLoading.value = false;
      next.value = null;
      menuOpen.value = false;
      error.value = "";
      visible.value = {};
      void refresh();
    },
    { immediate: true, flush: "sync" },
  );
  return {
    items,
    pending,
    unread,
    menuOpen,
    loading,
    error,
    next,
    moreLoading,
    candidates,
    overlay,
    refresh,
    loadMore,
    read,
    claim,
    consume,
    isVisible,
    setVisible,
    foreground,
  };
});
