import { computed, ref, watch } from 'vue';
import type { PermissionMode } from '@/stores/zelos';

// Remember execution permission separately from the effective read-only policy.
// Missing history deliberately returns to the default permission.
export function usePlanMode(scope: () => string, initial: () => PermissionMode | undefined) {
  const permission = ref<PermissionMode>('default');
  const previous = ref<'default' | 'full'>('default');
  const key = (value = scope()) => `zelos-plan-permission:${value}`;
  function remember(target = scope()) {
    try { sessionStorage.setItem(key(target), previous.value); } catch { /* Session storage can be unavailable. */ }
  }
  watch([scope, initial], () => {
    permission.value = initial() || 'default';
    let stored: string | null = null;
    try { stored = sessionStorage.getItem(key()); } catch { /* Use default permission. */ }
    previous.value = permission.value === 'full' || permission.value === 'plan' && stored === 'full' ? 'full' : 'default';
  }, { immediate: true });
  const planning = computed(() => permission.value === 'plan');
  const executionPermission = computed<PermissionMode>({
    get: () => planning.value ? previous.value : permission.value,
    set: value => {
      if (value === 'plan') return;
      previous.value = value;
      if (!planning.value) permission.value = value;
      remember();
    },
  });
  function toggle() {
    if (planning.value) permission.value = previous.value;
    else {
      previous.value = permission.value === 'full' ? 'full' : 'default';
      remember();
      permission.value = 'plan';
    }
  }
  return { permission, executionPermission, planning, toggle, remember };
}
