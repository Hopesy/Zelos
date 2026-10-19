import { Controller, Get, Inject, Param, Query, Req, Res } from '@nestjs/common';
import { TasksService } from './tasks.js';
import { ToolResults } from './tool-results.js';

@Controller('api/tasks/:taskId/tool-results')
export class ToolResultsController {
  constructor(@Inject(ToolResults) private results: ToolResults, @Inject(TasksService) private tasks: TasksService) {}
  @Get(':id') async page(@Req() req: any, @Param('taskId') taskId: string, @Param('id') id: string, @Query() query: Record<string, string>) {
    await this.tasks.get(req.user.id, taskId); return this.results.page(taskId, id, query);
  }
  @Get(':id/download') async download(@Req() req: any, @Param('taskId') taskId: string, @Param('id') id: string, @Query('format') format: string, @Res() reply: any) {
    await this.tasks.get(req.user.id, taskId); const row = await this.results.row(taskId, id);
    return reply.header('Content-Type', 'application/octet-stream').header('Cache-Control', 'private, no-store').header('X-Content-Type-Options', 'nosniff')
      .header('Content-Disposition', `attachment; filename="tool-result.${['json','structured'].includes(format) ? 'json' : 'txt'}"`).send(format === 'json' ? row.raw : format === 'structured' ? row.structured ?? 'null' : row.output);
  }
  @Get(':id/assets/:assetId') async asset(@Req() req: any, @Param('taskId') taskId: string, @Param('id') id: string, @Param('assetId') assetId: string, @Res() reply: any) {
    await this.tasks.get(req.user.id, taskId); const asset = await this.results.asset(taskId, id, assetId);
    return reply.header('Content-Type', asset.inline ? asset.mime : 'application/octet-stream').header('Cache-Control', 'private, no-store')
      .header('X-Content-Type-Options', 'nosniff').header('Content-Security-Policy', "default-src 'none'; sandbox")
      .header('Content-Disposition', `${asset.inline ? 'inline' : 'attachment'}; filename="${asset.name}"`).send(asset.bytes);
  }
}
