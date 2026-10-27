import { watch, onBeforeUnmount, type Ref } from "vue";
import { useNotifications } from "@/stores/notifications";
import { useZelos } from "@/stores/zelos";

/** Visibility belongs to the rendered content, including embedded cloud tasks. */
export function useNoticeVisibility(
  element: Ref<HTMLElement | null>,
  value: () => { taskId: string; questionId?: string } | undefined,
) {
  const notices = useNotifications(),
    zelos = useZelos(),
    key = crypto.randomUUID();
  let observer: IntersectionObserver | undefined;
  const stop = watch(
    () => [element.value, value(), zelos.accountEpoch] as const,
    ([node, identity]) => {
      observer?.disconnect();
      notices.setVisible(key);
      if (!node || !identity) return;
      observer = new IntersectionObserver(
        (entries) => {
          notices.setVisible(
            key,
            entries.some((e) => e.isIntersecting) ? identity : undefined,
          );
        },
        { threshold: 0 },
      );
      observer.observe(node);
    },
    { immediate: true, flush: "post" },
  );
  onBeforeUnmount(() => {
    stop();
    observer?.disconnect();
    notices.setVisible(key);
  });
}
