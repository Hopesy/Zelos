import { BadRequestException, Body, Controller, Get, Inject, Param, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { AgentContext } from './agent-context.js';
import { TasksService } from './tasks.js';
import type { Request } from './auth.js';

@Controller('api/tasks/:id/context')
export class AgentContextController {
  constructor(@Inject(AgentContext) private context: AgentContext, @Inject(TasksService) private tasks: TasksService) {}
  private task(req: Request, id: string, write=false) {
    if (!z.uuid().safeParse(id).success) throw new BadRequestException('任务标识无效');
    return this.tasks.get(req.user.id,id,write);
  }
  @Get() async detail(@Req() req: Request, @Param('id') id: string) { return this.context.detail(await this.task(req,id)); }
  @Post('compact') async compact(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    const value = z.object({idempotencyKey:z.uuid(), version:z.string().regex(/^[a-f0-9]{64}$/), instructions:z.string().trim().max(2000).default('')}).strict().safeParse(body);
    if (!value.success) throw new BadRequestException('压缩请求无效，请刷新上下文后重试；补充要求最多 2000 字');
    return this.context.start(await this.task(req,id,true),value.data);
  }
  @Post('cancel') async cancel(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    const value = z.object({id:z.uuid()}).strict().safeParse(body);
    if (!value.success) throw new BadRequestException('压缩记录标识无效');
    return this.context.cancel(await this.task(req,id,true),value.data.id);
  }
}
