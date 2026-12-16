import { BadRequestException, Body, Controller, Get, Inject, Param, Patch, Post, Req } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { z } from 'zod';
import { Public, type Request } from './auth.js';
import { skillPackageLimits, skillPackageBodyLimit } from './skill-package-limits.mjs';
import { SkillPackagesService } from './skill-packages.js';

@Controller("api/skill-packages")
export class SkillPackagesController {
  constructor(
    @Inject(SkillPackagesService) private skills: SkillPackagesService,
  ) {}
  @Public() @Get('capabilities') capabilities() { return skillPackageLimits; }
  @Post() @RouteConfig({ bodyLimit: skillPackageBodyLimit }) install(@Req() req: Request, @Body() body: unknown) {
    return this.skills.install(req.user.id, body);
  }
  @Get(":id") detail(@Req() req: Request, @Param("id") id: string) {
    return this.skills.detail(req.user.id, id);
  }
  @Patch(":id") enable(
    @Req() req: Request,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const parsed = z.object({ enabled: z.boolean() }).safeParse(body);
    if (!parsed.success) throw new BadRequestException("请设置启用状态");
    return this.skills.enable(req.user.id, id, parsed.data.enabled);
  }
}
