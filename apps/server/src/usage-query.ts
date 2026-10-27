import { BadRequestException } from "@nestjs/common";
import { z } from "zod";

export type UsageFilter = {
  from: string | null;
  to: string | null;
  model?: string;
  provider?: string;
  offset: number;
  timezone: string;
};
const querySchema = z
  .object({
    from: z.string().datetime({ offset: true }).optional(),
    to: z.string().datetime({ offset: true }).optional(),
    all: z.enum(["true"]).optional(),
    model: z.string().max(500).optional(),
    provider: z.string().max(100).optional(),
    offset: z.coerce.number().int().min(0).max(1000000).default(0),
    timezone: z.string().max(100).default("UTC"),
  })
  .strict();
export function usageFilter(query: unknown, now = new Date()): UsageFilter {
  const parsed = querySchema.safeParse(query);
  if (!parsed.success)
    throw new BadRequestException("筛选条件无效，请检查模型、日期和页码");
  const value = parsed.data;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value.timezone });
  } catch {
    throw new BadRequestException("时区无效");
  }
  if (Boolean(value.from) !== Boolean(value.to) || (value.all && value.from))
    throw new BadRequestException("请选择完整的日期范围");
  if (value.from && value.to && Date.parse(value.from) >= Date.parse(value.to))
    throw new BadRequestException("结束日期不能早于开始日期");
  return {
    from: value.all
      ? null
      : value.from ||
        new Date(
          Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
        ).toISOString(),
    to: value.all ? null : value.to || now.toISOString(),
    model: value.model,
    provider: value.provider,
    offset: value.offset,
    timezone: value.timezone,
  };
}
export const usageWhere = `u.owner_id=$1 AND ($2::timestamptz IS NULL OR u.created >= $2::timestamptz) AND ($3::timestamptz IS NULL OR u.created < $3::timestamptz) AND ($4::text IS NULL OR u.model=$4) AND ($5::text IS NULL OR u.provider=$5)`;
export const usageParams = (owner: string, filter: UsageFilter) => [
  owner,
  filter.from,
  filter.to,
  filter.model ?? null,
  filter.provider ?? null,
];
