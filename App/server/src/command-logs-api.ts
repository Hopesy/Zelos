import { Controller, Get, Inject, Param, Query, Req, Res } from '@nestjs/common';
import { Readable } from 'node:stream';
import { TasksService } from './tasks.js';
import { CommandLogs } from './command-logs.js';

@Controller('api/tasks/:taskId/command-logs')
export class CommandLogsController {
  constructor(@Inject(CommandLogs) private logs: CommandLogs, @Inject(TasksService) private tasks: TasksService) {}
  @Get(':id') async page(@Req() req: any, @Param('taskId') taskId: string, @Param('id') id: string, @Query() query: Record<string, string>, @Res({ passthrough: true }) reply: any) {
    await this.tasks.get(req.user.id, taskId);
    reply.header('Cache-Control', 'private, no-store');
    return this.logs.page(taskId, id, query.channel, query.offset || '0');
  }
  @Get(':id/download') async download(@Req() req: any, @Param('taskId') taskId: string, @Param('id') id: string, @Query('channel') requested: string | undefined, @Res() reply: any) {
    await this.tasks.get(req.user.id, taskId);
    const { channel, contents } = await this.logs.download(taskId, id, requested);
    return reply.header('Content-Type', 'application/octet-stream').header('Cache-Control', 'private, no-store').header('X-Content-Type-Options', 'nosniff')
      .header('Content-Disposition', `attachment; filename="command-${channel}.txt"`).send(Readable.from(contents));
  }
}
