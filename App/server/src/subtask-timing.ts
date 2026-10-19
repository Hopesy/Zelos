// Correlated with the outer tasks row. Reconstruct execution intervals from
// durable events, without changing a running task or loading message bodies.
// A live permission/extension question can pause work while status is running.
export const subtaskExecutionTimingSql = `WITH transitions AS (
  SELECT id,created,
    CASE WHEN type='state' THEN data->>'status'='running' END AS running,
    CASE
      WHEN type='execution' THEN COALESCE(data->'question'<>'null'::jsonb,false)
        OR COALESCE(data->>'phase' IN ('waiting','coordinating','halted','interrupted','completed','blocked','cancelled'),false)
      WHEN type='question' THEN true
      ELSE false
    END AS paused
  FROM events WHERE task_id=tasks.id AND (
    type IN ('state','question','question_answer','question_dismissed')
    OR (type='execution' AND data->>'runId' IS NOT NULL))
), grouped AS (
  SELECT *,count(running) OVER (ORDER BY id) AS state_group FROM transitions
), intervals AS (
  SELECT id,created,lead(created) OVER (ORDER BY id) AS ended,
    COALESCE(bool_or(running) OVER (PARTITION BY state_group),false) AND NOT paused AS executing
  FROM grouped
)
SELECT jsonb_build_object(
  'elapsedMs',COALESCE(sum(GREATEST(0,extract(epoch FROM (ended-created))*1000))
    FILTER (WHERE executing AND ended IS NOT NULL),0),
  'runningSince',max(extract(epoch FROM created)*1000) FILTER (
    WHERE executing AND ended IS NULL AND tasks.status='running'
      AND COALESCE(tasks.agent_state->'question'='null'::jsonb,true)
      AND COALESCE(tasks.agent_state->>'phase' NOT IN ('waiting','coordinating','halted','interrupted','completed','blocked','cancelled'),true)
  )
) FROM intervals`;
