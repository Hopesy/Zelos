import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Req,
  Body,
  Param,
  Inject,
} from "@nestjs/common";
import { z } from "zod";
import type { Request } from "./auth.js";
import { TeamsService } from "./teams.js";
import { Database } from "./database.js";
import { UsageService } from "./usage.js";
import { valid } from "./extensions-api.js";
const name = z.object({ name: z.string().trim().min(1).max(80) }),
  role = z.enum(["admin", "member", "viewer"]);
@Controller("api")
export class TeamsController {
  constructor(
    @Inject(TeamsService) private teams: TeamsService,
    @Inject(Database) private db: Database,
    @Inject(UsageService) private usage: UsageService,
  ) {}
  @Get("usage") usageSummary(@Req() r: Request) {
    return this.usage.summary(r.user.id);
  }
  @Get("teams") list(@Req() r: Request) {
    return this.teams.list(r.user.id);
  }
  @Post("teams") create(@Req() r: Request, @Body() b: unknown) {
    return this.teams.create(r.user.id, valid(name, b).name);
  }
  @Get("teams/:id") detail(@Req() r: Request, @Param("id") id: string) {
    return this.teams.detail(r.user.id, id);
  }
  @Patch("teams/:id") rename(
    @Req() r: Request,
    @Param("id") id: string,
    @Body() b: unknown,
  ) {
    return this.teams.rename(r.user.id, id, valid(name, b).name);
  }
  @Delete("teams/:id") remove(@Req() r: Request, @Param("id") id: string) {
    return this.teams.remove(r.user.id, id);
  }
  @Post("teams/:id/invites") invite(
    @Req() r: Request,
    @Param("id") id: string,
    @Body() b: unknown,
  ) {
    const v = valid(
      z.object({ email: z.email().max(200), role: role.default("member") }),
      b,
    );
    return this.teams.invite(r.user.id, id, v.email, v.role);
  }
  @Post("teams/accept") accept(@Req() r: Request, @Body() b: unknown) {
    return this.teams.accept(
      r.user.id,
      r.user.email,
      valid(z.object({ token: z.string().min(20).max(100) }), b).token,
    );
  }
  @Delete("teams/:id/invites/:invite") revoke(
    @Req() r: Request,
    @Param("id") id: string,
    @Param("invite") invite: string,
  ) {
    return this.teams.revoke(r.user.id, id, invite);
  }
  @Patch("teams/:id/members/:member") role(
    @Req() r: Request,
    @Param("id") id: string,
    @Param("member") member: string,
    @Body() b: unknown,
  ) {
    return this.teams.role(
      r.user.id,
      id,
      member,
      valid(z.object({ role }), b).role,
    );
  }
  @Delete("teams/:id/members/:member") kick(
    @Req() r: Request,
    @Param("id") id: string,
    @Param("member") member: string,
  ) {
    return this.teams.removeMember(r.user.id, id, member);
  }
  @Post("teams/:id/transfer") transfer(
    @Req() r: Request,
    @Param("id") id: string,
    @Body() b: unknown,
  ) {
    return this.teams.transfer(
      r.user.id,
      id,
      valid(z.object({ userId: z.uuid() }), b).userId,
    );
  }
  @Get("audit") audit(@Req() r: Request) {
    return this.db.rows(
      "SELECT id,action,resource_id,details,created FROM audit_log WHERE owner_id=$1 ORDER BY id DESC LIMIT 200",
      [r.user.id],
    );
  }
}
