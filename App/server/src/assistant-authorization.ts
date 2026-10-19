import type { Sql } from "./database.js";
import { pendingInputSql } from "./agent-input-state.js";

/** Call inside the account security transaction, before publishing a runtime
 * notification. A process crash or failed listener cannot preserve old grants. */
export async function revokeAssistantAuthorization(tx: Sql, owner: string) {
  await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
  const assistant = (
    await tx.query(
      `UPDATE assistants SET state='disabled',version=version+1,
    authorization_version=authorization_version+1,updated=now() WHERE owner_id=$1 AND state<>'disabled' RETURNING *`,
      [owner],
    )
  ).rows[0];
  if (!assistant) return;
  await tx.query('UPDATE assistant_followups SET enabled=false WHERE assistant_id=$1',[assistant.id]);
  await tx.query("UPDATE assistant_subscriptions SET enabled=false,secret='' WHERE assistant_id=$1",[assistant.id]);
  await tx.query("UPDATE assistant_browsers SET mode='human',lease_id=NULL,task_id=NULL,version=version+1,observation_required=true WHERE assistant_id=$1",[assistant.id]);
  await tx.query(
    "UPDATE tasks SET permission_mode='default' WHERE assistant_id=$1",
    [assistant.id],
  );
  await tx.query(
    "UPDATE assistant_wakeups SET state='cancelled' WHERE assistant_id=$1 AND state='scheduled'",
    [assistant.id],
  );
  await tx.query(
    "UPDATE assistant_events SET state='discarded' WHERE assistant_id=$1 AND state='pending'",
    [assistant.id],
  );
  await tx.query(
    "DELETE FROM task_tool_permissions WHERE task_id IN (SELECT id FROM tasks WHERE assistant_id=$1)",
    [assistant.id],
  );
  for (const task of (
    await tx.query("SELECT id FROM tasks WHERE assistant_id=$1", [assistant.id])
  ).rows) {
    for (const input of (await tx.query(pendingInputSql, [task.id])).rows)
      await tx.query(
        "INSERT INTO events(task_id,type,data) VALUES($1,'input_cancelled',$2)",
        [
          task.id,
          JSON.stringify({
            ...input.data,
            reason: "assistant-authorization-revoked",
          }),
        ],
      );
  }
}
