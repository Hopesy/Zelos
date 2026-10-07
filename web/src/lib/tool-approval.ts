import type { InjectionKey, Ref } from 'vue';
export const toolApprovalContext: InjectionKey<{
  taskId: Ref<string>;
  readOnly: Ref<boolean>;
  subtaskReadOnly?: Ref<boolean>;
  answered: () => void;
}> = Symbol('toolApprovalContext');
