import { computed, inject, provide, reactive, ref, type InjectionKey } from 'vue';

// Owned by the reply. Result caches survive layout changes; disclosure state
// can be reset independently when opening the completed execution history.
const disclosureKey: InjectionKey<Map<string, unknown>> = Symbol('reply-disclosure');
export function provideReplyDisclosure() {
  const state = reactive(new Map<string, unknown>());
  provide(disclosureKey, state);
  return {
    collapse() {
      for (const key of state.keys()) {
        if (/^(tool|group|reasoning):/.test(key)) state.set(key, false);
      }
    },
  };
}
export function useReplyPreference<T>(key: () => string, initial: T) {
  const state = inject(disclosureKey, undefined);
  const local = ref(initial);
  return computed<T>({
    get: () => state?.has(key()) ? state.get(key()) as T : local.value as T,
    set: value => { if (state) state.set(key(), value); else local.value = value; },
  });
}
