import {
  Controller,
  Get,
  Post,
  Param,
  Query,
  Body,
  Req,
  Inject,
} from "@nestjs/common";
import { z } from "zod";
import type { Request } from "./auth.js";
import { MemorySuggestionsService } from "./memory-suggestions.js";
import { valid } from "./extensions-api.js";
@Controller("api/memory-suggestions")
export class MemorySuggestionsController {
  constructor(
    @Inject(MemorySuggestionsService)
    private suggestions: MemorySuggestionsService,
  ) {}
  @Get() list(@Req() req: Request, @Query("taskId") taskId?: string) {
    if (taskId) valid(z.uuid(), taskId);
    return this.suggestions.list(req.user.id, taskId);
  }
  @Post(":id/accept") accept(
    @Req() req: Request,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.suggestions.accept(
      req.user.id,
      id,
      valid(
        z.object({
          content: z.string().trim().min(1).max(500),
          projectId: z.uuid().nullable().optional(),
        }),
        body,
      ),
    );
  }
  @Post(":id/dismiss") dismiss(@Req() req: Request, @Param("id") id: string) {
    return this.suggestions.dismiss(req.user.id, id);
  }
}
