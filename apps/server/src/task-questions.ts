// An interrupted task may still own a durable question after a restart.
// Task projections and cancellation must agree on which questions are live.
const states = ['running', 'waiting', 'interrupted'];

export function hasOpenQuestion(task: { status: string; stop_requested_at?: unknown; agent_state?: any }) {
  return !task.stop_requested_at && states.includes(task.status) && !!task.agent_state?.question?.id;
}

const open = (alias: 't' | 'c') => `${alias}.stop_requested_at IS NULL
  AND ${alias}.status IN ('${states.join("','")}')
  AND COALESCE(${alias}.agent_state->'question'->>'id','')<>''`;

// The enclosing task query uses alias t. Only the current attempt contributes.
export const ownQuestionSql = open('t');
export const childQuestionSql = `EXISTS(SELECT 1 FROM tasks c
  WHERE c.parent_task_id=t.id AND c.coordination_id=t.coordination_id AND ${open('c')}
    AND NOT EXISTS(SELECT 1 FROM tasks r WHERE r.coordination_id=c.coordination_id AND r.subtask_spec->>'retryOf'=c.id))`;
