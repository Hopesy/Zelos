/** Project accepted inputs and their revisions without rewriting the audit log.
 * The task id is always SQL parameter $1. Cancelled inputs never enter context. */
export const inputStateSql = `SELECT i.id,i.data,
 (SELECT min(a.id) FROM events a WHERE a.task_id=$1 AND a.type='agent_input' AND a.data->>'key'=i.data->>'key') AS accepted_id,
 EXISTS(SELECT 1 FROM events d WHERE d.task_id=$1 AND d.type='input_delivered' AND d.data->>'key'=i.data->>'key') AS delivered,
 EXISTS(SELECT 1 FROM events c WHERE c.task_id=$1 AND c.type='input_cancelled' AND c.data->>'key'=i.data->>'key') AS cancelled
 FROM (SELECT DISTINCT ON(data->>'key') id,data FROM events WHERE task_id=$1 AND type IN ('agent_input','input_updated') ORDER BY data->>'key',id DESC) i`;
export const pendingInputSql = `SELECT * FROM (${inputStateSql}) current_inputs WHERE NOT delivered AND NOT cancelled ORDER BY accepted_id`;
/** nextTurn context waits for a real user prompt, like Pi's native queue. */
export const runnableInputSql = `SELECT * FROM (${pendingInputSql}) pending WHERE NOT (COALESCE(data #>> '{native,kind}','')='custom' AND COALESCE(data #>> '{native,options,deliverAs}','')='nextTurn')`;
