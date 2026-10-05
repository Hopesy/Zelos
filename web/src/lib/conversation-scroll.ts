import { onBeforeUnmount, ref, watch, type Ref } from 'vue';

/** Follow rendered content, including delayed Markdown and expanded tool output. */
export function useConversationScroll(viewport: Ref<HTMLElement | null>, content: Ref<HTMLElement | null>) {
  const showJump = ref(false);
  let following = true, previousTop = 0, frame = 0;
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
      }
      update();
    });
  }
  function onScroll() {
    const top = viewport.value?.scrollTop || 0;
    if (top < previousTop - 1) following = false;
    if (distance() <= 20) following = true;
    previousTop = top;
    update();
  }
  function onWheel(event: WheelEvent) { if (event.deltaY < 0) following = false; }
  function onClick(event: MouseEvent) {
    // Run in capture phase, before <details> or a tool row changes its height.
    // Inspecting an earlier part of a reply is an explicit reading action.
    if ((event.target as Element)?.closest?.('summary, button[aria-expanded]')) {
      following = false;
      follow();
    }
  }
  function onKeydown(event: KeyboardEvent) {
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes((event.target as HTMLElement)?.tagName)) return;
    if (['ArrowUp', 'PageUp', 'Home'].includes(event.key) || (event.key === ' ' && event.shiftKey)) following = false;
  }
  function jumpToBottom() { following = true; follow(); }
  function reset() { following = true; previousTop = 0; showJump.value = false; follow(); }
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
