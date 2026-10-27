import { computed, ref, watch } from 'vue';
import type { PermissionMode } from '@/stores/zelos';

// Remember execution permission separately from the effective read-only policy.
// New conversations start with full access; saved conversation choices win.
export function usePlanMode(scope: () => string, initial: () => PermissionMode | undefined) {
  const permission = ref<PermissionMode>('full');
  const explicit = ref(false);
  const previous = ref<'default' | 'full'>('default');
  const key = (value = scope()) => `zelos-plan-permission:${value}`;
  function remember(target = scope()) {
    try { sessionStorage.setItem(key(target), previous.value); } catch { /* Session storage can be unavailable. */ }
  }
  watch([scope, initial], () => {
    permission.value = initial() || 'full';
    explicit.value=!!initial();
    let stored: string | null = null;
    try { stored = sessionStorage.getItem(key()); } catch { /* Use default permission. */ }
    previous.value = permission.value === 'full' || permission.value === 'plan' && stored === 'full' ? 'full' : 'default';
  }, { immediate: true });
  const planning = computed(() => permission.value === 'plan');
  const executionPermission = computed<PermissionMode>({
    get: () => planning.value ? previous.value : permission.value,
    set: value => {
      if (value === 'plan') return;
      explicit.value=true;
      previous.value = value;
      if (!planning.value) permission.value = value;
      remember();
    },
  });
  function toggle() {
    explicit.value=true;
    if (planning.value) permission.value = previous.value;
    else {
      previous.value = permission.value === 'full' ? 'full' : 'default';
      remember();
      permission.value = 'plan';
    }
  }
  return { permission, explicit, executionPermission, planning, toggle, remember };
}
