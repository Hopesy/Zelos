import { ref, shallowRef } from "vue";
import { api } from "./api.ts";

// Account, file version, page and preview mode changes share the same lifetime.
// A late response must never repaint a newer selection.
export function createPreviewRequest<T>() {
  const value = shallowRef<T | null>(null), busy = ref(false), error = ref("");
  let epoch = 0, controller: AbortController | undefined;
  function reset() { epoch++; controller?.abort(); controller = undefined; value.value = null; busy.value = false; error.value = ""; }
  async function load(path: string) {
    reset(); const current = epoch; controller = new AbortController(); busy.value = true;
    try {
      const result = await api<T>(path, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(125000)]) });
      if (current === epoch) value.value = result;
    } catch (cause) { if (current === epoch) error.value = (cause as Error).message; }
    finally { if (current === epoch) busy.value = false; }
  }
  return { value, busy, error, load, reset };
}
