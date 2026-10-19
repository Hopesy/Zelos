// A deliberately small projection: keep safe tool names and arguments, but
// omit command output, message text and reasoning.
// Read existing events so reopened tasks retain their process history as well.
export const subtaskActivityWhere = `(type IN ('tool_prepare','tool_start','tool_end','agent_activity')
  OR (type IN ('message_frame','message_patch') AND data->>'role'='assistant'
    AND data->'blocks'->-1->>'type' IN ('thinking','text'))
  OR (type='execution' AND data->>'phase' IN ('preparing','retrying','compacting','verifying','coordinating')))`;

export const subtaskActivityJson = `jsonb_strip_nulls(jsonb_build_object(
  'id',id::text,'type',type,'created',created,
  'callId',CASE WHEN type IN ('tool_prepare','tool_start','tool_end') THEN data->>'id' END,
  'runId',data->>'runId','name',data->>'name','label',data->>'label',
  'args',CASE WHEN type IN ('tool_prepare','tool_start','tool_end') THEN data->'args' END,
  'error',CASE WHEN type='tool_end' THEN data->'error' END,
  'messageId',CASE WHEN type IN ('message_frame','message_patch','agent_activity') THEN data->>'id' END,
  'kind',CASE WHEN type='agent_activity' THEN data->>'kind' ELSE data->'blocks'->-1->>'type' END,'block',data->'blocks'->-1->'index',
  'phase',data->>'phase','final',data->'final'))`;
