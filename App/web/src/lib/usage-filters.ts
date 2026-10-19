export type UsagePeriod = "today" | "7d" | "30d" | "month" | "all" | "custom";
export const localDate = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
function parseDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw Error("请选择开始和结束日期");
  const [year, month, day] = value.split("-").map(Number),
    date = new Date(year!, month! - 1, day!);
  if (localDate(date) !== value) throw Error("请选择有效日期");
  return date;
}
export function usageDateQuery(
  period: UsagePeriod,
  from: string,
  to: string,
  now = new Date(),
) {
  const query = new URLSearchParams();
  if (period === "all") {
    query.set("all", "true");
    return query;
  }
  let start = new Date(now.getFullYear(), now.getMonth(), now.getDate()),
    end = new Date(start);
  if (period === "custom") {
    start = parseDate(from);
    end = parseDate(to);
    if (start > end) throw Error("结束日期不能早于开始日期");
  } else if (period === "month") start.setDate(1);
  else if (period === "7d") start.setDate(start.getDate() - 6);
  else if (period === "30d") start.setDate(start.getDate() - 29);
  end.setDate(end.getDate() + 1);
  query.set("from", start.toISOString());
  query.set("to", end.toISOString());
  return query;
}
export const usageModelKey = (value: { model: string; provider: string }) =>
  JSON.stringify([value.model, value.provider]);
export const usageProviderLabel = (value: string) =>
  ({
    "openai-completions": "OpenAI 兼容",
    "openai-responses": "OpenAI Responses",
    anthropic: "Anthropic",
    "anthropic-messages": "Anthropic",
  })[value] ||
  value ||
  "历史记录";
