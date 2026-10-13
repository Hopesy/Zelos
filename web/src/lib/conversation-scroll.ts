import { onBeforeUnmount, ref, watch, type Ref } from 'vue';

/** Follow rendered content, including delayed Markdown and expanded tool output. */
export function useConversationScroll(viewport: Ref<HTMLElement | null>, content: Ref<HTMLElement | null>) {
  const showJump = ref(false);
  let following = true, previousTop = 0, frame = 0;
  let anchor: { element: HTMLElement; key?: string; top: number; turn?: HTMLElement | null } | undefined;
  function remember(element?: HTMLElement) {
    const viewportTop = viewport.value?.getBoundingClientRect().top || 0;
    const target = element || [...(content.value?.querySelectorAll<HTMLElement>('[data-reply-item], .message-turn') || [])]
      .find(item => { const box = item.getBoundingClientRect(); return box.height > 0 && box.bottom > viewportTop + 24 && box.top >= viewportTop - 40; });
    anchor = target ? { element: target, key: target.dataset.replyItem, top: target.getBoundingClientRect().top - viewportTop, turn: target.closest('.message-turn') } : undefined;
  }
  const distance = () => {
    const element = viewport.value;
    return element ? Math.max(0, element.scrollHeight - element.scrollTop - element.clientHeight) : 0;
  };
  function update() { showJump.value = distance() > 80; }
  function follow() {
    // SSE and Markdown's ResizeObserver can both request the same paint.
    // Coalesce them without continually postponing the pending frame.
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const element = viewport.value;
      if (element && following) {
        element.scrollTop = element.scrollHeight;
        previousTop = element.scrollTop;
      } else if (element && anchor) {
        const target = anchor.element.isConnected && anchor.element.getBoundingClientRect().height ? anchor.element
          : anchor.key ? [...(content.value?.querySelectorAll<HTMLElement>('[data-reply-item]') || [])].find(item => item.dataset.replyItem === anchor!.key) : undefined;
        const visible = target || anchor.turn?.querySelector<HTMLElement>('.reply-process-trigger');
        if (visible && visible.getBoundingClientRect().height) {
          element.scrollTop += visible.getBoundingClientRect().top - element.getBoundingClientRect().top - anchor.top;
          previousTop = element.scrollTop;
          anchor.element = visible;
        }
      }
      update();
    });
  }
  function onScroll() {
    const top = viewport.value?.scrollTop || 0;
    if (top < previousTop - 1) following = false;
    if (distance() <= 20) following = true;
    previousTop = top;
    if (!following) remember();
    update();
  }
  function onWheel(event: WheelEvent) {
    let target = event.target as HTMLElement | null;
    while (target && target !== viewport.value) {
      if (target.scrollHeight > target.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(target).overflowY)) return;
      target = target.parentElement;
    }
    if (event.deltaY < 0) { following = false; remember(); }
  }
  function onClick(event: MouseEvent) {
    // Run in capture phase, before <details> or a tool row changes its height.
    // Inspecting an earlier part of a reply is an explicit reading action.
    const disclosure = (event.target as Element)?.closest?.<HTMLElement>('summary, button[aria-expanded], .process-display-toggle');
    if (disclosure) {
      following = false;
      remember(disclosure);
      follow();
    }
  }
  function onKeydown(event: KeyboardEvent) {
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes((event.target as HTMLElement)?.tagName)) return;
    if (['ArrowUp', 'PageUp', 'Home'].includes(event.key) || (event.key === ' ' && event.shiftKey)) following = false;
  }
  function jumpToBottom() { following = true; anchor = undefined; follow(); }
  function reset() { following = true; anchor = undefined; previousTop = 0; showJump.value = false; follow(); }
  watch([viewport, content], ([element, body], _, cleanup) => {
    if (!element || !body) return;
    const observer = new ResizeObserver(follow);
    observer.observe(element);
    observer.observe(body);
    follow();
    cleanup(() => observer.disconnect());
  }, { flush: 'post' });
  onBeforeUnmount(() => cancelAnimationFrame(frame));
  return { showJump, onScroll, onWheel, onClick, onKeydown, jumpToBottom, reset, follow };
}
