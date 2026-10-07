import { BadRequestException, Body, Controller, Get, Inject, NotFoundException, Param, Post, Query, Req } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import { z } from 'zod';
import { Config } from './config.js';
import { Database } from './database.js';
import { TasksService } from './tasks.js';
import { FilesService } from './files.js';
import { DeviceExecution } from './device-execution.js';
import { requireActiveWorkspace } from './workspace-lifecycle.js';
import { taskWorkspaceRoot } from './workspace-catalog.js';
import { workspacePath } from './workspace.js';
import { contextRequest, readWorkspaceContext, searchWorkspaceContext } from './workspace-context.js';

@Controller('api')
export class ComposerContextController {
  constructor(@Inject(Config) private config: Config, @Inject(Database) private db: Database,
    @Inject(TasksService) private tasks: TasksService, @Inject(FilesService) private files: FilesService, @Inject(DeviceExecution) private devices: DeviceExecution) {}
  private async scope(owner: string, kind: string, id: string) {
    if (!z.uuid().safeParse(id).success || !['tasks', 'workspaces'].includes(kind)) throw new BadRequestException('上下文范围无效');
    const task = kind === 'tasks' ? await this.tasks.get(owner, id, true) : { id: null, owner_id: owner, workspace_id: id, project_id: null };
    if (task.owner_id !== owner) throw new NotFoundException('会话不存在');
    const space = await requireActiveWorkspace(this.db, owner, task.workspace_id);
    return { task, desktop: space?.execution_target === 'desktop' };
  }
  private async perform(owner: string, kind: string, id: string, raw: unknown) {
    const parsed = contextRequest.safeParse(raw); if (!parsed.success) throw new BadRequestException('文件搜索或选择参数无效');
    const { task, desktop } = await this.scope(owner, kind, id), input = parsed.data, signal = AbortSignal.timeout(20000);
    if (desktop) {
      try {
        const result = await this.devices.call(owner, { id: randomUUID(), taskId: task.id || randomUUID(), workspaceId: task.workspace_id,
          runId: 'composer-context', tool: 'workspace_context', args: input, deadline: Date.now() + 20000 }, signal);
        return input.action === 'search' ? result : await this.files.registerLocal(task, result, 'context');
      } catch (error: any) { throw new BadRequestException(error.message || '本地文件读取失败，请重新搜索'); }
    }
    const root = taskWorkspaceRoot(this.config.dataDir, task);
    const guard = async (path: string) => {
      const stat = await lstat(root).catch((error: any) => { if (error.code === 'ENOENT') return undefined; throw error; });
      if (stat?.isSymbolicLink()) throw Error('工作空间位置无效');
      return path === '.' ? root : workspacePath(root, path);
    };
    try {
      if (input.action === 'search') {
        const result = await searchWorkspaceContext(guard, input.query, signal);
        await requireActiveWorkspace(this.db, owner, task.workspace_id); return result;
      }
      const { bytes, info } = await readWorkspaceContext(guard, input.path, signal);
      await requireActiveWorkspace(this.db, owner, task.workspace_id);
      return await this.files.put(owner, info.name, bytes, { projectId: task.project_id || undefined, kind: 'context' });
    } catch (error: any) { throw new BadRequestException(error.code === 'ENOENT' ? '文件已不存在，请重新搜索' : error.message); }
  }
  @Get(':kind/:id/context-files') search(@Req() req: any, @Param('kind') kind: string, @Param('id') id: string, @Query('q') query = '') {
    return this.perform(req.user.id, kind, id, { action: 'search', query });
  }
  @Post(':kind/:id/context-files') attach(@Req() req: any, @Param('kind') kind: string, @Param('id') id: string, @Body() body: any) {
    return this.perform(req.user.id, kind, id, { ...body, action: 'attach' });
  }
}
