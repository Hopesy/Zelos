import { Controller, Get, Inject, Req, Query } from "@nestjs/common";
import type { Request } from "./auth.js";
import { UsageService } from "./usage.js";
import { usageFilter } from "./usage-query.js";

@Controller("api")
export class UsageController {
  constructor(
    @Inject(UsageService) private usage: UsageService,
  ) {}
  @Get("usage") summary(@Req() req: Request, @Query() query: unknown) {
    return this.usage.summary(req.user.id, usageFilter(query));
  }
  @Get("usage/records") records(@Req() req: Request, @Query() query: unknown) {
    return this.usage.records(req.user.id, usageFilter(query));
  }
}
