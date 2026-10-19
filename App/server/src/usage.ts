import { Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { Database, type Sql } from "./database.js";
import { usageCost, usageCount, type ModelPricing } from './model-pricing.js';
import {
  usageFilter,
  usageWhere,
  usageParams,
  type UsageFilter,
} from "./usage-query.js";
@Injectable()
export class UsageService {
  constructor(@Inject(Database) private db: Database) {}
  async recordedIds(owner:string,task:string){
    return new Set((await this.db.rows<{id:string}>('SELECT id FROM usage_entries WHERE owner_id=$1 AND resource_id=$2',[owner,task])).map(row=>row.id));
  }
  async record(
    owner: string,
    id: string,
    usage: any,
    options?: { sql?: Sql; id?: string; model?: string; provider?: string; pricing?: ModelPricing; purpose?: string; created?:string },
  ) {
    const count = usageCount, pricing = options?.pricing || usage.pricing, cost = usageCost(usage, pricing);
    // A custom compaction may return the exact usage of a plugin model call
    // already billed by the host. Validate ownership and counts before treating
    // its provenance as a reference, never accept a bare client supplied ID.
    if(typeof usage.zelosBillingId==='string'){
      const previous=(await (options?.sql||this.db).query(`SELECT id FROM usage_entries WHERE id=$1 AND owner_id=$2 AND resource_id=$3
        AND input_tokens=$4 AND output_tokens=$5 AND cache_read_tokens=$6 AND cache_write_tokens=$7`,[usage.zelosBillingId,owner,id,count(usage.input),count(usage.output),count(usage.cacheRead),count(usage.cacheWrite)])).rows[0];
      if(previous)return;
    }
    await (options?.sql || this.db).query(
      "INSERT INTO usage_entries(id,owner_id,resource_id,kind,input_tokens,output_tokens,cache_tokens,model,provider,cache_read_tokens,cache_write_tokens,estimated_cost_usd,pricing,purpose,created) VALUES($1,$2,$3,'tokens',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,COALESCE($14::timestamptz,now())) ON CONFLICT(id) DO NOTHING",
      [
        options?.id || randomUUID(),
        owner,
        id,
        count(usage.input),
        count(usage.output),
        count(usage.cacheRead) + count(usage.cacheWrite),
        String(options?.model ?? usage.model ?? "").slice(0, 500),
        String(options?.provider ?? usage.provider ?? "").slice(0, 100),
        count(usage.cacheRead),
        count(usage.cacheWrite),
        cost, cost === null ? null : JSON.stringify(pricing), options?.purpose || usage.purpose || 'response',options?.created||null,
      ],
    );
  }
  async summary(owner: string, filter: UsageFilter = usageFilter({})) {
    const data = await this.db.one(
      `SELECT count(*) FILTER(WHERE kind='tokens')::int AS calls,COALESCE(sum(input_tokens),0)::text AS input_tokens,COALESCE(sum(output_tokens),0)::text AS output_tokens,COALESCE(sum(cache_tokens),0)::text AS cache_tokens,
        COALESCE(sum(cache_read_tokens),0)::text AS cache_read_tokens,COALESCE(sum(cache_write_tokens),0)::text AS cache_write_tokens,
        COALESCE(sum(cache_tokens) FILTER(WHERE cache_read_tokens IS NULL),0)::text AS cache_unknown_tokens,
        count(*) FILTER(WHERE kind='tokens' AND cache_read_tokens IS NULL)::int AS legacy_cache_calls,
        COALESCE(sum(input_tokens) FILTER(WHERE cache_read_tokens IS NOT NULL),0)::text AS known_input_tokens,
        sum(estimated_cost_usd)::text AS estimated_cost_usd, count(*) FILTER(WHERE estimated_cost_usd IS NULL)::int AS unpriced_calls,
        count(*) FILTER(WHERE purpose='cache_warm')::int AS warming_calls,
        min(created) FILTER(WHERE kind='tokens') AS first_call,max(created) FILTER(WHERE kind='tokens') AS last_call
        FROM usage_entries u WHERE ${usageWhere} AND kind='tokens'`,
      usageParams(owner, filter),
    );
    const [models, breakdown] = await Promise.all([
      this.db.rows(
        "SELECT DISTINCT model,provider FROM usage_entries WHERE owner_id=$1 AND kind='tokens' ORDER BY model,provider",
        [owner],
      ),
      this.db.rows(
        `SELECT model,provider,count(*)::int AS calls,sum(input_tokens)::text AS input_tokens,sum(output_tokens)::text AS output_tokens,sum(cache_tokens)::text AS cache_tokens,COALESCE(sum(input_tokens+output_tokens+cache_tokens),0)::text AS total_tokens,sum(estimated_cost_usd)::text AS estimated_cost_usd,count(*) FILTER(WHERE estimated_cost_usd IS NULL)::int AS unpriced_calls FROM usage_entries u WHERE ${usageWhere} AND kind='tokens' GROUP BY model,provider ORDER BY sum(input_tokens+output_tokens+cache_tokens) DESC,model,provider`,
        usageParams(owner, filter),
      ),
    ]);
    const start = filter.from || data.first_call || new Date().toISOString();
    const end =
      filter.to ||
      new Date(new Date(data.last_call || start).getTime() + 1).toISOString();
    const days = (Date.parse(end) - new Date(start).getTime()) / 86400000;
    const bucket =
      days <= 2
        ? "hour"
        : days <= 120
          ? "day"
          : days <= 730
            ? "week"
            : days <= 3653
              ? "month"
              : "year";
    const trend = await this.db.rows(
      `WITH series AS (
        SELECT generate_series(date_trunc($7::text,$8::timestamptz AT TIME ZONE $6::text),date_trunc($7::text,($9::timestamptz-interval '1 microsecond') AT TIME ZONE $6::text),('1 ' || $7)::interval) AS bucket
      ), totals AS (
        SELECT date_trunc($7::text,created AT TIME ZONE $6::text) AS bucket,sum(input_tokens)::text AS input_tokens,sum(output_tokens)::text AS output_tokens,sum(cache_tokens)::text AS cache_tokens,count(*)::int AS calls
        FROM usage_entries u WHERE ${usageWhere} AND kind='tokens' GROUP BY 1
      ) SELECT to_char(series.bucket,'YYYY-MM-DD"T"HH24:MI:SS') AS bucket,COALESCE(input_tokens,'0') AS input_tokens,COALESCE(output_tokens,'0') AS output_tokens,COALESCE(cache_tokens,'0') AS cache_tokens,COALESCE(calls,0) AS calls FROM series LEFT JOIN totals USING(bucket) ORDER BY series.bucket`,
      [...usageParams(owner, filter), filter.timezone, bucket, start, end],
    );
    return {
      month: new Date().toISOString().slice(0, 7),
      timezone: "UTC",
      ...data,
      billing: "bring-your-own-provider",
      from: filter.from,
      to: filter.to,
      models,
      breakdown,
      trend,
      bucket,
    };
  }
  async records(owner: string, filter: UsageFilter) {
    const items = await this.db.rows(
      `SELECT u.id,u.model,u.provider,u.input_tokens::text,u.output_tokens::text,u.cache_tokens::text,u.cache_read_tokens::text,u.cache_write_tokens::text,u.estimated_cost_usd::text,u.pricing->>'source' AS price_source,u.purpose,u.created FROM usage_entries u WHERE ${usageWhere} AND u.kind='tokens' ORDER BY u.created DESC,u.id DESC LIMIT 11 OFFSET $6`,
      [...usageParams(owner, filter), filter.offset],
    );
    return { items: items.slice(0, 10), hasMore: items.length > 10 };
  }
}
