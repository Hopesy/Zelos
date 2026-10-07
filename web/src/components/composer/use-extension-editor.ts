import { nextTick, onScopeDispose, ref, watch, type Ref } from 'vue';
import { post } from '@/lib/api';
import { ExtensionEditorState, type EditorPatch } from '@/lib/extension-editor';

export function useExtensionEditor(options: { taskId: () => string | undefined; owner: () => string | undefined; text: Ref<string>; element: Ref<HTMLElement | undefined>; changed: () => void }) {
  let state = new ExtensionEditorState(crypto.randomUUID()), scope = 0, applying = false, pending: Promise<void> | undefined;
  let requested = false;
  let controller: AbortController | undefined, debounce: ReturnType<typeof setTimeout> | undefined;
  const conflict = ref(''), error = ref('');
  const readSelection = () => {
    const input = options.element.value?.querySelector('textarea');
    state.update(options.text.value, input?.selectionStart ?? options.text.value.length, input?.selectionEnd ?? options.text.value.length);
  };
  function flush(): Promise<void> {
    const task = options.taskId(), owner = options.owner(), current = scope;
    if (!task || !owner) return Promise.resolve();
    requested = true;
    if (pending) return pending;
    pending = (async () => {
      try {
        while (requested && current === scope) {
        requested = false; readSelection(); controller = new AbortController();
        const width=Math.max(24,Math.min(240,Math.floor((options.element.value?.clientWidth||720)/7.5)));
        const result = await post<{ edits: EditorPatch[] }>(`/tasks/${task}/extension-editor`, { ...state.snapshot(), width,active: document.hasFocus() && document.visibilityState !== 'hidden' }, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]) });
        if (current !== scope) return;
        readSelection(); let applied = false;
        for (const edit of result.edits) {
          const outcome = state.apply(edit);
          if (outcome === 'conflict') { conflict.value = edit.text; continue; }
          if (outcome !== 'applied') continue;
          applied = true;
        }
        if (applied) {
          const revision = state.revision;
          applying = true; options.text.value = state.text; applying = false;
          await nextTick(); if (current !== scope) return;
          if (state.revision === revision && options.text.value === state.text) {
            options.element.value?.querySelector('textarea')?.setSelectionRange(state.start, state.end);
            options.changed();
          }
          requested = true;
        }
        error.value = '';
        }
      } catch (failure) { if (current === scope) error.value = (failure as Error).message; }
      finally { if (current === scope) pending = undefined; }
    })();
    return pending;
  }
  const schedule = () => { clearTimeout(debounce); debounce = setTimeout(() => void flush(), 120); };
  watch(options.text, () => { if (!applying) { readSelection(); schedule(); } }, { flush: 'sync' });
  watch(() => [options.taskId(), options.owner()], () => {
    scope++; controller?.abort(); clearTimeout(debounce); pending = undefined; requested = false;
    state = new ExtensionEditorState(crypto.randomUUID()); conflict.value = ''; error.value = '';
    void nextTick(() => { readSelection(); void flush(); });
  }, { immediate: true });
  const timer = setInterval(() => { if (!pending && document.visibilityState !== 'hidden') void flush(); }, 1000);
  onScopeDispose(() => { scope++; controller?.abort(); clearInterval(timer); clearTimeout(debounce); });
  return { flush: async (required = false) => { const current = scope; await flush(); if (required && (current !== scope || error.value)) throw Error(error.value || '会话已切换，请重新发送'); }, conflict, error, selectionChanged: () => { if (!applying) { readSelection(); schedule(); } },
    useConflict: () => { options.text.value = conflict.value; conflict.value = ''; }, dismissConflict: () => { conflict.value = ''; } };
}
