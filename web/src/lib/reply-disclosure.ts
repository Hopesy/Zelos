import { computed, inject, provide, reactive, ref, type InjectionKey } from 'vue';

// Owned by the reply, so changing projection (live → history) never discards
// the reader's open rows or selected tabs. IDs include the run and call ID.
const disclosureKey: InjectionKey<Map<string, unknown>> = Symbol('reply-disclosure');
export function provideReplyDisclosure() { provide(disclosureKey, reactive(new Map<string, unknown>())); }
export function useReplyPreference<T>(key: () => string, initial: T) {
  const state = inject(disclosureKey, undefined);
  const local = ref(initial);
  return computed<T>({
    get: () => state?.has(key()) ? state.get(key()) as T : local.value as T,
    set: value => { if (state) state.set(key(), value); else local.value = value; },
  });
}
