import type { Database } from './database.js';
import { taskTreeSql } from './task-tree.js';

/** Cumulative, persisted usage for this session's root and descendant tasks. */
export async function taskTreeUsage(db: Database, owner: string, task: string) {
  const rows = await db.rows(`${taskTreeSql} SELECT u.model,u.provider,count(*)::int AS calls,
    sum(input_tokens)::text AS input_tokens,sum(output_tokens)::text AS output_tokens,
    sum(cache_read_tokens)::text AS cache_read_tokens,sum(cache_write_tokens)::text AS cache_write_tokens,
    sum(estimated_cost_usd)::text AS estimated_cost_usd,
    count(*) FILTER(WHERE estimated_cost_usd IS NULL)::int AS unpriced_calls,
    count(*) FILTER(WHERE cache_read_tokens IS NULL)::int AS unknown_cache_calls
    FROM usage_entries u JOIN scope s ON s.id=u.resource_id WHERE u.owner_id=$1 AND u.kind='tokens'
    GROUP BY u.model,u.provider ORDER BY u.model,u.provider`, [owner, task]);
  return usageSummary('session_total',rows);
}

function usageSummary(scope:'session_total'|'turn',rows:Record<string,any>[]) {
  const summarize = (items: typeof rows) => {
    const sum = (key: string) => items.reduce((total, row) => total + Number(row[key] || 0), 0);
    const input = sum('input_tokens'), read = sum('cache_read_tokens'), write = sum('cache_write_tokens');
    return { calls: sum('calls'), input_tokens: input, output_tokens: sum('output_tokens'),
      cache_read_tokens: read, cache_write_tokens: write, input_total_tokens: input + read + write,
      cache_hit_rate: input + read + write && !sum('unknown_cache_calls') ? read / (input + read + write) : null,
      estimated_cost_usd: items.some(row => row.estimated_cost_usd != null) ? sum('estimated_cost_usd') : null,
      unpriced_calls: sum('unpriced_calls'),
      unknown_cache_calls: sum('unknown_cache_calls') };
  };
  return { scope, ...summarize(rows), models: rows.map(row => ({model: row.model, provider: row.provider, ...summarize([row])})) };
}

type Usage = ReturnType<typeof usageSummary>;
/** The CLI holds the session lease across both snapshots. Recompute ratios and
 * pricing availability from the delta, including turns with no model calls. */
export function turnUsage(total:Usage, before?:Usage) {
  const rows=total.models.map(row=>{
    const prior=before?.models.find(m=>m.provider===row.provider && m.model===row.model);
    if(!prior)return row;
    const delta={...row};
    for(const key of ['calls','input_tokens','output_tokens','cache_read_tokens','cache_write_tokens','unpriced_calls','unknown_cache_calls'] as const)
      delta[key]-=prior[key];
    delta.estimated_cost_usd=delta.calls===delta.unpriced_calls?null:(row.estimated_cost_usd??0)-(prior.estimated_cost_usd??0);
    return delta;
  });
  return usageSummary('turn',rows.filter(row=>row.calls>0));
}
