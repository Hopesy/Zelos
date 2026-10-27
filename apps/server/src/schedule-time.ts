import { BadRequestException } from "@nestjs/common";
import { CronExpressionParser } from "cron-parser";
export interface ScheduleTiming {
  frequency: "单次" | "每天" | "工作日" | "每周" | "每月";
  time: string;
  date?: string;
  timezone: string;
  weekdays?: number[];
  monthDay?: number;
}
export function scheduleTiming(value: ScheduleTiming, now = new Date()) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value.timezone });
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value.time)) throw Error();
    const [hour, minute] = value.time.split(":").map(Number);
    if (value.frequency === "单次") {
      if (!value.date || !/^\d{4}-\d{2}-\d{2}$/.test(value.date)) throw Error();
      const [year, month, day] = value.date.split("-").map(Number);
      const next = CronExpressionParser.parse(
        `${minute} ${hour} ${day} ${month} *`,
        {
          tz: value.timezone,
          currentDate: new Date(Date.UTC(year!, month! - 1, day! - 2)),
        },
      )
        .next()
        .toDate();
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: value.timezone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).formatToParts(next);
      const part = (name: string) => parts.find((p) => p.type === name)?.value;
      if (
        `${part("year")}-${part("month")}-${part("day")}` !== value.date ||
        `${part("hour")}:${part("minute")}` !== value.time ||
        next <= now
      )
        throw Error();
      return { cron: null, next, occurrences: [next] };
    }
    const days = [...new Set(value.weekdays ?? [1])].sort((a, b) => a - b);
    if (
      value.frequency === "每周" &&
      (!days.length || days.some((d) => !Number.isInteger(d) || d < 0 || d > 6))
    )
      throw Error();
    const monthDay = value.monthDay ?? 1;
    if (
      value.frequency === "每月" &&
      (!Number.isInteger(monthDay) || monthDay < 1 || monthDay > 31)
    )
      throw Error();
    const dayOfWeek =
      value.frequency === "每周"
        ? days.join(",")
        : value.frequency === "工作日"
          ? "1-5"
          : "*";
    const cron = `${minute} ${hour} ${value.frequency === "每月" ? monthDay : "*"} * ${dayOfWeek}`;
    const expression = CronExpressionParser.parse(cron, {
      tz: value.timezone,
      currentDate: now,
    });
    const occurrences = Array.from({ length: 5 }, () =>
      expression.next().toDate(),
    );
    return { cron, next: occurrences[0]!, occurrences };
  } catch {
    throw new BadRequestException(
      "请检查日期、时间、时区及重复规则；单次时间必须在未来，且不能位于夏令时跳过的时段",
    );
  }
}
