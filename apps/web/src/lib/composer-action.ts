export function isCoordinatingParent(task?: {
  status: string; coordination_id?: string | null; parent_task_id?: string | null;
  agent_state?: { phase?: string; question?: unknown };
} | null) {
  return !!task?.coordination_id && !task.parent_task_id && !task.agent_state?.question &&
    task.agent_state?.phase === 'coordinating' && ['waiting', 'queued'].includes(task.status);
}

export function composerAction(input: {
  text: string; running?: boolean; acceptsInput?: boolean; stopping?: boolean;
  submitting?: boolean; busy?: boolean; canSend: boolean; resourceLoading?: boolean;
}) {
  if (input.submitting) return { kind: 'send' as const, disabled: true, label: '正在发送' };
  if (input.stopping) return { kind: 'stop' as const, disabled: true, label: '正在暂停' };
  // Choose the action from the draft, never from temporary validation/loading
  // state: a send button must not turn into a stop button while it is clicked.
  if (input.running && (!input.acceptsInput || !input.text.trim()))
    return { kind: 'stop' as const, disabled: !!input.busy, label: '暂停执行' };
  return { kind: 'send' as const, disabled: !input.canSend || !!input.resourceLoading, label: input.running ? '发送补充' : '发送任务' };
}

export function isComposingKey(event: { isComposing?: boolean; keyCode?: number }, composing = false) {
  return composing || !!event.isComposing || event.keyCode === 229;
}
