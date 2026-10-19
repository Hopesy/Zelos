import {
  Controller,
  Get,
  Post,
  Query,
  Req,
  Param,
  Inject,
  BadRequestException,
  Body,
} from "@nestjs/common";
import { z } from "zod";
import type { Request } from "./auth.js";
import { ActivityService } from "./activity.js";
const page = z.coerce.number().int().min(0).max(10000).default(0);
function parse<T>(schema: z.ZodType<T>, value: unknown) {
  const result = schema.safeParse(value);
  if (!result.success) throw new BadRequestException("检索参数无效");
  return result.data;
}
@Controller("api")
export class ActivityController {
  constructor(@Inject(ActivityService) private activity: ActivityService) {}
  @Get("search") search(@Req() req: Request, @Query() query: unknown) {
    const value = parse(
      z.object({
        q: z.string().trim().min(1).max(200),
        type: z.enum(["全部", "任务", "空间", "产物"]).default("全部"),
        offset: page,
      }),
      query,
    );
    return this.activity.search(req.user.id, value.q, value.type, value.offset);
  }
  @Get("notifications") notifications(
    @Req() req: Request,
    @Query() query: unknown,
  ) {
    const value = parse(
      z.object({
        unread: z.enum(["true", "false"]).default("false"),
        offset: page,
        before: z.string().datetime({ offset: true }).optional(),
        beforeId: z.uuid().optional(),
      }),
      query,
    );
    return this.activity.notifications(
      req.user.id,
      value.unread === "true",
      value.offset,
      value.before && value.beforeId
        ? { created: value.before, id: value.beforeId }
        : undefined,
    );
  }
  @Get("notifications/sync") sync(@Req() req: Request) {
    return this.activity.sync(req.user.id);
  }
  @Post("notifications/claim") claim(
    @Req() req: Request,
    @Body() body: unknown,
  ) {
    const value = parse(
      z.object({ ids: z.array(z.uuid()).min(1).max(100) }),
      body,
    );
    return this.activity.claim(req.user.id, value.ids);
  }
  @Post("notifications/read") readMany(
    @Req() req: Request,
    @Body() body: unknown,
  ) {
    const value = parse(
      z.object({ ids: z.array(z.uuid()).min(1).max(100) }),
      body,
    );
    return this.activity.readMany(req.user.id, value.ids);
  }
  @Post("notifications/read-all") all(@Req() req: Request) {
    return this.activity.markRead(req.user.id);
  }
  @Post("notifications/:id/read") read(
    @Req() req: Request,
    @Param("id") id: string,
  ) {
    return this.activity.markRead(req.user.id, id);
  }
}
