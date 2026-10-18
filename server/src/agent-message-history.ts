import type { Sql } from './database.js';

export type AgentMessageQuery = { before?: string; limit?: number; questionsOnly?: boolean; unresolvedOnly?: boolean };

/** Both inbox and outbox are scoped to this participant, never sibling messages.
 * Keyset pagination stays stable when new messages arrive during a long run. */
export async function agentMessageHistory(db: Sql, owner: string, taskId: string, query: AgentMessageQuery = {}) {
  const limit = query.limit ?? 20;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw Error('消息每页数量需要 1–100');
  const task = (await db.query('SELECT coordination_id FROM tasks WHERE id=$1 AND owner_id=$2', [taskId, owner])).rows[0];
  if (!task) throw Error('任务不存在');
  if (!task.coordination_id) return { messages: [], nextCursor: null, total: 0 };
  const scope = `m.coordination_id=$2 AND (m.sender_id=$1 OR m.recipient_id=$1)`;
  if (query.before && !(await db.query(`SELECT id FROM agent_messages m WHERE ${scope} AND m.id=$3`, [taskId, task.coordination_id, query.before])).rows.length)
    throw Error('消息游标不属于当前会话');
  const selected = `SELECT m.id,m.sender_id,m.recipient_id,m.kind,m.content,m.request_id,m.created,m.processed_at,m.invalidated_at,
    EXISTS(SELECT 1 FROM events e WHERE e.task_id=m.recipient_id AND e.type='input_delivered' AND e.data->>'key'=m.id) AS injected,
    (SELECT min(e.created) FROM events e WHERE e.task_id=m.recipient_id AND e.type='input_delivered' AND e.data->>'key'=m.id) AS injected_at,
    (SELECT e.data->>'wakeReason' FROM events e WHERE e.task_id=m.recipient_id AND e.type='state' AND e.data->>'messageId'=m.id ORDER BY e.id LIMIT 1) AS wake_reason,
    answer.id AS answer_id,answer.content AS answer,answer.created AS answered_at,answer.processed_at AS answer_processed_at,
    CASE WHEN m.kind<>'question' THEN NULL
      WHEN answer.processed_at IS NOT NULL THEN 'processed'
      WHEN answer.id IS NOT NULL THEN 'answered'
      WHEN m.invalidated_at IS NOT NULL OR sender.stop_requested_at IS NOT NULL OR recipient.stop_requested_at IS NOT NULL
        OR sender.status IN ('completed','failed','blocked','cancelled','interrupted')
        OR recipient.status IN ('completed','failed','blocked','cancelled','interrupted') THEN 'invalidated'
      ELSE 'awaiting_answer' END AS question_status
    FROM agent_messages m JOIN tasks sender ON sender.id=m.sender_id JOIN tasks recipient ON recipient.id=m.recipient_id
    LEFT JOIN LATERAL (SELECT id,content,created,processed_at FROM agent_messages a WHERE a.request_id=m.id AND a.kind='answer'
      ORDER BY created,id LIMIT 1) answer ON true WHERE ${scope}`;
  const filter = `($3=false OR kind='question') AND ($4=false OR question_status='awaiting_answer')`;
  const params = [taskId, task.coordination_id, !!(query.questionsOnly || query.unresolvedOnly), !!query.unresolvedOnly];
  const total = (await db.query(`SELECT count(*) AS total FROM (${selected}) messages WHERE ${filter}`, params)).rows[0].total;
  const rows = (await db.query(`SELECT * FROM (${selected}) messages WHERE ${filter}
    AND ($5::text IS NULL OR (created,id)<(SELECT created,id FROM agent_messages WHERE id=$5))
    ORDER BY created DESC,id DESC LIMIT $6`, [...params, query.before || null, limit + 1])).rows;
  const messages = rows.slice(0, limit);
  return { messages, nextCursor: rows.length > limit ? messages.at(-1)!.id : null, total: Number(total) };
}

export async function invalidateAgentQuestions(tx: Sql, taskId: string) {
  await tx.query(`UPDATE agent_messages m SET invalidated_at=COALESCE(invalidated_at,now())
    WHERE kind='question' AND (sender_id=$1 OR recipient_id=$1)
    AND NOT EXISTS(SELECT 1 FROM agent_messages a WHERE a.request_id=m.id AND a.kind='answer')`, [taskId]);
}
